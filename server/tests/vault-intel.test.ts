import { test } from "node:test";
import assert from "node:assert/strict";
import { selectInsights, chicagoDay, MAX_INSIGHTS, type IntelFact } from "../services/vaultIntel";
import { parseDashboardEvent } from "../dashboardAnalytics";
import { describeInsight, priceNote, countWord, setLabel } from "../../client/src/lib/vaultIntel";

const card = (id: number, setId = 1) => ({ id, name: `Card ${id}`, number: String(id), image: `https://x/${id}.jpg`, setId, setName: "Base", mainSetName: "1992 Marvel Masterpieces" });
const set = (id: number) => ({ id, name: "Gold", slug: `s-${id}`, mainSetName: "2026 Topps Marvel Neon", mainSetSlug: "2026-topps-marvel-neon" });

test("selection: one per category, max five, no repeated card or set, stable for a day", () => {
  const candidates: Record<string, IntelFact[]> = {
    set_completion: [{ type: "set_completion", key: "set_completion:10", set: set(10), owned: 18, total: 20, missingCount: 2, missing: [card(1, 10), card(2, 10)] }],
    milestone: [{ type: "milestone", key: "milestone:100", count: 95, threshold: 100, badgeName: "Hundred Club" }],
    new_catalog_cards: [{ type: "new_catalog_cards", key: "new_catalog_cards:10", set: set(10), newCount: 2, newest: [card(3, 10)] }],
    valuable_card: [{ type: "valuable_card", key: "valuable_card:1", card: card(1), price: 50, basis: "asking", priceUpdatedAt: new Date().toISOString(), rank: 1, isTop: false }],
    rare_owned: [card(4), card(5)].map((c) => ({ type: "rare_owned" as const, key: `rare_owned:${c.id}`, card: c, owners: 1 })),
    missing_images: [{ type: "missing_images", key: "missing_images:6", card: card(6), count: 3 }],
    latest_addition: [{ type: "latest_addition", key: "latest_addition:7", card: card(7), acquiredAt: new Date().toISOString() }],
  };
  const day = "2026-12-09";
  const picked = selectInsights(42, day, candidates as any);
  assert.ok(picked.length <= MAX_INSIGHTS);
  assert.equal(new Set(picked.map((p) => p.type)).size, picked.length, "one per category");
  assert.ok(!picked.some((p) => p.type === "new_catalog_cards"), "same set as set_completion is skipped");
  assert.ok(!picked.some((p) => p.type === "valuable_card"), "card already shown as a missing card is skipped");
  assert.ok(!picked.some((p) => p.type === "latest_addition"), "latest addition is only a fallback");
  assert.deepEqual(selectInsights(42, day, candidates as any), picked, "deterministic within a day");
  const featured = new Set(Array.from({ length: 14 }, (_, i) => selectInsights(42, `2026-12-${String(i + 10).padStart(2, "0")}`, candidates as any)[0].type));
  assert.ok(featured.size > 1, "featured category rotates across days");
});

test("selection: latest addition only when nothing else applies; empty stays empty", () => {
  const latest: IntelFact = { type: "latest_addition", key: "latest_addition:7", card: card(7), acquiredAt: new Date().toISOString() };
  assert.deepEqual(selectInsights(1, "2026-12-09", { latest_addition: [latest] }), [latest]);
  assert.deepEqual(selectInsights(1, "2026-12-09", {}), []);
});

test("chicagoDay uses Central time", () => {
  assert.equal(chicagoDay(new Date("2026-12-10T05:30:00Z")), "2026-12-09");
  assert.equal(chicagoDay(new Date("2026-12-10T06:30:00Z")), "2026-12-10");
});

