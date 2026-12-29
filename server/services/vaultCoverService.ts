import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { users, userCollections, userVaultCoverUnlocks } from "../../shared/schema";
import {
  type VaultCover,
  ORIGINAL_COVER_ID,
  activeVaultCovers,
  coversForLevel,
  coversUnlockedBetween,
  displayableCoverId,
  firstCardCovers,
  getVaultCover,
} from "../../shared/vaultCovers";
import { computeUserXp } from "./xpService";
import { notificationService } from "../notification-service";

export const VAULT_COVER_NOTIFICATION_TYPE = "vault_cover_unlocked";

// Anchor this announcement to the first gallery request on the new release,
// not a guessed publish date. All instances share the same immutable cutoff.
const releaseName = "vault-covers-level-30-pack";
const releaseStart = sql`(SELECT run_at FROM startup_migrations WHERE name = ${releaseName})`;

/**
 * Record every active cover the collector qualifies for at `level`.
 * Duplicate-safe (unique index + ON CONFLICT DO NOTHING); rows are never
 * deleted, so an earned cover stays available if XP later drops.
 */
export async function recordLevelUnlocks(userId: number, level: number): Promise<void> {
  const ids = coversForLevel(level).map((c) => c.id).filter((id) => id !== ORIGINAL_COVER_ID);
  if (ids.length === 0) return;
  await db
    .insert(userVaultCoverUnlocks)
    .values(ids.map((coverId) => ({ userId, coverId })))
    .onConflictDoNothing();
}

async function recordedUnlockIds(userId: number): Promise<Set<string>> {
  const rows = await db
    .select({ coverId: userVaultCoverUnlocks.coverId })
    .from(userVaultCoverUnlocks)
    .where(eq(userVaultCoverUnlocks.userId, userId));
  return new Set(rows.map((r) => r.coverId));
}

/**
 * Color covers unlock once the collector has added a card. Recorded as unlock
 * rows so they stay available even if the collection is later emptied.
 */
async function recordFirstCardUnlocks(userId: number): Promise<void> {
  const ids = firstCardCovers().map((c) => c.id);
  if (ids.length === 0) return;
  const recorded = await recordedUnlockIds(userId);
  if (ids.every((id) => recorded.has(id))) return;
  const [has] = await db
    .select({ id: userCollections.id })
    .from(userCollections)
    .where(eq(userCollections.userId, userId))
    .limit(1);
  if (!has) return;
  await db
    .insert(userVaultCoverUnlocks)
    .values(ids.map((coverId) => ({ userId, coverId })))
    .onConflictDoNothing();
}

/** Server-trusted unlocked set: recorded unlocks ∪ current level ∪ original. */
async function unlockedSet(userId: number, level: number): Promise<Set<string>> {
  await recordFirstCardUnlocks(userId);
  const set = await recordedUnlockIds(userId);
  for (const c of coversForLevel(level)) set.add(c.id);
  set.add(ORIGINAL_COVER_ID);
  return set;
}

export interface VaultCoverState {
  level: number;
  selectedCoverId: string | null;
  covers: Array<{ id: string; name: string; description: string; level: number; focal?: string; swatch?: string; unlock?: VaultCover["unlock"]; unlocked: boolean }>;
  unlockedCount: number;
  totalCount: number;
  nextUnlock: { id: string; name: string; level: number } | null;
  announcementPending: boolean;
  galleryNew: boolean;
}

export async function getVaultCoverState(userId: number): Promise<VaultCoverState> {
  const { progress } = await computeUserXp(userId);
  const level = progress.level;
  // Viewing the gallery makes current-level unlocks permanent and sets the
  // notification baseline, so launch never produces a backlog of notices.
  await recordLevelUnlocks(userId, level);
  await db.execute(sql`WITH release AS (
    INSERT INTO startup_migrations (name) VALUES (${releaseName}) ON CONFLICT (name) DO NOTHING
  ) UPDATE users SET vault_cover_notified_level = ${level}
    WHERE id = ${userId} AND (vault_cover_notified_level IS NULL OR vault_cover_notified_level < ${level})`);

  const [u] = await db
    .select({
      plan: users.plan,
      vaultCoverId: users.vaultCoverId,
      announcementPending: sql<boolean>`vault_covers_announced_at IS NULL OR vault_covers_announced_at < ${releaseStart}`,
      galleryNew: sql<boolean>`vault_covers_seen_at IS NULL OR vault_covers_seen_at < ${releaseStart}`,
    })
    .from(users)
    .where(eq(users.id, userId));

  const unlocked = await unlockedSet(userId, level);
  const covers = activeVaultCovers().map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    level: c.level,
    focal: c.focal,
    swatch: c.swatch,
    unlock: c.unlock,
    unlocked: c.unlock === "super_hero" ? u?.plan === "SUPER_HERO" : c.unlock === "free" || unlocked.has(c.id),
  }));
  const next = covers.filter((c) => !c.unlocked && !c.unlock).sort((a, b) => a.level - b.level)[0] ?? null;

  return {
    level,
    selectedCoverId: displayableCoverId(u?.vaultCoverId, u?.plan) ?? ORIGINAL_COVER_ID,
    covers,
    // Counts cover level-earned art; color covers are shown as their own group.
    unlockedCount: covers.filter((c) => c.unlocked && !c.unlock).length,
    totalCount: covers.filter((c) => !c.unlock).length,
    nextUnlock: next ? { id: next.id, name: next.name, level: next.level } : null,
    announcementPending: u?.announcementPending ?? false,
    galleryNew: u?.galleryNew ?? false,
  };
}

