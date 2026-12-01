import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

/**
 * Owned-card-first nightly pricing QA (owner checklist items 1–25).
 * Uses committed, clearly-named fixture rows in the DEVELOPMENT database and
 * removes them afterwards. Every eBay response is mocked: no live calls.
 */
const DEV = process.env.NODE_ENV === "development";
const TAG = `npq-${process.pid}-${Date.now()}`;

let pool: typeof import("../db").pool;
let state: typeof import("../pricing/pricing-state");
let ebay: typeof import("../ebay-pricing");
let collectionValue: typeof import("../services/collectionValue");

const ids = { main: 0, set: 0, oldSet: 0, users: [] as number[], cards: {} as Record<string, number> };
const allCards = () => Object.values(ids.cards);

async function card(key: string, opts: { image?: boolean; set?: number; name?: string } = {}) {
  const { rows: [r] } = await pool.query(`INSERT INTO cards(set_id,card_number,name,rarity,front_image_url)
    VALUES($1,$2,$3,'Common',$4) RETURNING id`,
    [opts.set ?? ids.set, String(Object.keys(ids.cards).length + 1), opts.name ?? `Fixture Hero ${key}`,
      opts.image === false ? null : "https://example.com/x.jpg"]);
  ids.cards[key] = r.id;
  return r.id as number;
}
const own = (userIdx: number, cardId: number, qty = 1) =>
  pool.query(`INSERT INTO user_collections(user_id,card_id,quantity) VALUES($1,$2,$3)`, [ids.users[userIdx], cardId, qty]);
const price = (cardId: number, value: number, method: string | null, ageDays: number, confidence: string | null = method ? "estimate" : null) =>
  pool.query(`INSERT INTO card_price_cache(card_id,avg_price,sales_count,last_fetched,method,confidence,recent_sales)
    VALUES($1,$2,3,now()-$3*interval '1 day',$4,$5,ARRAY['https://www.ebay.com/itm/old'])`, [cardId, value, ageDays, method, confidence]);
const cacheRow = async (cardId: number) => (await pool.query(
  `SELECT avg_price::text, last_fetched, method, confidence FROM card_price_cache WHERE card_id=$1`, [cardId])).rows[0];
const stateRow = async (cardId: number) => (await pool.query(`SELECT * FROM card_pricing_state WHERE card_id=$1`, [cardId])).rows[0];
const select = (cardIds: number[], over: Partial<import("../pricing/pricing-state").NightlyConfig> = {}) =>
  state.selectNightlyCandidates(pool, { ...state.nightlyConfig(), minHoursBetweenAttempts: 0, ...over }, { onlyCardIds: cardIds });
const listing = (cardName: string, p: number, i: number) => ({
  itemId: `${TAG}-${i}`, title: `2024 ${TAG} Main ${cardName}`, price: { value: String(p), currency: "USD" },
  buyingOptions: ["FIXED_PRICE"], itemWebUrl: `https://www.ebay.com/itm/${i}`,
});

before(async () => {
  if (!DEV) return;
  ({ pool } = await import("../db"));
  state = await import("../pricing/pricing-state");
  ebay = await import("../ebay-pricing");
  collectionValue = await import("../services/collectionValue");
  await state.ensurePricingStateSchema(pool);
  ids.main = (await pool.query(`INSERT INTO main_sets(name,slug) VALUES($1,$1) RETURNING id`, [`2024 ${TAG} Main`])).rows[0].id;
  ids.set = (await pool.query(`INSERT INTO card_sets(name,year,slug,main_set_id) VALUES($1,2024,$1,$2) RETURNING id`,
    [`2024 ${TAG} Main`, ids.main])).rows[0].id;
  // Year 1950 is outside the supported range: identity is insufficient.
  ids.oldSet = (await pool.query(`INSERT INTO card_sets(name,year,slug,main_set_id) VALUES($1,1950,$1,$2) RETURNING id`,
    [`${TAG} Undated`, ids.main])).rows[0].id;
  for (let i = 0; i < 4; i++) {
    ids.users.push((await pool.query(`INSERT INTO users(username,email) VALUES($1,$2) RETURNING id`,
      [`${TAG}-u${i}`, `${TAG}-u${i}@example.invalid`])).rows[0].id);
  }
});

