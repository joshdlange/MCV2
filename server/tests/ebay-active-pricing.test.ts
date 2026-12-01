import test from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_SEARCH_FILTER, analyzeActiveListings, buildActiveQueries, type BrowseItem,
} from "../pricing/ebay-active-matching";
import { ebayCacheLabel, migrationPrice, publicPrice, outcomeForPrice } from "../pricing/soldgraph-cache";
import type { PricingCard } from "../pricing/soldgraph-matching";

const card = (o: Partial<PricingCard>): PricingCard => ({
  id: 1, name: "Venom", cardNumber: "73", year: 1990, parent: "1990 Impel Marvel Universe",
  subset: "1990 Impel Marvel Universe - 1990 Impel Marvel Universe", variation: null, siblings: [], ...o,
});
let n = 0;
const item = (title: string, price: string | number, o: Partial<BrowseItem> = {}): BrowseItem => ({
  itemId: `v1|${++n}|0`, title, price: { value: String(price), currency: "USD" },
  buyingOptions: ["FIXED_PRICE"], condition: "Ungraded", conditionId: "4000", ...o,
});
const usable = (c: PricingCard, items: BrowseItem[]) => analyzeActiveListings(c, items).decisions.map(d => d.rejection ?? d.exclusion);

const venom = card({});
const knull = card({ name: "Knull", cardNumber: "FF-23", year: 2026, parent: "2026 Topps Chrome Marvel Comics",
  subset: "Fanfare Green Speckle Refractor /99", siblings: ["Fanfare", "Fanfare Gold Refractor /50", "Fanfare Green Speckle Refractor /99"] });
const knullBase = card({ name: "Knull", cardNumber: "FF-23", year: 2026, parent: "2026 Topps Chrome Marvel Comics",
  subset: "Fanfare", siblings: ["Fanfare Green Speckle Refractor /99", "Fanfare Gold Refractor /50"] });

test("1. base card identified", () => {
  assert.deepEqual(usable(venom, [item("1990 Impel Marvel Universe Venom #73 card", 6)]), [null]);
});

test("2. numbered parallel identified", () => {
  assert.deepEqual(usable(knull, [item("2026 Topps Chrome Marvel Knull FF-23 Fanfare Green Speckle Refractor /99", 25)]), [null]);
});

test("3. wrong serial denominator rejected", () => {
  assert.deepEqual(usable(knull, [item("2026 Topps Chrome Marvel Knull FF-23 Fanfare Green Speckle /150", 20)]), ["wrong_serial_parallel"]);
});

test("4. card-number suffixes/prefixes stay identity", () => {
  const c46 = card({ name: "Storm", cardNumber: "46" });
  assert.equal(usable(c46, [item("1990 Impel Marvel Universe Storm #46-V", 4)])[0], "card_number_mismatch");
  const c5 = card({ name: "Storm", cardNumber: "5" });
  assert.equal(usable(c5, [item("1990 Impel Marvel Universe Storm PB5", 4)])[0], "card_number_mismatch");
  const c11 = card({ name: "Storm", cardNumber: "11" });
  assert.equal(usable(c11, [item("1990 Impel Marvel Universe Storm AU-11", 4)])[0], "card_number_mismatch");
});

test("5. legitimate number formatting accepted", () => {
  assert.deepEqual(usable(knullBase, [item("2026 Topps Chrome Marvel Knull FF23 Fanfare", 5)]), [null]);
  assert.deepEqual(usable(venom, [item("1990 Impel Marvel Universe Venom #073", 5)]), [null]);
});

test("6. verified product-family alias accepted (2020 Masterpieces)", () => {
  const fury = card({ name: "Nick Fury", cardNumber: "52", year: 2020, parent: "2020 SkyBox Marvel Masterpieces",
    subset: "2020 SkyBox Marvel Masterpieces - What If" });
  assert.deepEqual(usable(fury, [item("2020 Upper Deck Marvel Masterpieces What If Nick Fury #52 /999", 30)]), [null]);
});

test("7. wrong parallel rejected for base and parallel targets", () => {
  assert.equal(usable(knullBase, [item("2026 Topps Chrome Marvel Knull FF-23 Fanfare Gold Refractor /50", 90)])[0] !== null, true);
  assert.equal(usable(knull, [item("2026 Topps Chrome Marvel Knull FF-23 Fanfare Gold Refractor", 90)])[0] !== null, true);
});

