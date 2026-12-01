// Replays the frozen eBay pricing cohort with the improved query/matching/median
// logic. Read-only for pricing caches: it never writes card_price_cache.
// Usage: NODE_ENV=development npx tsx scripts/ebay-pricing-cohort.mts [callBudget|offline]
// "offline" re-analyzes the saved raw responses with zero eBay calls.
import { randomUUID } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { ebayPricingService } from "../server/ebay-pricing";
import { ebayRequestContext } from "../server/pricing/ebay-budget";
import { pool } from "../server/db";

const DIR = "generated-artifacts/ebay-pricing";
const offline = process.argv[2] === "offline";
const budget = offline ? 0 : Number(process.argv[2] ?? 120);
const cohort = JSON.parse(await readFile(`${DIR}/cohort-frozen.json`, "utf8"));
await mkdir(`${DIR}/raw`, { recursive: true });

const itemIdOf = (url: string) => url.match(/\/itm\/(?:[^/?]+\/)?(\d{9,})/)?.[1] ?? null;
const results: any[] = [];
const runId = randomUUID();
const start = ebayPricingService.getTotalRequestCount();

await ebayRequestContext.run({ runId, limit: budget, stop: { exhausted: false } }, async () => {
  for (const c of cohort) {
    const card = { id: c.id, name: c.name, cardNumber: c.cardNumber, year: c.year, parent: c.parent,
      subset: c.subset, variation: c.variation, siblings: c.siblings ?? [] };
    const raw: any[] = [];
    const savedRaw = offline ? JSON.parse(await readFile(`${DIR}/raw/${c.id}.json`, "utf8")) : [];
    const before = ebayPricingService.getTotalRequestCount();
    let error: string | null = null, out: any = null;
    try {
      out = await ebayRequestContext.run({ ...ebayRequestContext.getStore(), cardId: c.id }, () =>
        ebayPricingService.priceFromActiveListings(card, async (q) => {
          if (offline) {
            const saved = savedRaw.find((r: any) => r.query === q);
            if (!saved) throw new Error(`no saved response for query: ${q}`);
            raw.push(saved);
            return { items: saved.items, total: saved.total };
          }
          const page = await ebayPricingService.searchActiveListings(q);
          raw.push({ query: q, total: page.total, items: page.items });
          return page;
        }));
    } catch (e: any) { error = String(e?.message ?? e); }
    const calls = offline ? raw.length : ebayPricingService.getTotalRequestCount() - before;
    if (!offline) await writeFile(`${DIR}/raw/${c.id}.json`, JSON.stringify(raw));
    const a = out?.analysis;
    const oldIds = (c.cachedUrls ?? []).map(itemIdOf).filter(Boolean);
    const oldNowRejected = a ? a.decisions.filter((d: any) => oldIds.includes(String(d.itemId).split("|")[1] ?? d.itemId) && d.rejection)
      .map((d: any) => ({ title: d.title, reason: d.rejection, price: d.price })) : [];
    results.push({
      id: c.id, category: c.category, card: `${c.year} ${c.parent} | ${c.subset} | ${c.name} #${c.cardNumber}`,
      owners: c.owners, originalEstimate: c.cachedPrice, originalCount: c.cachedCount, originalFetched: c.cachedAt,
      soldMedian: c.soldMedian, soldCount: c.soldCount, queries: out?.queries ?? [], calls, error,
      upstream: a?.upstreamCount ?? 0, accepted: a?.acceptedCount ?? 0, rejected: a?.rejectedCount ?? 0,
      usable: a?.usableCount ?? 0, auctions: a?.auctionCount ?? 0, rejectionReasons: a?.rejectionReasons ?? {},
      newEstimate: a?.median ?? null, low: a?.low ?? null, high: a?.high ?? null, spread: a?.spreadRatio ?? null,
      confidence: a?.confidence ?? "error", limitedReason: a?.limitedReason ?? null,
      medianShipping: a?.medianShipping ?? null, medianAuctionBid: a?.medianAuctionBid ?? null,
      possibleRepeats: a ? a.decisions.filter((d: any) => d.possibleRepeat && d.usable).length : 0,
      oldListingsNowRejected: oldNowRejected,
      usableListings: a ? a.decisions.filter((d: any) => d.usable).map((d: any) => ({ title: d.title, price: d.price, shipping: d.shipping })) : [],
      rejectedSample: a ? a.decisions.filter((d: any) => d.rejection || d.exclusion).slice(0, 12)
        .map((d: any) => ({ title: d.title, price: d.price, reason: d.rejection ?? d.exclusion })) : [],
    });
    console.log(`${c.id} calls=${calls} up=${a?.upstreamCount ?? 0} usable=${a?.usableCount ?? 0} old=${c.cachedPrice} new=${a?.median ?? "-"} ${a?.confidence ?? error}`);
    if (ebayRequestContext.getStore()?.stop?.exhausted) { console.log("budget exhausted"); break; }
  }
});
const total = ebayPricingService.getTotalRequestCount() - start;
const outFile = offline ? `${DIR}/cohort-results-offline.json` : `${DIR}/cohort-results.json`;
await writeFile(outFile, JSON.stringify({ runAt: new Date().toISOString(), offline, budget, totalCalls: offline ? results.reduce((n, r) => n + r.calls, 0) : total, results }, null, 1));
console.log(`TOTAL CALLS ${total} / budget ${budget}`);
await pool.end();
process.exit(0);