after(async () => {
  if (!DEV) return;
  const cardIds = allCards();
  await pool.query(`DELETE FROM user_collections WHERE user_id = ANY($1::int[])`, [ids.users]);
  await pool.query(`DELETE FROM user_wishlists WHERE user_id = ANY($1::int[])`, [ids.users]);
  await pool.query(`DELETE FROM soldgraph_price_cache WHERE card_id = ANY($1::int[])`, [cardIds]);
  await pool.query(`DELETE FROM ebay_browse_reservations WHERE card_id = ANY($1::int[])`, [cardIds]);
  await pool.query(`DELETE FROM pricing_nightly_runs WHERE run_id LIKE 'npq-%' OR run_id IN (SELECT run_id FROM pricing_nightly_runs WHERE started_at > now() - interval '1 hour' AND attempted <= 20)`);
  await pool.query(`DELETE FROM cards WHERE id = ANY($1::int[])`, [cardIds]); // cascades cache/state/invalidations
  await pool.query(`DELETE FROM card_sets WHERE id = ANY($1::int[])`, [[ids.set, ids.oldSet]]);
  await pool.query(`DELETE FROM main_sets WHERE id=$1`, [ids.main]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [ids.users]);
  await pool.end().catch(() => {});
});

const t = (name: string, fn: (ctx: import("node:test").TestContext) => Promise<void>) => test(name, { skip: !DEV }, fn);

t("1/2/4/6/7. tiers: owned before catalog, images not required, legacy before stale, one row per card", async () => {
  const noPrice = await card("ownedNoPriceNoImage", { image: false });
  const legacy = await card("ownedLegacy");
  const stale = await card("ownedStale");
  const fresh = await card("ownedFresh");
  const catalog = await card("catalogOnly");
  const popular = await card("ownedByThree");
  await own(0, noPrice); await own(0, legacy); await own(0, stale); await own(0, fresh);
  for (const u of [0, 1, 2]) await own(u, popular);
  await price(legacy, 12, null, 200);
  await price(stale, 8, "ebay_active_median_v2", 45);
  await price(fresh, 9, "ebay_active_median_v2", 5);
  const got = await select([noPrice, legacy, stale, fresh, catalog, popular]);
  const tierOf = Object.fromEntries(got.map(c => [c.cardId, c.tier]));
  assert.equal(tierOf[noPrice], "P2", "owned card without an image is eligible (item 2)");
  assert.equal(tierOf[popular], "P2");
  assert.equal(tierOf[legacy], "P3");
  assert.equal(tierOf[stale], "P4", "stale current-method estimate becomes eligible (item 6)");
  assert.equal(tierOf[catalog], "P6");
  assert.equal(tierOf[fresh], undefined, "recent current-method estimate is not reprocessed (item 5)");
  assert.equal(got.filter(c => c.cardId === popular).length, 1, "a card owned by three collectors appears once (item 7)");
  assert.equal(got.find(c => c.cardId === popular)!.owners, 3);
  assert.deepEqual(got.map(c => c.cardId), [popular, noPrice, legacy, stale, catalog], "owner count breaks ties; owned before catalog (item 1)");
});

t("5. recently attempted cards are not picked again within the attempt cooldown", async () => {
  const c = await card("recentAttempt");
  await own(0, c);
  await pool.query(`INSERT INTO card_pricing_state(card_id,last_attempt_at,last_outcome) VALUES($1,now()-interval '2 hours','provider_error')`, [c]);
  assert.equal((await select([c], { minHoursBetweenAttempts: 20 })).length, 0);
  assert.equal((await select([c], { minHoursBetweenAttempts: 1 })).length, 1);
});

