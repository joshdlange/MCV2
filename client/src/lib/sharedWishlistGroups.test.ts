import assert from "node:assert/strict";
import { test } from "node:test";
import { groupSharedWishlist, matchesWishlistSearch, releaseTitle, type SharedWishlistCard } from "./sharedWishlistGroups";

let nextId = 1;
const card = (setName: string, cardNumber: string, year: number, mainSetName?: string | null, name = "Card"): SharedWishlistCard => ({
  id: nextId++, name, cardNumber, frontImageUrl: null, isInsert: false, setName, year, mainSetName,
});

const NG = "2024 Upper Deck Marvel Masterpieces Nahuel Grego";

test("groups by release, puts Base first, and sorts card numbers naturally", () => {
  const cards = [
    card(`${NG} - Variant Cover`, "90", 2024, NG),
    card(`${NG} - ${NG}`, "11", 2024, NG),
    card(`${NG} - ${NG}`, "2", 2024, NG),
    card("2023 Flair Marvel - Carved", "CC22", 2023, "2023 Flair Marvel"),
    card("2023 Flair Marvel - Carved", "CC5", 2023, "2023 Flair Marvel"),
    card("Cerebro", "4", 2025, "2025 Marvel Mutant Mayhem"),
  ];
  const groups = groupSharedWishlist(cards, "oldest");
  assert.deepEqual(groups.map((g) => g.masterName), ["2023 Flair Marvel", NG, "2025 Marvel Mutant Mayhem"]);
  assert.deepEqual(groups[0].subsets[0].cards.map((c) => c.cardNumber), ["CC5", "CC22"]);
  assert.deepEqual(groups[1].subsets.map((s) => s.label), ["Base", "Variant Cover"]);
  assert.deepEqual(groups[1].subsets[0].cards.map((c) => c.cardNumber), ["2", "11"]);
  assert.equal(groups[2].subsets[0].label, "Cerebro");
  assert.deepEqual(groupSharedWishlist(cards, "newest").map((g) => g.year), [2025, 2024, 2023]);
});

test("single card and missing master-set data still form a release", () => {
  const groups = groupSharedWishlist([card("Some Loose Set", "1", 1992, null)]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].masterName, "Some Loose Set");
  assert.equal(groups[0].subsets[0].label, "Base");
});

test("release title adds the year only when the name lacks it", () => {
  assert.equal(releaseTitle(2016, "2016 Upper Deck Marvel Masterpieces"), "2016 Upper Deck Marvel Masterpieces");
  assert.equal(releaseTitle(1992, "Marvel Masterpieces"), "1992 Marvel Masterpieces");
});

test("search covers name, set, subset and card number", () => {
  const c = card(`${NG} - Variant Cover`, "CC8", 2024, NG, "Doctor Doom");
  for (const q of ["doom", "nahuel", "variant", "#cc8", "cc8", "2024"]) assert.ok(matchesWishlistSearch(c, q), q);
  assert.equal(matchesWishlistSearch(c, "wolverine"), false);
});
