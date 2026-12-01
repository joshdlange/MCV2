import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  medianChange, comparablePoints, filterTrendDataByRange, mapRawMarketDataToMarketTrendsData, hasEnoughData,
  INSUFFICIENT_HISTORY_MESSAGE, type DailyTrendPoint,
} from "./marketSentiment";

const now = new Date("2026-12-01T12:00:00Z");
const M = "browse:v1";
const pt = (date: string, medianPrice: number, methodology: string | null = M): DailyTrendPoint =>
  ({ date, medianPrice, listingsSampled: 200, methodology });

test("trend range uses calendar dates; stale snapshots are excluded", () => {
  const data = [pt("2026-04-20", 59), pt("2026-11-20", 10), pt("2026-11-30", 12)];
  assert.deepEqual(filterTrendDataByRange(data, "30d", now).map(d => d.date), ["2026-11-20", "2026-11-30"]);
  assert.equal(filterTrendDataByRange(data.slice(0, 1), "90d", now).length, 0);
});

test("no percentage change without at least 3 comparable snapshots in each half", () => {
  assert.equal(medianChange([]).pct, null);
  assert.equal(medianChange([pt("2026-11-30", 12)]).pct, null);
  const five = [10, 10, 10, 12, 12].map((p, i) => pt(`2026-11-2${i}`, p));
  assert.equal(medianChange(five).pct, null, "5 points = halves of 2");
  const six = [10, 10, 10, 11, 11, 11].map((p, i) => pt(`2026-11-2${i}`, p));
  const c = medianChange(six);
  assert.equal(c.pct, 10);
  assert.deepEqual(c.earlierRange, { from: "2026-11-20", to: "2026-11-22" });
  assert.deepEqual(c.laterRange, { from: "2026-11-23", to: "2026-11-25" });
  assert.equal(medianChange(six).pct, 10, "deterministic");
});

test("snapshots from a different methodology or without a median are never compared", () => {
  const mixed = [pt("2026-11-01", 100, "old"), pt("2026-11-02", 100, null), ...[1, 2, 3].map(i => pt(`2026-11-1${i}`, 10))];
  assert.equal(comparablePoints(mixed).length, 3);
  assert.equal(medianChange(mixed).pct, null);
  assert.equal(hasEnoughData(mixed), false);
  const legacy = mapRawMarketDataToMarketTrendsData({
    history: [{ date: "2026-04-07", medianAskingPrice: null, listingsSampled: 200, methodology: null }],
  } as any);
  assert.deepEqual(legacy.trendData, [], "mean-only legacy rows are not charted");
});

test("chart needs 7 comparable daily snapshots", () => {
  const six = [1, 2, 3, 4, 5, 6].map(i => pt(`2026-11-0${i}`, 10));
  assert.equal(hasEnoughData(six), false);
  assert.equal(hasEnoughData([...six, pt("2026-11-07", 10)]), true);
});

test("missing fields degrade to empty, not fabricated values", () => {
  const mapped = mapRawMarketDataToMarketTrendsData({} as any);
  assert.deepEqual(mapped.trendData, []);
  assert.deepEqual(mapped.activeListings, []);
  assert.equal(mapped.listingsSampled, 0);
  assert.equal(mapped.currentMedianAskingPrice, 0);
});

test("Market Trends code: no randomness, no sales labels, no sentiment, exact insufficient-data copy", () => {
  const page = readFileSync(new URL("../pages/market-trends.tsx", import.meta.url), "utf8");
  const lib = readFileSync(new URL("./marketSentiment.ts", import.meta.url), "utf8");
  const service = readFileSync(new URL("../../../server/market-trends-service.ts", import.meta.url), "utf8");
  for (const src of [page, service, lib]) assert.ok(!/Math\.random/.test(src));
  assert.ok(!/Recent Notable Sales|Sold \{|Highest Sale|Lowest Sale|Total Volume|completed listings/.test(page));
  assert.ok(!/soldDate|recentSales|topGainers|soldgraph|SoldGraph/.test(service));
  assert.ok(!/Seller's Market|Buyer's Market|Stable Market|Top Gainers|Top Losers/.test(page + lib));
  assert.equal(INSUFFICIENT_HISTORY_MESSAGE,
    "Market history is being collected. Check back as more daily pricing data becomes available.");
  assert.ok(/<EpnDisclosure/.test(page));
});
