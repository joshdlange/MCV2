import { after, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "../db";
import { cards, notifications, userCollections, users, userVaultCoverUnlocks, xpEvents } from "../../shared/schema";
import { computeXpProgress } from "../../shared/xp";
import { VAULT_COVERS, coversUnlockedBetween, displayableCoverId, earnedLevelCoverCount } from "../../shared/vaultCovers";
import { computeUserXp } from "../services/xpService";
import {
  VAULT_COVER_NOTIFICATION_TYPE,
  getVaultCoverState,
  handleVaultCoverLevelUp,
  markVaultCoverFlag,
  selectVaultCover,
  publicVaultCoverId,
} from "../services/vaultCoverService";

const RUN_TAG = `vault-covers-test-${Date.now()}`;
const createdUserIds: number[] = [];
let fakeCard = -1_000_000;

/** Cumulative XP required to reach `level` (matches shared/xp curve). */
const xpForLevel = (n: number) => 100 * (n - 1) + 25 * (n - 1) * (n - 2);

async function createUser(plan: "SIDE_KICK" | "SUPER_HERO" = "SIDE_KICK") {
  const suffix = `${RUN_TAG}-${createdUserIds.length}`;
  const [u] = await db.insert(users).values({
    firebaseUid: suffix, username: suffix, email: `${suffix}@example.invalid`, plan,
  } as any).returning({ id: users.id });
  createdUserIds.push(u.id);
  return u.id;
}

async function giveXp(userId: number, points: number) {
  await db.insert(xpEvents).values({ userId, eventType: "card_added", cardId: fakeCard--, points });
}

async function coverNotifications(userId: number) {
  return db.select().from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, VAULT_COVER_NOTIFICATION_TYPE)));
}

after(async () => {
  if (createdUserIds.length) {
    await db.delete(notifications).where(inArray(notifications.userId, createdUserIds));
    await db.delete(userVaultCoverUnlocks).where(inArray(userVaultCoverUnlocks.userId, createdUserIds));
    await db.delete(userCollections).where(inArray(userCollections.userId, createdUserIds));
    await db.delete(xpEvents).where(inArray(xpEvents.userId, createdUserIds));
    await db.delete(users).where(inArray(users.id, createdUserIds));
  }
});

test("level curve sanity for the test helper", () => {
  for (const n of [2, 5, 10, 15]) {
    assert.equal(computeXpProgress(xpForLevel(n)).level, n);
    assert.equal(computeXpProgress(xpForLevel(n) - 1).level, n - 1);
  }
});

test("registry ids are unique and slug-safe", () => {
  const ids = VAULT_COVERS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9-]{1,64}$/);
  assert.equal(displayableCoverId("original"), null);
  assert.equal(displayableCoverId("does-not-exist"), null);
  assert.equal(displayableCoverId("inferno"), "inferno");
});

test("new collector: original red by default, announcement + NEW pending", async () => {
  const id = await createUser();
  const s = await getVaultCoverState(id);
  assert.equal(s.level, 1);
  assert.equal(s.selectedCoverId, "original");
  assert.equal(s.unlockedCount, 1);
  assert.equal(s.totalCount, VAULT_COVERS.filter((c) => c.active && !c.unlock).length);
  assert.equal(s.nextUnlock?.level, 2);
  assert.equal(s.announcementPending, true);
  assert.equal(s.galleryNew, true);
  const locked = s.covers.find((c) => c.id === "black-and-gold")!;
  assert.equal(locked.unlocked, false);
  await assert.rejects(selectVaultCover(id, "classic-comic"), (e: any) => e.status === 403);
});

test("existing mid/high collectors qualify immediately with no launch notifications", async () => {
  const mid = await createUser("SIDE_KICK");
  const high = await createUser("SUPER_HERO");
  await giveXp(mid, xpForLevel(6));
  await giveXp(high, xpForLevel(6)); // same level, different plan → identical earned rewards
  const a = await getVaultCoverState(mid);
  const b = await getVaultCoverState(high);
  assert.equal(a.level, 6);
  assert.equal(a.unlockedCount, 6); // original + levels 2..6
  assert.deepEqual(a.covers.filter(c=>c.unlock!=="super_hero"), b.covers.filter(c=>c.unlock!=="super_hero"));
  assert.equal(a.selectedCoverId, "original"); // nobody's banner changes automatically
  assert.equal((await coverNotifications(mid)).length, 0);

  // A level-up hook running for a collector with no baseline yet is silent too.
  const fresh = await createUser();
  await giveXp(fresh, xpForLevel(9));
  await handleVaultCoverLevelUp(fresh, 9);
  assert.equal((await coverNotifications(fresh)).length, 0);
  const rows = await db.select().from(userVaultCoverUnlocks).where(eq(userVaultCoverUnlocks.userId, fresh));
  assert.equal(rows.length, 8);
});

