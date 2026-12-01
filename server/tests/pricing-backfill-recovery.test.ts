import { test } from "node:test";
import assert from "node:assert/strict";

// Regression for the Nov 26, 2026 stall: a connection timeout while opening the
// backfill's lock connection left the in-process running flag set forever.
// maxCards=0 selects no cards, so no eBay requests are made.
test("nightly backfill recovers after a connection-establishment timeout",
  { skip: process.env.NODE_ENV !== "development" }, async () => {
  const { pool } = await import("../db");
  const { runNightlyPricingBackfill, getNightlyBackfillStatus } = await import("../ebay-pricing");
  const realConnect = pool.connect.bind(pool);
  const errors: unknown[][] = [];
  const realError = console.error;
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    (pool as any).connect = async () => { throw new Error("timeout exceeded when trying to connect"); };
    await runNightlyPricingBackfill(0);
    assert.equal(getNightlyBackfillStatus().running, false);
    assert.equal(getNightlyBackfillStatus().lastRun?.status, "failed_connect");
    assert.ok(errors.some(e => String(e[0]).includes("Could not open a database connection")), "diagnostic logged");

    (pool as any).connect = realConnect;
    await runNightlyPricingBackfill(0);
    assert.equal(getNightlyBackfillStatus().lastRun?.status, "completed", "next scheduled run is not skipped");
    assert.equal(getNightlyBackfillStatus().running, false);
  } finally {
    console.error = realError;
    (pool as any).connect = realConnect;
    await pool.end().catch(() => {});
  }
});