t("8. bounded allocation: lower tiers keep a share; one large collection cannot fill the night", async () => {
  const big: number[] = [];
  for (let i = 0; i < 12; i++) { const c = await card(`big${i}`); await own(3, c); big.push(c); }
  const small = await card("smallCollector"); await own(2, small);
  const wish = await card("wishOnly");
  await pool.query(`INSERT INTO user_wishlists(user_id,card_id) VALUES($1,$2)`, [ids.users[1], wish]);
  const cat = await card("catalogTail");
  const got = await select([...big, small, wish, cat], { cardLimit: 10, tierShares: { P1: 100, P2: 60, P3: 10, P4: 10, P5: 10, P6: 10 } });
  assert.equal(got.length, 10);
  assert.ok(got.some(c => c.cardId === wish && c.tier === "P5"), "wishlist share admitted");
  assert.ok(got.some(c => c.cardId === cat && c.tier === "P6"), "catalog share admitted");
  const p2 = got.filter(c => c.tier === "P2").map(c => c.cardId);
  assert.ok(p2.slice(0, 2).includes(small), "a small collection's card is interleaved near the front, not after all 12");
  const unused = await select([...big, small, wish, cat], { cardLimit: 16, tierShares: { P1: 100, P2: 10, P3: 0, P4: 0, P5: 10, P6: 10 } });
  assert.equal(unused.length, 15, "unused share flows to other tiers so capacity is not wasted");
});

t("9. no-match backoff 7 → 30 → 90 days, reset on success", async () => {
  const cfg = state.nightlyConfig();
  const c = await card("backoff");
  await state.recordAttempt(pool, c, "no_match", cfg);
  let s = await stateRow(c);
  assert.equal(s.consecutive_no_match, 1);
  const days = (d: Date) => Math.round((new Date(d).getTime() - Date.now()) / 86400000);
  assert.equal(days(s.next_eligible_at), 7);
  assert.equal((await select([c])).length, 0, "card is not eligible during backoff");
  await state.recordAttempt(pool, c, "no_match", cfg); assert.equal(days((await stateRow(c)).next_eligible_at), 30);
  await state.recordAttempt(pool, c, "no_match_preserved", cfg); assert.equal(days((await stateRow(c)).next_eligible_at), 90);
  await state.recordAttempt(pool, c, "no_match", cfg); assert.equal(days((await stateRow(c)).next_eligible_at), 90);
  await state.recordAttempt(pool, c, "estimate", cfg);
  s = await stateRow(c);
  assert.equal(s.consecutive_no_match, 0); assert.equal(s.next_eligible_at, null);
});

t("10/20. provider errors and quota exhaustion are not no-match evidence", async () => {
  const cfg = state.nightlyConfig();
  const c = await card("providerErr");
  await state.recordAttempt(pool, c, "no_match", cfg);
  await state.recordAttempt(pool, c, "provider_error", cfg, "Browse API Error: 500");
  const s = await stateRow(c);
  assert.equal(s.consecutive_no_match, 1, "count unchanged by a provider error");
  assert.equal(s.last_outcome, "provider_error");
  assert.ok(Math.abs(new Date(s.next_eligible_at).getTime() - Date.now() - cfg.providerErrorRetryHours * 3600000) < 60000);
  const q = await card("quotaHit");
  await state.recordAttempt(pool, q, "quota_exhausted", cfg);
  assert.equal(await stateRow(q), undefined, "quota exhaustion leaves no trace on the card");
});

t("3. insufficient identity: skipped safely, recorded, no search, catalog untouched", async (tt) => {
  const c = await card("undated", { set: ids.oldSet });
  await own(0, c);
  const before = (await pool.query(`SELECT * FROM cards WHERE id=$1`, [c])).rows[0];
  let calls = 0;
  tt.mock.method(ebay.ebayPricingService, "searchActiveListings", async () => { calls++; return { items: [], total: 0 }; });
  const r = await ebay.ebayPricingService.fetchAndCacheCardPricing(c);
  assert.equal(r?.outcome, "insufficient_metadata");
  assert.equal(calls, 0);
  assert.equal(await cacheRow(c), undefined, "nothing cached");
  await ebay.runNightlyPricingBackfill(10, { onlyCardIds: [c], delayMs: 0 });
  assert.equal((await stateRow(c)).last_outcome, "insufficient_metadata");
  assert.equal(ebay.getNightlyBackfillStatus().lastRun?.counters?.skippedMetadata, 1);
  assert.deepEqual((await pool.query(`SELECT * FROM cards WHERE id=$1`, [c])).rows[0], before);
  assert.equal(state.missingPricingIdentity({ name: "Wolverine", year: 1992, parent: "Marvel Masterpieces", subset: null }), null);
  assert.equal(state.missingPricingIdentity({ name: "", year: 1992, parent: "x", subset: "x" }), "name");
});