export class VaultCoverError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Select a cover for the collector. Validates existence, active state and unlock server-side. */
export async function selectVaultCover(userId: number, coverId: unknown): Promise<string> {
  if (typeof coverId !== "string" || !/^[a-z0-9-]{1,64}$/.test(coverId)) {
    throw new VaultCoverError(400, "Invalid cover");
  }
  const cover = getVaultCover(coverId);
  if (!cover || !cover.active) throw new VaultCoverError(404, "Cover not available");

  // Membership can change between opening the gallery and saving. Check it
  // on the write itself. No permanent unlock row is created for pack covers.
  if (cover.unlock === "super_hero") {
    const [saved] = await db.update(users).set({ vaultCoverId: cover.id })
      .where(and(eq(users.id, userId), eq(users.plan, "SUPER_HERO"))).returning({ id: users.id });
    if (!saved) throw new VaultCoverError(403, "This cover requires SUPER_HERO membership.");
    return cover.id;
  }
  if (cover.id !== ORIGINAL_COVER_ID && cover.unlock !== "free") {
    const { progress } = await computeUserXp(userId);
    await recordLevelUnlocks(userId, progress.level);
    const unlocked = await unlockedSet(userId, progress.level);
    if (!unlocked.has(cover.id)) {
      throw new VaultCoverError(403, cover.unlock === "first_card"
        ? "Add your first card to unlock color covers"
        : `Reach Collector Level ${cover.level} to unlock this cover`);
    }
  }

  await db
    .update(users)
    .set({ vaultCoverId: cover.id === ORIGINAL_COVER_ID ? null : cover.id })
    .where(eq(users.id, userId));
  return cover.id;
}

export async function markVaultCoverFlag(userId: number, flag: "announced" | "seen"): Promise<void> {
  if (flag === "announced") {
    await db.execute(sql`UPDATE users SET vault_covers_announced_at = now() WHERE id = ${userId} AND (vault_covers_announced_at IS NULL OR vault_covers_announced_at < ${releaseStart})`);
  } else {
    await db.execute(sql`UPDATE users SET vault_covers_seen_at = now() WHERE id = ${userId} AND (vault_covers_seen_at IS NULL OR vault_covers_seen_at < ${releaseStart})`);
  }
}

/**
 * Level-up hook. Atomically advances the notified level; only the request that
 * wins the advance sends the (single, consolidated) notification. A null
 * baseline is set silently so existing collectors aren't flooded at launch.
 * Never throws.
 */
export async function handleVaultCoverLevelUp(userId: number, level: number): Promise<void> {
  try {
    await recordLevelUnlocks(userId, level);
    const result: any = await db.execute(sql`
      UPDATE users u SET vault_cover_notified_level = ${level}
      FROM (SELECT id, vault_cover_notified_level AS old FROM users WHERE id = ${userId} FOR UPDATE) o
      WHERE u.id = o.id AND (o.old IS NULL OR o.old < ${level})
      RETURNING o.old AS old`);
    const rows = result?.rows ?? result;
    if (!rows || rows.length === 0) return; // already handled
    const old = rows[0].old;
    if (old === null || old === undefined) return; // launch baseline: no notice

    const fresh = coversUnlockedBetween(Number(old), level);
    if (fresh.length === 0) return;
    const newest = fresh[fresh.length - 1];
    const title = fresh.length === 1 ? "New Vault Cover Unlocked!" : `${fresh.length} New Vault Covers Unlocked!`;
    const names = fresh.map((c) => c.name);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    const message = `You've reached Level ${level} and unlocked ${list}. Give your profile a new look!`;
    await notificationService.createNotification(userId, VAULT_COVER_NOTIFICATION_TYPE, title, message, {
      coverIds: fresh.map((c) => c.id),
      highlight: newest.id,
      level,
    });
  } catch (err) {
    console.error("[vaultCovers] level-up handling failed", { userId, err });
  }
}

/** Public display value for a profile banner (null = original red). */
export function publicVaultCoverId(selected: string | null | undefined, ownerPlan: string): string | null {
  return displayableCoverId(selected, ownerPlan);
}

