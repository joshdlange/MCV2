import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { getTableConfig } from "drizzle-orm/pg-core";
import { SoldgraphCache } from "../pricing/soldgraph-cache";
import { SoldgraphBulk } from "../pricing/soldgraph-bulk";
import type { SoldgraphClient } from "../pricing/soldgraph-client";
import {
  soldgraphPriceCache, soldgraphRequestBudget, marketRefreshUsage, soldgraphPriceDemand,
  soldgraphQuotaSnapshot, soldgraphBulkJobs, soldgraphBulkItems,
} from "../../shared/schema";

delete process.env.SOLDGRAPH_30_DAY_BUDGET;
delete process.env.SOLDGRAPH_DAILY_BUDGET;

// Exactly the pre-upgrade production DDL (Dec 2026): request budget without
// charged / outcome / user_id.
const LEGACY_DDL = `
  CREATE TABLE users(id integer PRIMARY KEY, plan text, is_admin boolean DEFAULT false);
  CREATE TABLE main_sets(id integer PRIMARY KEY, name text);
  CREATE TABLE card_sets(id integer PRIMARY KEY, main_set_id integer, year integer, name text);
  CREATE TABLE cards(id integer PRIMARY KEY, set_id integer, name text, card_number text, variation text,
    archived_at timestamptz, created_at timestamptz DEFAULT now());
  CREATE TABLE user_collections(card_id integer, quantity integer);
  CREATE TABLE pc_binder_cards(card_id integer);
  CREATE TABLE card_price_cache(id serial, card_id integer, avg_price numeric, sales_count integer, last_fetched timestamptz DEFAULT now());
  CREATE TABLE soldgraph_price_cache (
    card_id integer PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    provider text NOT NULL DEFAULT 'soldgraph', query text NOT NULL,
    result jsonb, refreshed_at timestamptz, expires_at timestamptz, retry_after timestamptz, last_error text);
  CREATE TABLE soldgraph_request_budget (
    id bigserial PRIMARY KEY, card_id integer NOT NULL, requested_at timestamptz NOT NULL DEFAULT now());
  CREATE INDEX soldgraph_budget_time ON soldgraph_request_budget(requested_at);
  CREATE TABLE market_refresh_usage (
    user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    consumed integer NOT NULL DEFAULT 0 CHECK(consumed>=0));
  CREATE TABLE soldgraph_price_demand (
    card_id integer PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, requested_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE soldgraph_quota_snapshot (
    id integer PRIMARY KEY CHECK(id=1), remaining integer NOT NULL,
    reserve integer NOT NULL, baseline bigint NOT NULL, captured_at timestamptz NOT NULL DEFAULT now());
`;

test("declared schema matches the runtime SoldGraph tables column-for-column", () => {
  const cols = (t: any) => getTableConfig(t).columns.map(c => `${c.name}:${c.getSQLType()}:${c.notNull}`);
  assert.deepEqual(cols(soldgraphRequestBudget), [
    "id:bigserial:true", "card_id:integer:true", "requested_at:timestamp with time zone:true",
    "charged:boolean:true", "outcome:text:false", "user_id:integer:false"]);
  assert.deepEqual(cols(marketRefreshUsage), ["user_id:integer:true", "consumed:integer:true"]);
  assert.equal(getTableConfig(soldgraphPriceCache).columns.length, 8);
  assert.equal(getTableConfig(soldgraphPriceDemand).columns.length, 2);
  assert.equal(getTableConfig(soldgraphQuotaSnapshot).columns.length, 5);
  assert.equal(getTableConfig(soldgraphBulkJobs).columns.length, 5);
  assert.equal(getTableConfig(soldgraphBulkItems).columns.length, 4);
  // Constraint names match the existing database so publishing sees no rename.
  assert.deepEqual(getTableConfig(soldgraphPriceCache).foreignKeys.map(f => f.getName()), ["soldgraph_price_cache_card_id_fkey"]);
  assert.deepEqual(getTableConfig(marketRefreshUsage).foreignKeys.map(f => f.getName()), ["market_refresh_usage_user_id_fkey"]);
  assert.deepEqual(getTableConfig(soldgraphBulkItems).primaryKeys.map(p => p.getName()), ["soldgraph_bulk_items_pkey"]);
});

