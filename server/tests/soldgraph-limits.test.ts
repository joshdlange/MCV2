import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {
  SoldgraphCache, soldgraphLimit, outcomeForPrice,
  SOLDGRAPH_DEFAULT_30_DAY_BUDGET, SOLDGRAPH_DEFAULT_DAILY_BUDGET,
} from "../pricing/soldgraph-cache";
import type { SoldgraphClient } from "../pricing/soldgraph-client";

// All provider calls are mocked; no paid SoldGraph requests are made.
delete process.env.SOLDGRAPH_30_DAY_BUDGET;
delete process.env.SOLDGRAPH_DAILY_BUDGET;

test("default app limits are 1,500 per rolling 30 days and 50 per day, env-configurable", () => {
  assert.equal(SOLDGRAPH_DEFAULT_30_DAY_BUDGET, 1500);
  assert.equal(SOLDGRAPH_DEFAULT_DAILY_BUDGET, 50);
  assert.equal(soldgraphLimit("SOLDGRAPH_30_DAY_BUDGET"), 1500);
  assert.equal(soldgraphLimit("SOLDGRAPH_DAILY_BUDGET"), 50);
  process.env.SOLDGRAPH_DAILY_BUDGET = "75";
  try { assert.equal(soldgraphLimit("SOLDGRAPH_DAILY_BUDGET"), 75); }
  finally { delete process.env.SOLDGRAPH_DAILY_BUDGET; }
  process.env.SOLDGRAPH_DAILY_BUDGET = "0";
  try { assert.throws(() => soldgraphLimit("SOLDGRAPH_DAILY_BUDGET"), /Invalid/); }
  finally { delete process.env.SOLDGRAPH_DAILY_BUDGET; }
});

test("outcome classification", () => {
  assert.equal(outcomeForPrice({ source: "SOLDGRAPH_SOLD_COMPS" }), "sold_comps");
  assert.equal(outcomeForPrice({ source: "SOLDGRAPH_LIMITED_DATA" }), "limited_data");
  assert.equal(outcomeForPrice({ source: "LEGACY_ACTIVE_ESTIMATE" }), "ebay_fallback");
  assert.equal(outcomeForPrice({ source: "SOLDGRAPH_NO_COMPS" }), "no_comps");
});

const row = (id: string, amount = 60) => ({
  id, title: "2026 Topps Chrome Marvel Knull FF-23 Fanfare", link: `https://www.ebay.com/itm/${id}`,
  displayed_price: { amount, currency: "USD" }, displayed_price_range: null,
  best_offer_accepted: false, sold_date: "2026-11-01", condition: "Used",
});