t("11/14. valid (including high-value) estimates survive unsuccessful refreshes and are never auto-invalidated", async (tt) => {
  const c = await card("grail");
  await own(0, c);
  await price(c, 5000, null, 300);
  const before = await cacheRow(c);
  tt.mock.method(ebay.ebayPricingService, "searchActiveListings", async () => ({ items: [], total: 0 }));
  await ebay.runNightlyPricingBackfill(10, { onlyCardIds: [c], delayMs: 0 });
  assert.deepEqual(await cacheRow(c), before, "value, date and legacy marker unchanged");
  assert.equal((await stateRow(c)).last_outcome, "no_match_preserved");
  assert.equal((await pool.query(`SELECT count(*)::int n FROM card_price_invalidations WHERE card_id=$1`, [c])).rows[0].n, 0);
  assert.equal(ebay.getNightlyBackfillStatus().lastRun?.counters?.preserved, 1);
});

t("12/13/15/25. invalidation excludes the value from totals, keeps an audit copy, and a later estimate restores it", async (tt) => {
  const bad = await card("printingPlate", { name: `Spider-Man ${TAG}` });
  const good = await card("goodValue");
  await own(1, bad); await own(1, good, 2);
  await price(bad, 85097.86, null, 400);
  await price(good, 10, "ebay_active_median_v2", 3);
  const before = await collectionValue.getCollectionValueSummary(ids.users[1]);
  assert.equal(before.totalValue, 85117.86);

  const res = await state.invalidateCardPrice(pool, bad, "Old listings were other cards' printing plates", "cohort replay: 0 matches", "test");
  assert.equal(res.invalidated, true);
  const afterInv = await collectionValue.getCollectionValueSummary(ids.users[1]);
  assert.equal(afterInv.totalValue, 20, "invalidated value excluded; quantity-inclusive good value kept");
  assert.equal(afterInv.unpricedCards, before.unpricedCards + 1);
  const audit = (await pool.query(`SELECT * FROM card_price_invalidations WHERE card_id=$1`, [bad])).rows[0];
  assert.equal(Number(audit.original_price), 85097.86);
  assert.equal(audit.original_method, null);
  assert.deepEqual(audit.original_recent_sales, ["https://www.ebay.com/itm/old"]);
  assert.ok(audit.original_last_fetched && audit.reason && audit.invalidated_at);
  assert.equal((await state.invalidateCardPrice(pool, bad, "again please", null, "test")).invalidated, false, "idempotent");
  assert.equal((await select([bad]))[0]?.tier, "P1", "invalidated card is queued first");

  // A refresh with no match keeps it unavailable (does not revive the old value).
  tt.mock.method(ebay.ebayPricingService, "searchActiveListings", async () => ({ items: [], total: 0 }));
  await ebay.ebayPricingService.fetchAndCacheCardPricing(bad);
  assert.equal((await cacheRow(bad)).confidence, "invalidated");
  assert.equal((await collectionValue.getCollectionValueSummary(ids.users[1])).totalValue, 20);

  tt.mock.restoreAll();
  const num = (await pool.query(`SELECT card_number FROM cards WHERE id=$1`, [bad])).rows[0].card_number;
  const title = `Spider-Man ${TAG} #${num}`;
  tt.mock.method(ebay.ebayPricingService, "searchActiveListings", async () => ({
    items: [listing(title, 40, 1), listing(title, 50, 2), listing(title, 60, 3)], total: 3 }));
  const r = await ebay.ebayPricingService.fetchAndCacheCardPricing(bad);
  assert.ok(r && r.avgPrice > 0, `restored with a legitimate estimate (${JSON.stringify(r?.outcome)})`);
  const restored = (await pool.query(`SELECT * FROM card_price_invalidations WHERE card_id=$1`, [bad])).rows[0];
  assert.ok(restored.restored_at); assert.equal(Number(restored.restored_price), r!.avgPrice);
  assert.equal(Number(restored.original_price), 85097.86, "audit record retained after restore");
  const final = await collectionValue.getCollectionValueSummary(ids.users[1]);
  assert.equal(final.totalValue, 20 + r!.avgPrice);
  assert.equal(final.pricedCards, before.pricedCards);
});

