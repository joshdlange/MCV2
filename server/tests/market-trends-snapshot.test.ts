import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";

/**
 * Market Trends restoration QA. Runs against a throw-away schema in the
 * DEVELOPMENT database (dropped afterwards). eBay responses are mocked:
 * no live eBay calls, no CompsAPI/SoldGraph.
 */
const DEV = process.env.NODE_ENV === "development";
const SCHEMA = `mts_${process.pid}_${Date.now()}`;

let pool: pg.Pool;
let admin: pg.Pool;
let snap: typeof import("../market-trends-snapshot");
let browse: typeof import("../ebay-browse-api");
let aff: typeof import("../ebay-affiliate");
let svc: typeof import("../market-trends-service");

const ENV = {
  VITE_EBAY_CAMPID: "5339142318", VITE_EBAY_MKRID: "711-53200-19255-0", VITE_EBAY_SITEID: "0",
  VITE_EBAY_MKCID: "1", VITE_EBAY_TOOLID: "10001", VITE_EBAY_MKEVT: "1", VITE_EBAY_CUSTOMID_PREFIX: "MCV",
} as NodeJS.ProcessEnv;

function sample(n: number, base = 10) {
  const items = Array.from({ length: n }, (_, i) => ({
    title: `Fixture Marvel card ${i}`, price: base + i, currency: "USD",
    itemWebUrl: `https://www.ebay.com/itm/${1000 + i}?campid=5339142318`, category: "Non-Sport Trading Card Singles",
  }));
  const s = browse.summarizeListingPrices(items.map(i => i.price));
  return { averagePrice: s.averagePrice, totalSold: s.count, highestSale: s.highestSale, lowestSale: s.lowestSale,
    medianPrice: s.medianPrice, p25Price: s.p25Price, p75Price: s.p75Price, items };
}
const at = (iso: string) => new Date(iso);

before(async () => {
  if (!DEV) return;
  admin = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await admin.query(`CREATE SCHEMA ${SCHEMA}`);
  await admin.query(`CREATE TABLE ${SCHEMA}.market_trends (id serial PRIMARY KEY, date text NOT NULL UNIQUE,
    average_price numeric(10,2) NOT NULL, total_sold integer NOT NULL, highest_sale numeric(10,2) NOT NULL,
    lowest_sale numeric(10,2) NOT NULL, percent_change numeric(5,2), created_at timestamp NOT NULL DEFAULT now())`);
  await admin.query(`CREATE TABLE ${SCHEMA}.market_trend_items (id serial PRIMARY KEY, trend_id integer NOT NULL,
    title text NOT NULL, price numeric(10,2) NOT NULL, currency text NOT NULL, image_url text, item_web_url text NOT NULL,
    category text, day_over_day_change numeric(5,2), created_at timestamp NOT NULL DEFAULT now())`);
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4, options: `-c search_path=${SCHEMA}` });
  snap = await import("../market-trends-snapshot");
  browse = await import("../ebay-browse-api");
  aff = await import("../ebay-affiliate");
  svc = await import("../market-trends-service");
});

after(async () => {
  if (!DEV) return;
  await pool?.end();
  await admin.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
  await admin.end();
});

test("1-3. Central date and 6 AM gate handle DST", { skip: !DEV }, () => {
  // 11:30 UTC = 6:30 AM CDT in summer, 5:30 AM CST in winter.
  assert.equal(snap.centralDate(at("2026-07-01T11:30:00Z")), "2026-07-01");
  assert.equal(snap.centralHour(at("2026-07-01T11:30:00Z")), 6);
  assert.equal(snap.centralHour(at("2026-12-01T11:30:00Z")), 5);
  // 04:00 UTC is still the previous Central day.
  assert.equal(snap.centralDate(at("2026-12-02T04:00:00Z")), "2026-12-01");
});