test("copy: sold vs asking wording is never mixed", () => {
  const at = "2026-12-01T12:00:00Z";
  assert.match(priceNote(25, "sold", at), /recent eBay sold prices/);
  assert.match(priceNote(25, "asking", at), /current eBay asking prices/);
  assert.match(priceNote(25, "asking_limited", at), /^Rough estimate .* limited eBay listing data/);
  assert.match(priceNote(25, "asking_legacy", at), /^Older estimate .* asking prices/);
  for (const b of ["asking", "asking_limited", "asking_legacy"] as const) assert.doesNotMatch(priceNote(25, b, at), /sold/);
});

test("copy: highest-valued claim only when the server confirms it", () => {
  const base = { type: "valuable_card" as const, key: "v", card: card(1), price: 120, basis: "asking" as const, priceUpdatedAt: "2026-12-01T00:00:00Z" };
  assert.match(describeInsight({ ...base, rank: 1, isTop: true }).headline, /highest-valued/);
  assert.match(describeInsight({ ...base, rank: 1, isTop: false }).headline, /stands out/);
  assert.match(describeInsight({ ...base, rank: 3, isTop: false }).headline, /one of your higher-valued/);
});

test("copy: set completion links to that set's missing view and lists the gaps", () => {
  const i = describeInsight({ type: "set_completion", key: "k", set: set(4802), owned: 97, total: 101, missingCount: 4, missing: [card(1, 4802), card(2, 4802), card(3, 4802)] });
  assert.equal(i.headline, "Four cards from completing 2026 Topps Marvel Neon · Gold");
  assert.equal(i.action.href, "/my-collection?set=4802&view=missing");
  assert.match(i.detail, /You own 97 of 101\. Still missing #1 Card 1, #2 Card 2, #3 Card 3 and one more\./);
});

test("copy: rarity is qualified as within MCV and never names collectors", () => {
  const one = describeInsight({ type: "rare_owned", key: "r", card: card(9), owners: 1 });
  assert.match(one.headline, /only MCV collector/);
  assert.match(one.note ?? "", /Marvelous Card Vault/);
  assert.match(describeInsight({ type: "rare_owned", key: "r", card: card(9), owners: 3 }).headline, /^Only three MCV collectors/);
  assert.equal(one.action.cardId, 9);
});

test("copy helpers", () => {
  assert.equal(countWord(3, true), "Three");
  assert.equal(countWord(1427), "1,427");
  assert.equal(setLabel("1992 Marvel Masterpieces - Base", "1992 Marvel Masterpieces"), "1992 Marvel Masterpieces");
});

test("analytics: intel events are allowlisted and need an insight type", () => {
  const viewId = "abcdef12-3456";
  assert.deepEqual(parseDashboardEvent({ type: "intel_impression", viewId, element: "intel_featured", missionVariant: "rare_owned" }),
    { type: "intel_impression", viewId, element: "intel_featured", missionVariant: "rare_owned", outcome: null });
  assert.equal(parseDashboardEvent({ type: "intel_impression", viewId, element: "intel_featured", missionVariant: "level_up" }), null);
  assert.equal(parseDashboardEvent({ type: "intel_impression", viewId, element: "add_cards", missionVariant: "rare_owned" }), null);
  assert.equal(parseDashboardEvent({ type: "click", viewId, element: "intel_cta" }), null);
  assert.equal(parseDashboardEvent({ type: "click", viewId, element: "intel_next", missionVariant: "level_up" }), null);
  assert.equal(parseDashboardEvent({ type: "click", viewId, element: "intel_next", missionVariant: "milestone" })?.missionVariant, "milestone");
  assert.equal(parseDashboardEvent({ type: "click", viewId, element: "mission_cta", missionVariant: "milestone" }), null);
  assert.equal(parseDashboardEvent({ type: "click", viewId, element: "add_cards", missionVariant: "milestone" })?.missionVariant, null);
  assert.equal(parseDashboardEvent({ type: "outcome", viewId, element: "intel_cta", missionVariant: "set_completion", outcome: "card_added" })?.missionVariant, "set_completion");
});