t("16/17. fresh sold-price estimates are not overwritten; background runs never touch Side Kick or SoldGraph", async (tt) => {
  const c = await card("soldPreferred");
  await own(0, c);
  await price(c, 30, null, 200);
  await pool.query(`INSERT INTO soldgraph_price_cache(card_id,query,result,refreshed_at,expires_at)
    VALUES($1,'q','{"median":55,"usableCount":4}',now(),now()+interval '14 days')`, [c]);
  assert.equal((await select([c])).length, 0, "owned card with a fresh sold estimate is not queued");
  const usage = (await pool.query(`SELECT coalesce(sum(consumed),0)::int n FROM market_refresh_usage`)).rows[0].n;
  const sgBudget = (await pool.query(`SELECT count(*)::int n FROM soldgraph_request_budget`)).rows[0].n;
  const sgRow = (await pool.query(`SELECT result, refreshed_at FROM soldgraph_price_cache WHERE card_id=$1`, [c])).rows[0];
  const other = await card("plainOwned"); await own(0, other);
  tt.mock.method(ebay.ebayPricingService, "searchActiveListings", async () => ({ items: [], total: 0 }));
  await ebay.runNightlyPricingBackfill(10, { onlyCardIds: [c, other], delayMs: 0 });
  assert.equal((await pool.query(`SELECT coalesce(sum(consumed),0)::int n FROM market_refresh_usage`)).rows[0].n, usage);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM soldgraph_request_budget`)).rows[0].n, sgBudget);
  assert.deepEqual((await pool.query(`SELECT result, refreshed_at FROM soldgraph_price_cache WHERE card_id=$1`, [c])).rows[0], sgRow);
  assert.equal(Number((await cacheRow(c)).avg_price), 30);
});

t("18/20. budget counts every reserved call (fallbacks included); quota exhaustion stops the run", async () => {
  const cs: number[] = [];
  for (let i = 0; i < 5; i++) { const c = await card(`budget${i}`); await own(0, c); cs.push(c); }
  const { ebayRequestContext } = await import("../pricing/ebay-budget");
  let fetched = 0;
  // Each card uses a primary + fallback search: two reservations.
  const twoCalls = async (cardId: number) => {
    fetched++;
    const runId = ebayRequestContext.getStore()!.runId;
    await pool.query(`INSERT INTO ebay_browse_reservations(card_id,run_id) VALUES($1,$2),($1,$2)`, [cardId, runId]);
    return { avgPrice: 0, salesCount: 0, lastFetched: new Date(), outcome: "no_match" as const };
  };
  await ebay.runNightlyPricingBackfill(10, { onlyCardIds: cs, delayMs: 0, fetch: twoCalls, callBudget: 5 });
  assert.equal(fetched, 2, "2 cards × 2 calls = 4; a third card could need 2 more and exceed 5");
  assert.equal(ebay.getNightlyBackfillStatus().lastRun?.stopReason, "call_budget");
  assert.equal(ebay.getNightlyBackfillStatus().lastRun?.apiCalls, 4);

  let seen = 0;
  const quota = async () => { seen++; return seen === 1
    ? { avgPrice: 10, salesCount: 3, lastFetched: new Date(), outcome: "estimate" as const }
    : { avgPrice: -1, salesCount: 0, lastFetched: new Date(), outcome: "quota_exhausted" as const }; };
  const remaining = cs.slice(2);
  await ebay.runNightlyPricingBackfill(10, { onlyCardIds: remaining, delayMs: 0, fetch: quota });
  assert.equal(seen, 2, "stops at the first quota exhaustion");
  const run = ebay.getNightlyBackfillStatus().lastRun!;
  assert.equal(run.stopReason, "ebay_quota_exhausted"); assert.equal(run.status, "completed");
  const quotaCard = (await select(remaining, { minHoursBetweenAttempts: 20 })).map(c => c.cardId);
  assert.equal(quotaCard.length, 2, "the quota-hit card and the untouched card remain eligible next night (item 22)");
});

t("19. interactive capacity: background reservations stop at the safety reserve", async () => {
  const { reserveBrowseRequest, ebayRequestContext } = await import("../pricing/ebay-budget");
  const schema = `npq_budget_${process.pid}`;
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const iso = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}`, max: 2 });
  const prev = process.env.EBAY_BROWSE_SAFETY_RESERVE;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    process.env.EBAY_BROWSE_SAFETY_RESERVE = "1000";
    const live = async () => ({ remaining: 1003, reset: new Date(Date.now() + 86400000).toISOString() });
    const results = await ebayRequestContext.run({ runId: "npq-reserve", limit: 100, stop: { exhausted: false } }, async () => {
      const out: string[] = [];
      for (let i = 0; i < 5; i++) out.push(await reserveBrowseRequest(iso, live).then(() => "ok", () => "blocked"));
      return { out, stop: ebayRequestContext.getStore()!.stop!.exhausted };
    });
    assert.deepEqual(results.out, ["ok", "ok", "ok", "blocked", "blocked"], "stops once exactly 1,000 calls are left for collectors");
    assert.equal(results.stop, true, "the run is told to stop");
  } finally {
    if (prev === undefined) delete process.env.EBAY_BROWSE_SAFETY_RESERVE; else process.env.EBAY_BROWSE_SAFETY_RESERVE = prev;
    await iso.end().catch(() => {});
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await admin.end().catch(() => {});
  }
});

