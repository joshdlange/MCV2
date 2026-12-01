import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calculateDailyKPIs, calculateMarketSentiment, filterTrendDataByRange, mapRawMarketDataToMarketTrendsData,
} from "./marketSentiment";

const now = new Date("2026-12-01T12:00:00Z");

test("trend range uses calendar dates; stale snapshots are excluded", () => {
  const data = [
    { date: "2026-04-20", averagePrice: 59 },
    { date: "2026-11-20", averagePrice: 10 },
    { date: "2026-11-30", averagePrice: 12 },
  ];
  assert.deepEqual(filterTrendDataByRange(data, "30d", now).map(d => d.date), ["2026-11-20", "2026-11-30"]);
  assert.equal(filterTrendDataByRange(data.slice(0, 1), "90d", now).length, 0);
});

test("no percentage change without enough real history", () => {
  assert.equal(calculateDailyKPIs([]).priceChangePct, null);
  assert.equal(calculateDailyKPIs([{ date: "2026-11-30", averagePrice: 12 }]).priceChangePct, null);
  assert.equal(calculateMarketSentiment([]).label, "Not Enough Data");
  const two = [{ date: "2026-11-29", averagePrice: 10 }, { date: "2026-11-30", averagePrice: 11 }];
  assert.equal(calculateDailyKPIs(two).priceChangePct, 10);
  assert.equal(calculateDailyKPIs(two).priceChangePct, 10, "deterministic");
});

test("missing fields degrade to empty, not fabricated values", () => {
  const mapped = mapRawMarketDataToMarketTrendsData({} as any);
  assert.deepEqual(mapped.trendData, []);
  assert.deepEqual(mapped.activeListings, []);
  assert.equal(mapped.listingsSampled, 0);
});

test("Market Trends code contains no randomness or sold/sales labels for listings", () => {
  const page = readFileSync(new URL("../pages/market-trends.tsx", import.meta.url), "utf8");
  const service = readFileSync(new URL("../../../server/market-trends-service.ts", import.meta.url), "utf8");
  for (const src of [page, service]) assert.ok(!/Math\.random/.test(src));
  assert.ok(!/Recent Notable Sales|Sold \{|Highest Sale|Lowest Sale|Total Volume|completed listings/.test(page));
  assert.ok(!/soldDate|recentSales|topGainers/.test(service));
});
