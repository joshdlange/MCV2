import assert from "node:assert/strict";
import test from "node:test";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { applyComplimentaryAccess } from "../services/subscriptionTruth";
import { hasComplimentaryAccess, setComplimentaryAccess, getComplimentaryAccessHistory } from "../services/complimentaryAccess";

const grantedAt = new Date("2026-12-14T12:00:00Z");
const row = (status: any) => ({
  provider: "apple", status, reason: "x", provider_occurred_at: new Date("2026-12-01T00:00:00Z"), recovery_ends_at: null,
});

test("unmarked accounts keep their billing classification", () => {
  const current = row("churned_canceled");
  assert.equal(applyComplimentaryAccess(current, { plan: "SUPER_HERO", complimentaryAccessGrantedAt: null }), current);
});

test("marked complimentary accounts are complimentary even after past churn", () => {
  for (const status of ["churned_canceled", "churned_declined", "unknown", "complimentary"]) {
    const result = applyComplimentaryAccess(row(status), { plan: "SUPER_HERO", complimentaryAccessGrantedAt: grantedAt });
    assert.equal(result?.status, "complimentary", status);
    assert.equal(result?.provider, "complimentary");
  }
  assert.equal(applyComplimentaryAccess(null, { plan: "SUPER_HERO", complimentaryAccessGrantedAt: grantedAt })?.status, "complimentary");
});

test("live billing still wins so real revenue is never hidden", () => {
  for (const status of ["paying", "cancellation_scheduled", "payment_declined"]) {
    const result = applyComplimentaryAccess(row(status), { plan: "SUPER_HERO", complimentaryAccessGrantedAt: grantedAt });
    assert.equal(result?.status, status);
  }
});

test("a stale marker on a non-Super Hero account is ignored", () => {
  const current = row("churned_canceled");
  assert.equal(applyComplimentaryAccess(current, { plan: "SIDE_KICK", complimentaryAccessGrantedAt: grantedAt }), current);
});

test("hasComplimentaryAccess only trusts the explicit marker", () => {
  assert.equal(hasComplimentaryAccess({ complimentaryAccessGrantedAt: grantedAt }), true);
  assert.equal(hasComplimentaryAccess({ complimentaryAccessGrantedAt: null }), false);
  assert.equal(hasComplimentaryAccess(null), false);
});

test("grant and removal are logged, preserve billing fields, and never downgrade", async () => {
  const unique = `comp-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const created = await db.execute(sql`
    INSERT INTO users (firebase_uid, username, email, plan, subscription_status, stripe_customer_id, apple_original_transaction_id)
    VALUES (${`test-${unique}`}, ${`test-${unique}`}, ${`${unique}@example.invalid`}, 'SIDE_KICK', 'cancelled', 'cus_test', 'apple_txn_test')
    RETURNING id
  `);
  const userId = Number((created as any).rows[0].id);
  const admin = await db.execute(sql`SELECT id FROM users WHERE id <> ${userId} ORDER BY id LIMIT 1`);
  const adminId = Number((admin as any).rows[0].id);
  try {
    const granted = await setComplimentaryAccess({ userId, adminUserId: adminId, action: "grant", note: "Friend of the shop" });
    assert.equal(granted.ok, true);
    if (!granted.ok) return;
    assert.equal(granted.user.plan, "SUPER_HERO");
    assert.equal(granted.user.subscriptionStatus, "active");
    assert.ok(granted.user.complimentaryAccessGrantedAt);
    assert.equal(granted.user.stripeCustomerId, "cus_test", "billing ids preserved");
    assert.equal(granted.user.appleOriginalTransactionId, "apple_txn_test", "billing ids preserved");

    const repeat = await setComplimentaryAccess({ userId, adminUserId: adminId, action: "grant" });
    assert.equal(repeat.ok && repeat.changed, false, "repeat grant is a no-op");

    const removed = await setComplimentaryAccess({ userId, adminUserId: adminId, action: "remove", note: "Ended" });
    assert.equal(removed.ok, true);
    if (!removed.ok) return;
    assert.equal(removed.user.plan, "SUPER_HERO", "removal never changes the plan");
    assert.equal(removed.user.complimentaryAccessGrantedAt, null);

    const history = await getComplimentaryAccessHistory(userId);
    assert.deepEqual(history.map((h) => h.action), ["remove", "grant"]);
    assert.equal(history[1].note, "Friend of the shop");

    const missing = await setComplimentaryAccess({ userId: -1, adminUserId: adminId, action: "grant" });
    assert.equal(missing.ok, false);
  } finally {
    await db.execute(sql`DELETE FROM admin_audit_logs WHERE entity_type = 'user' AND entity_id = ${userId}`);
    await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
  }
});