t("21. a run held by another instance is skipped (cross-instance lock)", async () => {
  const c = await card("lockHeld"); await own(0, c);
  const holder = await pool.connect();
  let fetched = 0;
  try {
    await holder.query(`SELECT pg_advisory_lock(hashtext('nightly-pricing-backfill'))`);
    await ebay.runNightlyPricingBackfill(10, { onlyCardIds: [c], delayMs: 0, fetch: async () => { fetched++; return null; } });
    assert.equal(fetched, 0);
    assert.equal(ebay.getNightlyBackfillStatus().running, false);
  } finally {
    await holder.query(`SELECT pg_advisory_unlock(hashtext('nightly-pricing-backfill'))`);
    holder.release();
  }
});

t("22/23/24. interrupted run resumes; connections released; ownership and XP unchanged", async () => {
  const cs: number[] = [];
  for (let i = 0; i < 3; i++) { const c = await card(`resume${i}`); await own(2, c, 2); cs.push(c); }
  const snap = async () => ({
    owned: (await pool.query(`SELECT card_id, quantity FROM user_collections WHERE user_id = ANY($1::int[]) ORDER BY id`, [ids.users])).rows,
    xp: (await pool.query(`SELECT count(*)::int n FROM xp_events WHERE user_id = ANY($1::int[])`, [ids.users])).rows[0].n,
  });
  const before = await snap();
  let n = 0;
  const crash = async (cardId: number) => {
    if (++n === 2) throw Object.assign(new Error("Connection terminated unexpectedly"), { code: "57P01" });
    await price(cardId, 5, "ebay_active_median_v2", 0);
    return { avgPrice: 5, salesCount: 3, lastFetched: new Date(), outcome: "estimate" as const };
  };
  await ebay.runNightlyPricingBackfill(10, { onlyCardIds: cs, delayMs: 0, fetch: crash });
  const outcomes = await Promise.all(cs.map(async c => (await stateRow(c))?.last_outcome));
  assert.deepEqual(outcomes.sort(), ["estimate", "estimate", "provider_error"], "the failure did not stop the run");
  const failed = cs[outcomes.indexOf("provider_error")] ?? cs.find(async c => (await stateRow(c)).last_outcome === "provider_error");
  assert.equal((await select(cs, { minHoursBetweenAttempts: 20 })).length, 0, "nothing is re-processed the same night");
  // Next night: the interrupted card's retry window has passed; priced cards stay fresh.
  await pool.query(`UPDATE card_pricing_state SET last_attempt_at=last_attempt_at-interval '25 hours',
    next_eligible_at=next_eligible_at-interval '25 hours' WHERE card_id = ANY($1::int[])`, [cs]);
  const next = await select(cs, { minHoursBetweenAttempts: 20 });
  assert.equal(next.length, 1); assert.equal(next[0].tier, "P2");
  void failed;
  assert.equal(ebay.getNightlyBackfillStatus().running, false);
  assert.equal(pool.waitingCount, 0);
  assert.equal(pool.idleCount, pool.totalCount, "every connection (including the lock connection) was returned");
  assert.deepEqual(await snap(), before);
});

