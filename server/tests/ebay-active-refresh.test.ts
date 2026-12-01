import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import { ebayPricingService } from "../ebay-pricing";

// Uses the development database read-only: every scenario must leave the
// existing cache row untouched, which is exactly what is being verified.
async function pricedCard() {
  const { rows } = await pool.query(`SELECT p.card_id, p.avg_price, p.sales_count, p.last_fetched,
      to_jsonb(p)->>'method' AS method
    FROM card_price_cache p JOIN cards c ON c.id=p.card_id JOIN card_sets s ON s.id=c.set_id
    JOIN main_sets m ON m.id=s.main_set_id
    WHERE p.avg_price>0 AND c.archived_at IS NULL AND s.archived_at IS NULL AND s.is_active
      AND m.archived_at IS NULL AND m.is_active ORDER BY p.card_id LIMIT 1`);
  return rows[0];
}
async function row(cardId: number) {
  return (await pool.query(`SELECT avg_price, sales_count, last_fetched, to_jsonb(p)->>'method' AS method
    FROM card_price_cache p WHERE card_id=$1`, [cardId])).rows[0];
}

test("18. no comparable listings preserve the cached value, timestamp and source", async (t) => {
  const before = await pricedCard();
  if (!before) return t.skip("no priced dev card");
  let calls = 0;
  t.mock.method(ebayPricingService, "searchActiveListings", async () => { calls++; return { items: [], total: 0 }; });
  const result = await ebayPricingService.fetchAndCacheCardPricing(before.card_id);
  assert.equal(calls, 2, "primary + one fallback only");
  assert.equal(result?.preserved, true);
  assert.equal(result?.avgPrice, Number(before.avg_price));
  assert.deepEqual({ card_id: before.card_id, ...(await row(before.card_id)) }, before);
});

test("18b. a failed search never writes -1 or $0 over a valid value", async (t) => {
  const before = await pricedCard();
  if (!before) return t.skip("no priced dev card");
  t.mock.method(ebayPricingService, "searchActiveListings", async () => { throw new Error("Browse API Error: 500"); });
  const result = await ebayPricingService.fetchAndCacheCardPricing(before.card_id);
  assert.equal(result?.avgPrice, Number(before.avg_price));
  assert.deepEqual({ card_id: before.card_id, ...(await row(before.card_id)) }, before);
});

test("20. quota exhaustion stops after one call and caches nothing", async (t) => {
  const before = await pricedCard();
  if (!before) return t.skip("no priced dev card");
  let calls = 0;
  t.mock.method(ebayPricingService, "searchActiveListings", async () => { calls++; throw new Error("Browse request budget exhausted"); });
  await ebayPricingService.fetchAndCacheCardPricing(before.card_id);
  assert.equal(calls, 1);
  assert.deepEqual({ card_id: before.card_id, ...(await row(before.card_id)) }, before);
});

test("primary with three usable listings skips the fallback", async () => {
  const card = { id: 1, name: "Venom", cardNumber: "73", year: 1990, parent: "1990 Impel Marvel Universe",
    subset: "1990 Impel Marvel Universe - 1990 Impel Marvel Universe", variation: null, siblings: [] };
  let calls = 0, id = 0;
  const mk = (p: number) => ({ itemId: `x${++id}`, title: "1990 Impel Marvel Universe Venom #73", price: { value: String(p), currency: "USD" }, buyingOptions: ["FIXED_PRICE"] });
  const r = await ebayPricingService.priceFromActiveListings(card, async () => { calls++; return { items: [mk(3), mk(4), mk(5)], total: 3 }; });
  assert.equal(calls, 1);
  assert.equal(r.analysis.median, 4);
});

test.after(async () => { await pool.end().catch(() => {}); });