test("4. schema upgrade is additive and idempotent", { skip: !DEV }, async () => {
  await pool.query(`INSERT INTO market_trends(date, average_price, total_sold, highest_sale, lowest_sale) VALUES('2026-04-07', 183.21, 200, 8888, 1)`);
  await snap.ensureMarketTrendsSchema(pool);
  await snap.ensureMarketTrendsSchema(pool);
  const { rows } = await pool.query(`SELECT median_price, methodology FROM market_trends WHERE date='2026-04-07'`);
  assert.equal(rows[0].median_price, null, "existing rows untouched");
});

test("5. before 6 AM CT the scheduled/catch-up run does nothing", { skip: !DEV }, async () => {
  let calls = 0;
  const r = await snap.runMarketTrendsSnapshot({ trigger: "catch_up", pool, now: at("2026-12-01T11:30:00Z"),
    fetchSample: async () => { calls++; return sample(200); } });
  assert.equal(r.status, "skipped");
  assert.equal(calls, 0);
});

test("6-8. records one snapshot with median/quartiles, one API call, top 20 items", { skip: !DEV }, async () => {
  let calls = 0;
  const r = await snap.runMarketTrendsSnapshot({ trigger: "scheduled", pool, now: at("2026-11-20T12:05:00Z"),
    fetchSample: async () => { calls++; return sample(200); } });
  assert.equal(r.status, "recorded");
  assert.equal(calls, 1);
  const { rows: [row] } = await pool.query(`SELECT * FROM market_trends WHERE date='2026-11-20'`);
  assert.equal(Number(row.median_price), 109.5);
  assert.equal(Number(row.total_sold), 200);
  assert.equal(row.methodology, browse.MARKET_SAMPLE_METHODOLOGY);
  assert.equal(row.percent_change, null, "no day-over-day change is stored");
  const items = await pool.query(`SELECT count(*)::int n FROM market_trend_items WHERE trend_id=$1`, [row.id]);
  assert.equal(items.rows[0].n, 20);
  const run = (await pool.query(`SELECT * FROM market_trend_snapshot_runs WHERE snapshot_date='2026-11-20'`)).rows[0];
  assert.equal(run.status, "recorded");
  assert.equal(run.api_calls, 1);
  assert.equal(run.observations, 200);
});

test("9. second run the same day makes no API call and no duplicate", { skip: !DEV }, async () => {
  let calls = 0;
  const r = await snap.runMarketTrendsSnapshot({ trigger: "manual", pool, now: at("2026-11-20T20:00:00Z"),
    fetchSample: async () => { calls++; return sample(200); } });
  assert.equal(r.status, "skipped");
  assert.equal(calls, 0);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM market_trends WHERE date='2026-11-20'`)).rows[0].n, 1);
});

test("10. concurrent runs (two instances) produce exactly one row and one call", { skip: !DEV }, async () => {
  let calls = 0;
  const fetchSample = async () => { calls++; await new Promise(r => setTimeout(r, 300)); return sample(200); };
  const now = at("2026-11-21T12:05:00Z");
  const [a, b] = await Promise.all([
    snap.runMarketTrendsSnapshot({ trigger: "scheduled", pool, now, fetchSample }),
    snap.runMarketTrendsSnapshot({ trigger: "catch_up", pool, now, fetchSample }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), ["recorded", "skipped"]);
  assert.equal(calls, 1);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM market_trends WHERE date='2026-11-21'`)).rows[0].n, 1);
});

test("11. quota reserve refusal is recorded as a skip, nothing estimated", { skip: !DEV }, async () => {
  const r = await snap.runMarketTrendsSnapshot({ trigger: "scheduled", pool, now: at("2026-11-22T12:05:00Z"),
    fetchSample: async () => { throw new Error("Browse request budget exhausted"); } });
  assert.equal(r.status, "skipped");
  assert.equal((r as any).reason, "ebay_quota_reserve");
  assert.equal((await pool.query(`SELECT count(*)::int n FROM market_trends WHERE date='2026-11-22'`)).rows[0].n, 0);
  const run = (await pool.query(`SELECT * FROM market_trend_snapshot_runs WHERE snapshot_date='2026-11-22'`)).rows[0];
  assert.equal(run.api_calls, 0);
});