t("simulated nightly run with saved responses: mixed tiers and outcomes", async () => {
  const sim: Record<string, number> = {};
  for (const k of ["simNoPrice", "simLegacy", "simStale", "simWish", "simCatalog", "simError"]) sim[k] = await card(k, { name: `Hulk ${k}` });
  await own(0, sim.simNoPrice); await own(0, sim.simLegacy); await own(1, sim.simLegacy); await own(0, sim.simStale); await own(0, sim.simError);
  await pool.query(`INSERT INTO user_wishlists(user_id,card_id) VALUES($1,$2)`, [ids.users[1], sim.simWish]);
  await price(sim.simLegacy, 400, null, 500);
  await price(sim.simStale, 7, "ebay_active_median_v2", 40);
  const saved: Record<number, (n: string) => any> = {
    [sim.simNoPrice]: n => ({ items: [listing(n, 3, 11), listing(n, 4, 12), listing(n, 5, 13)], total: 3 }),
    [sim.simLegacy]: () => ({ items: [], total: 0 }),
    [sim.simStale]: n => ({ items: [listing(n, 9, 21)], total: 1 }),
    [sim.simWish]: n => ({ items: [listing(n, 20, 31), listing(n, 22, 32), listing(n, 24, 33)], total: 3 }),
    [sim.simCatalog]: () => ({ items: [], total: 0 }),
  };
  const cardByQuery = new Map<string, number>();
  for (const [k, id] of Object.entries(sim)) cardByQuery.set(k, id);
  const { ebayRequestContext } = await import("../pricing/ebay-budget");
  let calls = 0;
  const search = async (_q: string) => {
    calls++;
    const id = ebayRequestContext.getStore()!.cardId!;
    if (id === sim.simError) throw new Error("Browse API Error: 503");
    const key = [...cardByQuery.entries()].find(([, v]) => v === id)![0];
    return saved[id](`Hulk ${key} #${Object.values(ids.cards).indexOf(id) + 1}`);
  };
  const originalSearch = ebay.ebayPricingService.searchActiveListings;
  (ebay.ebayPricingService as any).searchActiveListings = search;
  try {
    await ebay.runNightlyPricingBackfill(50, { onlyCardIds: Object.values(sim), delayMs: 0 });
  } finally {
    (ebay.ebayPricingService as any).searchActiveListings = originalSearch;
  }
  const run = ebay.getNightlyBackfillStatus().lastRun!;
  const c = run.counters!;
  console.log(`[simulation] ${JSON.stringify({ status: run.status, stop: run.stopReason ?? null, searches: calls, ...c })}`);
  assert.equal(c.attempted, 6);
  assert.deepEqual(c.tiers, { P2: 2, P3: 1, P4: 1, P5: 1, P6: 1 });
  assert.equal(c.estimates, 2); assert.equal(c.limited, 1);
  assert.equal(c.providerErrors, 1); assert.equal(c.noMatch, 2); assert.equal(c.preserved, 1);
  assert.equal(Number((await cacheRow(sim.simLegacy)).avg_price), 400, "legacy value preserved on no match");
  assert.equal((await stateRow(sim.simError)).consecutive_no_match, 0);
  assert.ok(calls <= 12, "at most two searches per card");
  const saved_ = (await pool.query(`SELECT * FROM pricing_nightly_runs ORDER BY id DESC LIMIT 1`)).rows[0];
  assert.equal(saved_.status, "completed"); assert.equal(saved_.attempted, 6);
  const status = await state.pricingAdminStatus(pool);
  assert.ok(status.lastRuns.length >= 1 && status.ownedCoverage.owned >= 1 && Array.isArray(status.ownedPriceAge));
});