test("8. lots, sets, breaks and sealed product excluded", () => {
  const r = usable(venom, [
    item("1990 Impel Marvel Universe Venom #73 lot of 3", 9),
    item("1990 Impel Marvel Universe Venom #73 x3", 9),
    item("1990 Impel Marvel Universe #73 Venom & #74 card", 9),
    item("1990 Impel Marvel Universe Venom #73 sealed pack", 9),
    item("1990 Impel Marvel Universe Venom #73 box break spot", 9),
    item("1990 Impel Marvel Universe Venom #73 reprint", 9),
  ]);
  assert.ok(r.every(x => x !== null), JSON.stringify(r));
});

test("9. graded cards excluded via title and structured condition", () => {
  assert.equal(usable(venom, [item("1990 Impel Marvel Universe Venom #73 PSA 9", 60)])[0], "graded");
  assert.equal(usable(venom, [item("1990 Impel Marvel Universe Venom #73", 60, { conditionId: "2750", condition: "Graded" })])[0], "graded");
});

test("10. specialty targets retained (autograph, printing plate)", () => {
  const auto = card({ name: "Bishop", cardNumber: "3", year: 2024, parent: "2024 Upper Deck Marvel Masterpieces",
    subset: "Timeless Red Autographs" });
  assert.deepEqual(usable(auto, [item("2024 Upper Deck Marvel Masterpieces Bishop #3 Timeless Red Auto", 80)]), [null]);
  assert.equal(usable(venom, [item("1990 Impel Marvel Universe Venom #73 signed auto", 80)])[0], "autograph_variant");
  const plate = card({ name: "Spider-Man", cardNumber: "MM50", year: 2017, parent: "2017 Fleer Ultra Marvel Spider-Man",
    subset: "Marvel Metal Printing Plate Black" });
  assert.deepEqual(usable(plate, [item("2017 Fleer Ultra Marvel Spider-Man Marvel Metal Spider-Man MM50 Printing Plate Black 1/1", 400)]), [null]);
});

test("11-12. no arbitrary high/low price ceilings", () => {
  const a = analyzeActiveListings(venom, [
    item("1990 Impel Marvel Universe Venom #73", 0.5), item("1990 Impel Marvel Universe Venom #73", 0.99),
    item("1990 Impel Marvel Universe Venom #73", 0.75)]);
  assert.equal(a.median, 0.75);
  const b = analyzeActiveListings(knull, [item("2026 Topps Chrome Marvel Knull FF-23 Fanfare Green Speckle /99", 1200)]);
  assert.equal(b.median, 1200);
  assert.ok(!/price:\[1\|500\]/.test(ACTIVE_SEARCH_FILTER) && ACTIVE_SEARCH_FILTER.includes("priceCurrency:USD"));
});

test("13. USD enforced", () => {
  assert.equal(usable(venom, [item("1990 Impel Marvel Universe Venom #73", 5, { price: { value: "5", currency: "GBP" } })])[0], "non_usd");
  assert.equal(usable(venom, [item("1990 Impel Marvel Universe Venom #73", "abc")])[0], "invalid_price");
  assert.equal(usable(venom, [item("1990 Impel Marvel Universe Venom #73", 0)])[0], "invalid_price");
});

test("14. median, no discount", () => {
  const a = analyzeActiveListings(venom, [1, 2, 3, 100].map(p => item("1990 Impel Marvel Universe Venom #73", p)));
  assert.equal(a.median, 2.5);
});

test("15. auctions separate; shipping recorded separately", () => {
  const a = analyzeActiveListings(venom, [
    item("1990 Impel Marvel Universe Venom #73", 4, { shippingOptions: [{ shippingCost: { value: "1.25", currency: "USD" } }] }),
    item("1990 Impel Marvel Universe Venom #73", 0.99, { buyingOptions: ["AUCTION"], currentBidPrice: { value: "0.99", currency: "USD" } }),
  ]);
  assert.equal(a.median, 4);
  assert.equal(a.auctionCount, 1);
  assert.equal(a.medianAuctionBid, 0.99);
  assert.equal(a.medianShipping, 1.25);
});