test("server validation: unknown, malformed, URL and locked ids rejected", async () => {
  const id = await createUser();
  await giveXp(id, xpForLevel(3));
  await assert.rejects(selectVaultCover(id, "https://evil.example/x.png"), (e: any) => e.status === 400);
  await assert.rejects(selectVaultCover(id, { id: "inferno" }), (e: any) => e.status === 400);
  await assert.rejects(selectVaultCover(id, "not-a-cover"), (e: any) => e.status === 404);
  await assert.rejects(selectVaultCover(id, "inferno"), (e: any) => e.status === 403);
  assert.equal(await selectVaultCover(id, "retro-pop-art"), "retro-pop-art");
  const [u] = await db.select({ v: users.vaultCoverId }).from(users).where(eq(users.id, id));
  assert.equal(u.v, "retro-pop-art");
  assert.equal(await selectVaultCover(id, "original"), "original");
  const [u2] = await db.select({ v: users.vaultCoverId }).from(users).where(eq(users.id, id));
  assert.equal(u2.v, null);
});

test("level-up unlocks notify once, consolidated, and are duplicate-safe under concurrency", async () => {
  const id = await createUser();
  await giveXp(id, xpForLevel(3));
  await getVaultCoverState(id); // baseline at level 3 (as after the launch announcement/gallery)

  await giveXp(id, xpForLevel(6) - xpForLevel(3)); // jump 3 → 6
  await Promise.all([1, 2, 3, 4, 5].map(() => handleVaultCoverLevelUp(id, 6)));
  const notes = await coverNotifications(id);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, "3 New Vault Covers Unlocked!");
  const data = JSON.parse(notes[0].data!);
  assert.deepEqual(data.coverIds, coversUnlockedBetween(3, 6).map((c) => c.id));
  assert.equal(data.highlight, "inferno");

  // Repeats at the same level never re-notify; unlock rows are not duplicated.
  await handleVaultCoverLevelUp(id, 6);
  assert.equal((await coverNotifications(id)).length, 1);
  const rows = await db.select().from(userVaultCoverUnlocks).where(eq(userVaultCoverUnlocks.userId, id));
  assert.equal(rows.length, 5);
});

test("earned covers stay unlocked after XP drops; no XP is awarded for covers", async () => {
  const id = await createUser();
  await giveXp(id, xpForLevel(5));
  await getVaultCoverState(id);
  const before = (await computeUserXp(id)).totalXp;
  await selectVaultCover(id, "gamma-energy");
  await markVaultCoverFlag(id, "seen");
  await markVaultCoverFlag(id, "announced");
  assert.equal((await computeUserXp(id)).totalXp, before);

  await db.delete(xpEvents).where(eq(xpEvents.userId, id)); // simulate legitimate XP loss
  const s = await getVaultCoverState(id);
  assert.equal(s.level, 1);
  assert.equal(s.covers.find((c) => c.id === "gamma-energy")!.unlocked, true);
  assert.equal(s.selectedCoverId, "gamma-energy");
  assert.equal(await selectVaultCover(id, "classic-comic"), "classic-comic");
  assert.equal(s.announcementPending, false);
  assert.equal(s.galleryNew, false);
});

test("color covers unlock after the first card, stay unlocked, and never affect level unlocks", async () => {
  const id = await createUser();
  let s = await getVaultCoverState(id);
  const colors = s.covers.filter((c) => c.unlock === "first_card");
  assert.ok(colors.length >= 10);
  assert.ok(colors.every((c) => !c.unlocked && c.swatch));
  assert.equal(s.nextUnlock?.level, 2); // colors are never the "next level" unlock
  await assert.rejects(selectVaultCover(id, colors[0].id), (e: any) => e.status === 403);

  const [card] = await db.select({ id: cards.id }).from(cards).limit(1);
  await db.insert(userCollections).values({ userId: id, cardId: card.id } as any);
  s = await getVaultCoverState(id);
  assert.ok(s.covers.filter((c) => c.unlock === "first_card").every((c) => c.unlocked));
  assert.equal(s.unlockedCount, 1); // counts only level-earned art
  assert.equal(await selectVaultCover(id, colors[0].id), colors[0].id);
  assert.equal(displayableCoverId(colors[0].id), colors[0].id);

  // Emptying the collection keeps colors available.
  await db.delete(userCollections).where(eq(userCollections.userId, id));
  s = await getVaultCoverState(id);
  assert.ok(s.covers.filter((c) => c.unlock === "first_card").every((c) => c.unlocked));
  assert.equal(s.selectedCoverId, colors[0].id);
});