test("limits, counted fallback searches, outcomes and concurrency (isolated PostgreSQL schema)",
  { skip: process.env.NODE_ENV !== "development" }, async () => {
  const schema = `sg_limits_${process.pid}_${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}`, max: 10 });
  let searches = 0;
  let mode: "three" | "one" | "empty" | "fail" = "three";
  const fake = {
    usage: async () => ({ plan: "lite", limit: 2000, used: 100, remaining: 1900, window: "rolling_30_days" }),
    search: async () => {
      searches++;
      await new Promise(r => setTimeout(r, 20));
      if (mode === "fail") throw new Error("provider down");
      if (mode === "empty") return { data: [] };
      if (mode === "one") return { data: [row("a")] };
      return { data: [row("a", 50), row("b", 60), row("c", 70)] };
    },
  } as unknown as SoldgraphClient;
  const charged = async () => (await pool.query(
    "SELECT count(*)::int AS n FROM soldgraph_request_budget WHERE charged")).rows[0].n;
  const outcomes = async (cardId: number) => (await pool.query(
    "SELECT outcome, charged FROM soldgraph_request_budget WHERE card_id=$1 ORDER BY id", [cardId])).rows;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await pool.query(`CREATE TABLE users(id integer PRIMARY KEY,plan text,is_admin boolean DEFAULT false);
      INSERT INTO users VALUES(1,'SIDE_KICK',false),(2,'SUPER_HERO',false);
      CREATE TABLE main_sets(id integer PRIMARY KEY,name text);
      CREATE TABLE card_sets(id integer PRIMARY KEY,main_set_id integer,year integer,name text);
      CREATE TABLE cards(id integer PRIMARY KEY,set_id integer,name text,card_number text,variation text,
        archived_at timestamptz,created_at timestamptz DEFAULT now());
      CREATE TABLE card_price_cache(id serial,card_id integer,avg_price numeric,sales_count integer,last_fetched timestamptz DEFAULT now());
      INSERT INTO main_sets VALUES(1,'2026 Topps Chrome Marvel');
      INSERT INTO card_sets VALUES(1,1,2026,'Fanfare');
      INSERT INTO cards(id,set_id,name,card_number) SELECT id,1,'Knull','FF-23' FROM generate_series(1,40) id;
      INSERT INTO card_price_cache(card_id,avg_price,sales_count) VALUES(4,25,2);`);
    const cache = new SoldgraphCache(pool, fake);
    await cache.init();

    // Simulate the production state: the old 80-search allowance fully used
    // (older pre-migration rows have no outcome and default to charged).
    await pool.query(`INSERT INTO soldgraph_request_budget(card_id,requested_at)
      SELECT 40, now()-interval '5 days' FROM generate_series(1,80)`);
    await cache.refresh(1, 2);
    assert.equal(searches, 1, "no longer blocked by the old 80-search allowance");
    assert.deepEqual(await outcomes(1), [{ outcome: "sold_comps", charged: true }]);

    // Cache hit: no provider call, recorded but not charged.
    await cache.refresh(1, 2);
    assert.equal(searches, 1);
    assert.deepEqual((await outcomes(1))[1], { outcome: "cache_hit", charged: false });

    // Limited data.
    mode = "one";
    await cache.refresh(2, 2);
    assert.deepEqual(await outcomes(2), [{ outcome: "limited_data", charged: true }]);

    // No comps on primary → broader fallback search is also counted (2 charged rows).
    mode = "empty";
    const before = await charged();
    await cache.refresh(3, 2);
    assert.equal(await charged(), before + 2, "fallback search counts toward limits");
    assert.deepEqual(await outcomes(3), [{ outcome: "no_comps", charged: true }, { outcome: "no_comps", charged: true }]);
    // Same, but an eBay estimate exists → ebay_fallback.
    await cache.refresh(4, 2);
    assert.deepEqual((await outcomes(4)).map(o => o.outcome), ["ebay_fallback", "ebay_fallback"]);
    assert.equal((await cache.read(4)).avgPrice, 25, "existing eBay estimate preserved");

    // Provider failure → safe fallback to eBay estimate, outcome recorded, still charged.
    mode = "fail";
    await pool.query("DELETE FROM soldgraph_price_cache WHERE card_id=4");
    const fell = await cache.refreshWithFallback(4, 2);
    assert.equal(fell.avgPrice, 25);
    assert.equal(fell.source, "LEGACY_ACTIVE_ESTIMATE");
    assert.equal((await outcomes(4)).at(-1)!.outcome, "provider_failure");
    assert.equal((await outcomes(4)).at(-1)!.charged, true, "ambiguous provider calls stay counted");

    // Bookkeeping rows never consume allowance.
    mode = "three";
    await pool.query(`INSERT INTO soldgraph_request_budget(card_id,charged,outcome)
      SELECT 40,false,'cache_hit' FROM generate_series(1,3000)`);

    // Daily cap: 50 charged searches in 24h → blocked, no provider call.
    const today = (await pool.query(`SELECT count(*)::int AS n FROM soldgraph_request_budget
      WHERE charged AND requested_at>now()-interval '24 hours'`)).rows[0].n;
    await pool.query(`INSERT INTO soldgraph_request_budget(card_id) SELECT 40 FROM generate_series(1,$1::int)`, [49 - today]);
    // Exactly one daily slot left; two different cards race for it.
    const calls = searches;
    const raced = await Promise.allSettled([cache.refresh(10, 2), new SoldgraphCache(pool, fake).refresh(11, 2)]);
    assert.equal(searches, calls + 1, "concurrent requests cannot exceed the remaining allowance");
    assert.equal(raced.filter(r => r.status === "rejected").length, 1);
    await assert.rejects(cache.refresh(12, 2), /budget reached/);
    assert.equal(searches, calls + 1);
    assert.equal((await outcomes(12))[0].outcome, "quota_blocked");
    assert.equal((await outcomes(12))[0].charged, false);

    // Rolling 30-day cap of 1,500 (move today's rows back so only the monthly cap applies).
    await pool.query("UPDATE soldgraph_request_budget SET requested_at=now()-interval '2 days'");
    const month = await charged();
    await pool.query(`INSERT INTO soldgraph_request_budget(card_id,requested_at)
      SELECT 40, now()-interval '3 days' FROM generate_series(1,$1::int)`, [1499 - month]);
    await cache.refresh(13, 2);
    assert.equal(searches, calls + 2, "search #1,500 allowed");
    await assert.rejects(cache.refresh(14, 2), /budget reached/);
    assert.equal(searches, calls + 2, "search #1,501 blocked");
    // Rows older than 30 days fall out of the window.
    await pool.query("UPDATE soldgraph_request_budget SET requested_at=now()-interval '31 days' WHERE card_id=40 AND charged");
    await cache.refresh(14, 2);
    assert.equal(searches, calls + 3);

    // Provider safety reserve still enforced regardless of app allowance.
    await pool.query("UPDATE soldgraph_quota_snapshot SET remaining=100,reserve=100,captured_at=now()");
    await assert.rejects(cache.refresh(15, 2), /safety reserve/);
    assert.equal(searches, calls + 3);
    assert.equal((await outcomes(15))[0].outcome, "quota_blocked");
    await pool.query("DELETE FROM soldgraph_quota_snapshot");

    // Side Kick lifetime cap (20) unchanged; blocked refresh recorded, no search.
    await pool.query("INSERT INTO market_refresh_usage(user_id,consumed) VALUES(1,20)");
    const gated = await cache.refresh(16, 1);
    assert.equal("upgradeRequired" in gated && gated.upgradeRequired, true);
    assert.equal(searches, calls + 3);
    assert.equal((await outcomes(16))[0].outcome, "quota_blocked");
    assert.equal((await pool.query("SELECT consumed FROM market_refresh_usage WHERE user_id=1")).rows[0].consumed, 20,
      "no extra refreshes granted");
    // SUPER_HERO has no lifetime cap.
    await pool.query("INSERT INTO market_refresh_usage(user_id,consumed) VALUES(2,500)");
    await cache.refresh(17, 2);
    assert.equal(searches, calls + 4);
  } finally {
    await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end();
  }
});