test("16. exact duplicates removed", () => {
  const x = item("1990 Impel Marvel Universe Venom #73", 5);
  const a = analyzeActiveListings(venom, [x, { ...x }]);
  assert.equal(a.usableCount, 1);
  assert.equal(a.rejectionReasons.duplicate_listing, 1);
});

test("17. one or two listings = limited; wide spread = limited", () => {
  assert.equal(analyzeActiveListings(venom, [item("1990 Impel Marvel Universe Venom #73", 5)]).confidence, "limited");
  assert.equal(analyzeActiveListings(venom, [3, 4, 5].map(p => item("1990 Impel Marvel Universe Venom #73", p))).confidence, "estimate");
  const wide = analyzeActiveListings(venom, [1, 1, 50, 60].map(p => item("1990 Impel Marvel Universe Venom #73", p)));
  assert.equal(wide.confidence, "limited");
  assert.equal(wide.limitedReason, "wide_spread");
  assert.equal(analyzeActiveListings(venom, []).confidence, "none");
});

test("queries are bounded to two and keep the serial denominator", () => {
  const q = buildActiveQueries(knull);
  assert.ok(q.length <= 2 && q.length >= 1);
  assert.ok(q.every(s => s.includes("FF-23")));
  assert.ok(q.at(-1)!.includes("/99"));
});

test("23. legacy cache rows never labelled as the new method", () => {
  assert.equal(ebayCacheLabel({ method: null }).source, "LEGACY_ACTIVE_ESTIMATE");
  assert.equal(ebayCacheLabel({ method: "ebay_active_median_v2", confidence: "limited" }).source, "EBAY_ASKING_LIMITED");
  assert.equal(ebayCacheLabel({ method: "ebay_active_median_v2", confidence: "estimate" }).source, "EBAY_ASKING_ESTIMATE");
  const sold = publicPrice(null, null, null);
  const p = migrationPrice(sold, { avg_price: "4.5", sales_count: 2, last_fetched: new Date(), method: "ebay_active_median_v2", confidence: "limited" });
  assert.equal(p.source, "EBAY_ASKING_LIMITED");
  assert.equal(p.confidence, "limited");
  assert.equal(outcomeForPrice(p), "ebay_fallback");
  const legacy = migrationPrice(sold, { avg_price: "4.5", sales_count: 5, last_fetched: new Date() });
  assert.equal(legacy.source, "LEGACY_ACTIVE_ESTIMATE");
});

test("6b. manufacturer omission tolerated; a different manufacturer is not", () => {
  const w = card({ name: "Wolverine", cardNumber: "82", year: 2024, parent: "2024 Upper Deck Marvel Masterpieces Nahuel Grego",
    subset: "2024 Upper Deck Marvel Masterpieces Nahuel Grego - Preliminary Art" });
  assert.deepEqual(usable(w, [item("2024 Marvel Masterpieces Nahuel Grego Preliminary Art WOLVERINE! #82", 300)]), [null]);
  assert.equal(usable(w, [item("2024 Topps Marvel Masterpieces Nahuel Grego Preliminary Art Wolverine #82", 300)])[0], "insufficient_set_evidence");
});

test("character spacing variants accepted (Iceman vs Ice Man)", () => {
  const ice = card({ name: "Ice Man", cardNumber: "10", year: 1994, parent: "1994 Ultra X-Men", subset: "1994 Ultra X Men" });
  assert.deepEqual(usable(ice, [item("1994 Fleer Ultra X-Men Marvel Comics #10 ICEMAN", 1.95)]), [null]);
});

test("words in the target's own name are not packaging (Metal Blaster)", () => {
  const t = card({ name: "Thanos", cardNumber: "36", year: 2015, parent: "2015 Fleer Retro Marvel",
    subset: "2015 Fleer Retro Marvel - 1995 Flair Marvel Metal Blaster" });
  assert.notEqual(usable(t, [item("2015 Marvel Fleer Retro 1995 Fleer Metal Blaster Thanos #36 Near Mint", 19.99)])[0], "sealed_or_packaging");
  assert.equal(usable(t, [item("2015 Fleer Retro Marvel Metal Blaster Thanos #36 sealed box", 19.99)])[0], "sealed_or_packaging");
});
