import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { adminAuditLogs, users } from "../../shared/schema";
import { invalidateUserById } from "../user-cache";

/**
 * Admin-granted complimentary Super Hero access.
 *
 * Tracked separately from paid subscription state (plan / subscriptionStatus /
 * Stripe & Apple ids). A non-null `complimentaryAccessGrantedAt` marks the
 * access as intentional, so automatic billing downgrades (RevenueCat
 * expiration, Stripe subscription deletion) must leave the plan alone.
 * Billing history is never touched by grants or removals.
 */

type ComplimentaryFields = {
  complimentaryAccessGrantedAt: Date | null;
};

export const COMPLIMENTARY_NOTE_MAX = 500;

export function hasComplimentaryAccess(user: ComplimentaryFields | null | undefined): boolean {
  return !!user?.complimentaryAccessGrantedAt;
}

export type ComplimentaryAction = "grant" | "remove";

export type ComplimentaryChangeResult =
  | { ok: true; changed: boolean; user: typeof users.$inferSelect; priorPlan: string }
  | { ok: false; status: number; message: string };

/**
 * Grant: marks access complimentary and ensures the plan is SUPER_HERO.
 * Remove: clears only the complimentary marker. The plan is deliberately left
 * as-is (no automatic downgrade); an admin changes the plan separately.
 * Both actions are written to admin_audit_logs in the same transaction.
 */
export async function setComplimentaryAccess(input: {
  userId: number;
  adminUserId: number;
  action: ComplimentaryAction;
  note?: string | null;
}): Promise<ComplimentaryChangeResult> {
  const note = (input.note ?? "").toString().trim().slice(0, COMPLIMENTARY_NOTE_MAX) || null;

  const result = await db.transaction(async (tx) => {
    const locked = await tx.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
    if (!(locked as any).rows?.length) return { ok: false as const, status: 404, message: "User not found" };
    const [current] = await tx.select().from(users).where(eq(users.id, input.userId));
    const priorPlan = current.plan;

    if (input.action === "grant") {
      const alreadyGranted = hasComplimentaryAccess(current);
      const [updated] = await tx.update(users).set({
        complimentaryAccessGrantedAt: alreadyGranted ? current.complimentaryAccessGrantedAt : new Date(),
        complimentaryAccessGrantedBy: alreadyGranted ? current.complimentaryAccessGrantedBy : input.adminUserId,
        complimentaryAccessNote: note ?? current.complimentaryAccessNote,
        plan: "SUPER_HERO",
        subscriptionStatus: "active",
      }).where(eq(users.id, input.userId)).returning();
      const changed = !alreadyGranted || priorPlan !== "SUPER_HERO" || current.subscriptionStatus !== "active"
        || (note !== null && note !== current.complimentaryAccessNote);
      if (changed) {
        await tx.insert(adminAuditLogs).values({
          adminUserId: input.adminUserId,
          actionType: alreadyGranted ? "complimentary_access_update" : "complimentary_access_grant",
          entityType: "user",
          entityId: input.userId,
          entityName: current.username,
          notes: JSON.stringify({ note, priorPlan, newPlan: "SUPER_HERO", priorSubscriptionStatus: current.subscriptionStatus }),
        });
      }
      return { ok: true as const, changed, user: updated, priorPlan };
    }

    if (!hasComplimentaryAccess(current)) {
      return { ok: true as const, changed: false, user: current, priorPlan };
    }
    const [updated] = await tx.update(users).set({
      complimentaryAccessGrantedAt: null,
      complimentaryAccessGrantedBy: null,
      complimentaryAccessNote: null,
    }).where(eq(users.id, input.userId)).returning();
    await tx.insert(adminAuditLogs).values({
      adminUserId: input.adminUserId,
      actionType: "complimentary_access_remove",
      entityType: "user",
      entityId: input.userId,
      entityName: current.username,
      notes: JSON.stringify({
        note,
        removedGrant: {
          grantedAt: current.complimentaryAccessGrantedAt,
          grantedBy: current.complimentaryAccessGrantedBy,
          note: current.complimentaryAccessNote,
        },
        planUnchanged: priorPlan,
      }),
    });
    return { ok: true as const, changed: true, user: updated, priorPlan };
  });

  if (result.ok && result.changed) {
    invalidateUserById(input.userId);
    const { invalidateSubscriptionTruthOverview } = await import("./subscriptionTruth");
    invalidateSubscriptionTruthOverview();
  }
  return result;
}

export async function getComplimentaryAccessHistory(userId: number) {
  const rows = await db.execute(sql`
    SELECT l.id, l.action_type, l.notes, l.created_at, a.username AS admin_username
    FROM admin_audit_logs l
    LEFT JOIN users a ON a.id = l.admin_user_id
    WHERE l.entity_type = 'user' AND l.entity_id = ${userId}
      AND l.action_type IN ('complimentary_access_grant', 'complimentary_access_update', 'complimentary_access_remove')
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT 50
  `);
  return ((rows as any).rows as any[]).map((r) => {
    let parsed: any = null;
    try { parsed = r.notes ? JSON.parse(r.notes) : null; } catch { parsed = null; }
    return {
      id: Number(r.id),
      action: String(r.action_type).replace("complimentary_access_", ""),
      note: parsed?.note ?? null,
      adminUsername: r.admin_username ?? null,
      createdAt: new Date(r.created_at).toISOString(),
    };
  });
}