test("upgrade of a production-shaped database keeps history, allowances and limits (isolated schema)",
  { skip: process.env.NODE_ENV !== "development" }, async () => {
  const schema = `sg_upgrade_${process.pid}_${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  // Separate pools stand in for separate Autoscale instances.
  const pools = Array.from({ length: 4 }, () =>
    new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}`, max: 3 }));
  const pool = pools[0];
  let searches = 0;
  const fake = {
    usage: async () => ({ plan: "lite", limit: 2000, used: 160, remaining: 1840, window: "rolling_30_days" }),
    search: async () => { searches++; return { data: [] }; },
  } as unknown as SoldgraphClient;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await pool.query(LEGACY_DDL);
    await pool.query(`
      INSERT INTO users VALUES (1,'SIDE_KICK',false),(2,'SUPER_HERO',false),(3,'SIDE_KICK',false);
      INSERT INTO main_sets VALUES (1,'Set'); INSERT INTO card_sets VALUES (1,1,2026,'Base');
      INSERT INTO cards(id,set_id,name,card_number) SELECT id,1,'Card '||id,id::text FROM generate_series(1,200) id;
      -- 80 searches in the last 30 days and 80 older ones, like production.
      INSERT INTO soldgraph_request_budget(card_id,requested_at) SELECT 1+(g%150), now()-interval '20 days' FROM generate_series(1,80) g;
      INSERT INTO soldgraph_request_budget(card_id,requested_at) SELECT 1+(g%150), now()-interval '45 days' FROM generate_series(1,80) g;
      INSERT INTO soldgraph_price_cache(card_id,query,result,refreshed_at,expires_at)
        SELECT id,'q'||id,'{"cached":true}',now(),now()+interval '1 day' FROM generate_series(1,143) id;
      INSERT INTO market_refresh_usage VALUES (1,20),(3,7);
      INSERT INTO soldgraph_price_demand(card_id) SELECT id FROM generate_series(1,120) id;
      INSERT INTO soldgraph_quota_snapshot VALUES (1,1924,100,2000,now());`);
    const snapshot = async () => (await pool.query(`SELECT
      (SELECT count(*) FROM soldgraph_request_budget)::int AS budget,
      (SELECT count(*) FROM soldgraph_price_cache)::int AS cache,
      (SELECT string_agg(user_id||'='||consumed, ',' ORDER BY user_id) FROM market_refresh_usage) AS usage,
      (SELECT count(*) FROM soldgraph_price_demand)::int AS demand,
      (SELECT remaining FROM soldgraph_quota_snapshot) AS remaining`)).rows[0];
    const before = await snapshot();

    // Simultaneous boots on four "instances" (plus a bulk-table init) must not race.
    const results = await Promise.allSettled([
      ...pools.map(p => new SoldgraphCache(p, fake).init()),
      ...pools.map(p => new SoldgraphCache(p, fake).init()),
      new SoldgraphBulk(pools[1], new SoldgraphCache(pools[1], fake)).candidates(1),
    ]);
    assert.deepEqual(results.filter(r => r.status === "rejected"), [], "no init errors under concurrency");

    assert.deepEqual(await snapshot(), before, "no records removed or reset");
    const cols = (await pool.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema=$1 AND table_name='soldgraph_request_budget' ORDER BY ordinal_position`, [schema])).rows.map(r => r.column_name);
    assert.deepEqual(cols, ["id", "card_id", "requested_at", "charged", "outcome", "user_id"]);
    const hist = (await pool.query(`SELECT count(*) FILTER (WHERE charged)::int AS charged,
      count(*) FILTER (WHERE charged AND requested_at>now()-interval '30 days')::int AS window
      FROM soldgraph_request_budget`)).rows[0];
    assert.deepEqual(hist, { charged: 160, window: 80 }, "historical searches still count as charged");

    // Running init again (a later boot) is a no-op.
    await new SoldgraphCache(pool, fake).init();
    assert.deepEqual(await snapshot(), before);

    const cache = new SoldgraphCache(pool, fake);
    // Cache hit on an existing cached card: logged, not charged, no provider call.
    await cache.refresh(5, 2);
    assert.equal(searches, 0);
    const hit = (await pool.query("SELECT charged,outcome FROM soldgraph_request_budget WHERE outcome IS NOT NULL")).rows;
    assert.deepEqual(hit, [{ charged: false, outcome: "cache_hit" }]);

    // Side Kick at 20 lifetime refreshes stays blocked; logged as quota_blocked, uncharged.
    await cache.refresh(190, 1);
    assert.equal(searches, 0);
    assert.equal((await pool.query("SELECT consumed FROM market_refresh_usage WHERE user_id=1")).rows[0].consumed, 20);

    // Fill the window to exactly 1,500 charged with the 80 historical rows included.
    await pool.query(`INSERT INTO soldgraph_request_budget(card_id,requested_at)
      SELECT 199, now()-interval '3 days' FROM generate_series(1,1419)`);
    await cache.refresh(195, 2); // search #1,500 (primary) — fallback would be #1,501 and is blocked
    const used = searches;
    assert.ok(used >= 1, "search #1,500 allowed when historical rows are counted");
    await assert.rejects(cache.refresh(196, 2), /budget reached/);
    assert.equal(searches, used, "historical rows count toward the 1,500 allowance");
    const windowCharged = (await pool.query(`SELECT count(*)::int AS n FROM soldgraph_request_budget
      WHERE charged AND requested_at>now()-interval '30 days'`)).rows[0].n;
    assert.equal(windowCharged, 1500, "uncharged cache-hit and blocked rows never consume allowance");
  } finally {
    for (const p of pools) await p.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end();
  }
});