test("announcement count shows level-earned covers only, at levels 1, 5, 10 and 15", async () => {
  const [card] = await db.select({ id: cards.id }).from(cards).limit(1);
  const levelArt = VAULT_COVERS.filter((c) => c.active && !c.unlock).length;
  const colors = VAULT_COVERS.filter((c) => c.active && c.unlock === "first_card").length;
  for (const level of [1, 5, 10, 15]) {
    const id = await createUser();
    if (level > 1) await giveXp(id, xpForLevel(level));
    await db.insert(userCollections).values({ userId: id, cardId: card.id } as any); // has a first card
    const s = await getVaultCoverState(id);
    assert.equal(s.level, level);
    assert.equal(s.totalCount, levelArt);
    assert.equal(s.unlockedCount, level); // original + levels 2..level (unchanged gallery figure)
    assert.equal(s.covers.filter((c) => c.unlock === "first_card" && c.unlocked).length, colors); // color covers still unlocked
    assert.equal(earnedLevelCoverCount(s.covers), level - 1); // popup: earned beyond the original
  }
});

test('free art needs no card, the 13-cover pack follows the owner plan, and neither counts as XP art', async () => {
  const id = await createUser();
  const state = await getVaultCoverState(id);
  const free = state.covers.filter(c=>c.unlock==='free');
  const pack = state.covers.filter(c=>c.unlock==='super_hero');
  assert.equal(free.length,10);
  assert.equal(pack.length,13);
  assert.equal(state.totalCount,34);
  assert.equal(coversUnlockedBetween(1,50).length,33);
  assert.ok(free.every(c=>c.unlocked));
  assert.ok(pack.every(c=>!c.unlocked));
  for (const c of free) assert.equal(await selectVaultCover(id,c.id),c.id);
  await giveXp(id, xpForLevel(50));
  for (const c of pack) await assert.rejects(selectVaultCover(id,c.id),(e:any)=>e.status===403);
  assert.equal((await getVaultCoverState(id)).selectedCoverId,free.at(-1)!.id);
  await db.update(users).set({plan:'SUPER_HERO'}).where(eq(users.id,id));
  for(const c of pack) assert.equal(await selectVaultCover(id,c.id),c.id);
  const member=await getVaultCoverState(id);
  assert.ok(member.covers.filter(c=>c.unlock==='super_hero').every(c=>c.unlocked));
  assert.equal(publicVaultCoverId(member.selectedCoverId,'SUPER_HERO'),pack.at(-1)!.id);
  await db.update(users).set({plan:'SIDE_KICK'}).where(eq(users.id,id));
  assert.equal(publicVaultCoverId(member.selectedCoverId,'SIDE_KICK'),null);
  assert.equal((await getVaultCoverState(id)).selectedCoverId,'original');
  await assert.rejects(selectVaultCover(id,member.selectedCoverId),(e:any)=>e.status===403);
  const recorded=await db.select().from(userVaultCoverUnlocks).where(eq(userVaultCoverUnlocks.userId,id));
  assert.ok(!recorded.some(row=>[...free,...pack].some(c=>c.id===row.coverId)));
  assert.equal((await coverNotifications(id)).length,0);
});

test('levels 26–34 auto-qualify existing collectors without a notification backlog', async () => {
  const rewards = coversUnlockedBetween(25, 34);
  assert.deepEqual(rewards.map(c => c.name), ['Hell’s Kitchen', 'King of Atlantis', 'Lunar Vengeance', 'Microflight', 'X-Gene', 'X-Jacket', 'Colossus', 'BAMF!', 'Daily Bugle']);
  for (let level = 25; level <= 34; level++) {
    const id = await createUser();
    await giveXp(id, xpForLevel(level));
    const state = await getVaultCoverState(id);
    assert.equal(state.unlockedCount, level);
    assert.equal(state.nextUnlock?.level, level === 34 ? undefined : level + 1);
    assert.equal(await selectVaultCover(id, 'see-no-evil'), 'see-no-evil');
    await assert.rejects(selectVaultCover(id, 'no-mercy'), (e: any) => e.status === 403);
    for (const reward of rewards) {
      if (reward.level <= level) assert.equal(await selectVaultCover(id, reward.id), reward.id);
      else await assert.rejects(selectVaultCover(id, reward.id), (e: any) => e.status === 403);
    }
    assert.equal((await coverNotifications(id)).length, 0);
  }
});

test('previously dismissed announcements and gallery indicators refresh just once for this release', async () => {
  const id = await createUser();
  const old = new Date('2026-01-01T00:00:00Z');
  await db.update(users).set({vaultCoversAnnouncedAt: old, vaultCoversSeenAt: old}).where(eq(users.id, id));
  const before = await getVaultCoverState(id);
  assert.ok(before.announcementPending && before.galleryNew);
  await markVaultCoverFlag(id, 'announced');
  const dismissed = await getVaultCoverState(id);
  assert.equal(dismissed.announcementPending, false);
  assert.equal(dismissed.galleryNew, true);
  await markVaultCoverFlag(id, 'seen');
  const final = await getVaultCoverState(id);
  assert.equal(final.galleryNew, false);
  assert.equal(final.announcementPending, false);
});