test("12. eBay errors are recorded as failures; a later catch-up recovers", { skip: !DEV }, async () => {
  const now = at("2026-11-23T12:05:00Z");
  const fail = await snap.runMarketTrendsSnapshot({ trigger: "scheduled", pool, now,
    fetchSample: async () => { throw new Error("eBay Browse API request failed: 503"); } });
  assert.equal(fail.status, "failed");
  const ok = await snap.runMarketTrendsSnapshot({ trigger: "catch_up", pool, now: at("2026-11-23T15:00:00Z"),
    fetchSample: async () => sample(200) });
  assert.equal(ok.status, "recorded");
});

test("13. small samples are not stored", { skip: !DEV }, async () => {
  const r = await snap.runMarketTrendsSnapshot({ trigger: "scheduled", pool, now: at("2026-11-24T12:05:00Z"),
    fetchSample: async () => sample(40) });
  assert.equal(r.status, "skipped");
  assert.match((r as any).reason, /insufficient_sample/);
});

test("14. a fresh live sample is reused (0 API calls)", { skip: !DEV }, async () => {
  let calls = 0;
  const r = await snap.runMarketTrendsSnapshot({ trigger: "catch_up", pool, now: at("2026-11-25T12:05:00Z"),
    fetchSample: async () => { calls++; return sample(200); },
    recentSample: () => ({ data: sample(200, 20), fetchedAt: Date.now() - 60_000 }) });
  assert.equal(r.status, "recorded");
  assert.equal(r.apiCalls, 0);
  assert.equal(calls, 0);
});

test("15. database failure never throws and is reported", { skip: !DEV }, async () => {
  const broken = new pg.Pool({ connectionString: "postgres://nobody:x@127.0.0.1:1/none", connectionTimeoutMillis: 500, max: 1 });
  const r = await snap.runMarketTrendsSnapshot({ trigger: "scheduled", pool: broken, now: at("2026-11-26T12:05:00Z"),
    fetchSample: async () => sample(200) });
  assert.equal(r.status, "failed");
  await broken.end();
});

test("16-17. history excludes bulk-inserted and back-dated rows without changing them", { skip: !DEV }, async () => {
  await pool.query(`INSERT INTO market_trends(date, average_price, total_sold, highest_sale, lowest_sale, created_at)
    VALUES ('2026-10-01', 50, 100, 90, 10, '2026-10-20 18:04:00'), ('2026-10-02', 51, 100, 90, 10, '2026-10-20 18:04:00'),
           ('2026-10-05', 52, 100, 90, 10, '2026-10-09 10:00:00')`);
  const before = (await pool.query(`SELECT count(*)::int n FROM market_trends`)).rows[0].n;
  const h = await snap.loadSnapshotHistory(pool, 3650, at("2026-11-30T12:00:00Z"));
  assert.equal(h.excluded.bulk_inserted, 2);
  assert.equal(h.excluded.recorded_after_date, 2, "the back-dated fixture and the row added in test 4");
  assert.ok(!h.observations.some(o => o.date.startsWith("2026-10")));
  assert.equal((await pool.query(`SELECT count(*)::int n FROM market_trends`)).rows[0].n, before, "nothing deleted");
  const recorded = h.observations.filter(o => o.medianAskingPrice != null).map(o => o.date);
  assert.deepEqual(recorded, ["2026-11-20", "2026-11-21", "2026-11-23", "2026-11-25"], "only real days, no gaps filled");
});

test("18. admin status reports attempts, success, calls and exclusions", { skip: !DEV }, async () => {
  const s = await snap.marketTrendsSnapshotStatus(pool);
  assert.ok(s.lastAttempt);
  assert.equal(s.lastSuccess.status, "recorded");
  assert.ok(s.apiCallsLast30Days >= 3);
  assert.ok(s.excludedObservations.bulk_inserted >= 2);
  assert.ok(s.historyRange);
});

