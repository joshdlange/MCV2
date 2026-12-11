import assert from "node:assert/strict";
import test from "node:test";
import { composeReactivationContent, setTitle, type ReactivationFacts } from "../services/reactivationPersonalization";

const base: ReactivationFacts = {
  cardCount: 1234, lastLogin: "2026-10-01T00:00:00.000Z", nearSet: null, catalogAdds: null, topCard: null, newFeatures: [],
};

test("falls back to card count when there is nothing else verifiable", () => {
  const c = composeReactivationContent(base);
  assert.equal(c.subject, "Your 1,234-card vault has been waiting");
  assert.equal(c.stats.length, 1);
  assert.equal(c.footnote, undefined);
  assert.equal(c.ctaLabel, "Return to Your Vault");
});

test("near-complete set leads, links to the set, and lists what is missing", () => {
  const c = composeReactivationContent({ ...base, nearSet: {
    setName: "Base", mainSetName: "1992 Marvel Masterpieces", owned: 99, total: 100, missingCount: 1,
    missing: [{ number: "7", name: "Venom" }], url: "https://app.marvelcardvault.com/browse/a/b" } });
  assert.equal(c.subject, "You're 1 card from finishing 1992 Marvel Masterpieces Base");
  assert.equal(c.ctaUrl, "https://app.marvelcardvault.com/browse/a/b");
  assert.ok(c.paragraphs.some((p) => p.includes("Still missing: #7 Venom.")));
});

test("value is always labeled with its basis", () => {
  const sold = composeReactivationContent({ ...base, topCard: { name: "Thanos", setLabel: "x", price: 59.99, basis: "sold" } });
  assert.match(sold.footnote!, /sold prices/);
  const asking = composeReactivationContent({ ...base, topCard: { name: "Thanos", setLabel: "x", price: 59.99, basis: "asking" } });
  assert.match(asking.footnote!, /asking prices, not sold prices/);
});

test("catalog text is escaped and copy has no em dashes", () => {
  const c = composeReactivationContent({ ...base, catalogAdds: { count: 3, topSetName: "<b>X</b>", topMainSetName: null }, newFeatures: ["a", "b"] });
  const all = c.paragraphs.join(" ") + c.subject;
  assert.ok(all.includes("&lt;b&gt;X&lt;/b&gt;"));
  assert.ok(!all.includes("—"));
});

test("set titles drop repeated halves", () => {
  assert.equal(setTitle("1994 Flair Marvel Annual", "1994 Flair Marvel Annual - 1994 Flair Marvel Annual"), "1994 Flair Marvel Annual");
  assert.equal(setTitle("1992 Marvel Masterpieces", "Base"), "1992 Marvel Masterpieces Base");
});