test("19. affiliate header uses the real campaign ID; missing config sends none", { skip: !DEV }, () => {
  assert.equal(aff.affiliateContextHeader("market-trends", ENV),
    "affiliateCampaignId=5339142318,affiliateReferenceId=MCV-market-trends");
  assert.equal(aff.affiliateContextHeader("market-trends", {} as any), null);
  assert.equal(aff.affiliateContextHeader("x", { ...ENV, VITE_EBAY_CAMPID: "<ePNCampaignId>" }), null);
  const src = readFileSync(new URL("../ebay-browse-api.ts", import.meta.url), "utf8");
  assert.ok(!src.includes("<ePNCampaignId>"), "placeholder header removed");
});

test("20. itemAffiliateWebUrl is preferred; fallback adds EPN params once", { skip: !DEV }, () => {
  const official = "https://www.ebay.com/itm/123?mkevt=1&mkcid=1&mkrid=711-53200-19255-0&campid=5339142318&customid=MCV-market-trends&toolid=10001";
  assert.equal(aff.affiliateListingUrl({ itemAffiliateWebUrl: official, itemWebUrl: "https://www.ebay.com/itm/123" }, "market-trends", ENV), official);
  const u = new URL(aff.affiliateListingUrl({ itemWebUrl: "https://www.ebay.com/itm/123?hash=abc" }, "market-trends", ENV)!);
  assert.equal(u.searchParams.getAll("campid").length, 1);
  assert.equal(u.searchParams.get("campid"), "5339142318");
  assert.equal(u.searchParams.get("hash"), "abc");
  assert.equal(u.pathname, "/itm/123");
  const twice = aff.affiliateListingUrl({ itemWebUrl: u.toString() }, "market-trends", ENV)!;
  assert.equal(twice, u.toString(), "no duplicated params");
});

test("21. unsafe or non-eBay URLs are rejected; missing config leaves plain links", { skip: !DEV }, () => {
  assert.equal(aff.affiliateListingUrl({ itemWebUrl: "https://evil.example/itm/1" }, "m", ENV), null);
  assert.equal(aff.affiliateListingUrl({ itemWebUrl: "http://www.ebay.com/itm/1" }, "m", ENV), null);
  assert.equal(aff.affiliateListingUrl({ itemWebUrl: "https://www.ebay.com.evil.io/itm/1" }, "m", ENV), null);
  assert.equal(aff.affiliateListingUrl({ itemWebUrl: "https://www.ebay.com/itm/1" }, "m", {} as any), "https://www.ebay.com/itm/1");
});

test("22. listings-vs-median compares asking prices to the sample median only", { skip: !DEV }, () => {
  const s = sample(11); // prices 10..20, median 15
  const above = svc.compareToMedian(s.items, "above");
  const below = svc.compareToMedian(s.items, "below");
  assert.equal(above[0].askingPrice, 20);
  assert.equal(above[0].medianAskingPrice, 15);
  assert.equal(above[0].pctVsMedian, 33.3);
  assert.equal(below[0].askingPrice, 10);
  assert.deepEqual(svc.compareToMedian(sample(5).items, "above"), [], "too few listings");
});

test("23. quantiles are deterministic and outlier-resistant", { skip: !DEV }, () => {
  const s = browse.summarizeListingPrices([1, 2, 3, 4, 8888]);
  assert.equal(s.medianPrice, 3);
  assert.equal(s.p25Price, 2);
  assert.equal(s.p75Price, 4);
  assert.equal(browse.summarizeListingPrices([]).count, 0);
});

test("24. one scheduler: legacy background scheduler no longer runs market trends", { skip: !DEV }, () => {
  const legacy = readFileSync(new URL("../background-scheduler.ts", import.meta.url), "utf8");
  assert.ok(!/marketTrends|runDailyUpdate/.test(legacy));
  const index = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  assert.ok(/startMarketTrendsSnapshotCron/.test(index));
  const src = readFileSync(new URL("../market-trends-snapshot.ts", import.meta.url), "utf8");
  assert.ok(/America\/Chicago/.test(src) && /runExclusiveJob/.test(src) && /reserveBrowseRequest/.test(src));
});
