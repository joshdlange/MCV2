import assert from "node:assert/strict";
import test from "node:test";
import { composeReactivationContent, greetingName, setTitle, type ReactivationFacts } from "../services/reactivationPersonalization";

const base: ReactivationFacts = {
  cardCount: 1234, lastLogin: "2026-10-01T00:00:00.000Z", nearSet: null, catalogAdds: null, topCard: null, newFeatures: [],
};
const nearSet = {
  setName: "Base", mainSetName: "1992 Marvel Masterpieces", owned: 99, total: 100, missingCount: 1,
  missing: [{ number: "7", name: "Venom" }], url: "https://app.marvelcardvault.com/browse/a/b",
};
const topCard = { name: "Thanos", setLabel: "x", price: 59.99, basis: "sold" as const };

test("falls back to card count when there is nothing else verifiable", () => {
  const c = composeReactivationContent(base);
  assert.equal(c.subject, "Your 1,234-card vault has been waiting");
  assert.equal(c.insight, "none");
  assert.equal(c.footnote, undefined);
  assert.equal(c.ctaLabel, "Open My Vault");
});

test("written as a personal note from Josh with a reply invitation", () => {
  const c = composeReactivationContent(base);
  const all = c.paragraphs.join(" ");
  assert.equal(c.heading, "A quick note from Josh");
  assert.match(all, /It's Josh, the founder of Marvelous Card Vault/);
  assert.match(all, /Just hit reply/);
  assert.ok(!/Marvel Card Vault/.test(all.replace(/Marvelous Card Vault/g, "")));
});

test("card count is mentioned exactly once", () => {
  const c = composeReactivationContent({ ...base, topCard });
  const body = c.paragraphs.join(" ");
  assert.equal(body.split("1,234").length - 1, 1);
});

test("near-complete set leads, links to the set, and is the only insight", () => {
  const c = composeReactivationContent({ ...base, nearSet, topCard, catalogAdds: { count: 5, topSetName: "Y", topMainSetName: null } });
  assert.equal(c.insight, "near_set");
  assert.equal(c.subject, "You're 1 card from finishing 1992 Marvel Masterpieces Base");
  assert.equal(c.ctaUrl, "https://app.marvelcardvault.com/browse/a/b");
  const all = c.paragraphs.join(" ");
  assert.ok(all.includes("The only one still missing: #7 Venom."));
  assert.ok(!all.includes("Thanos"));
  assert.ok(!all.includes("we added 5"));
  assert.equal(c.footnote, undefined);
});

test("value is always labeled with its basis", () => {
  const sold = composeReactivationContent({ ...base, topCard });
  assert.equal(sold.insight, "top_card");
  assert.match(sold.footnote!, /recent eBay sold prices/);
  const asking = composeReactivationContent({ ...base, topCard: { ...topCard, basis: "asking" } });
  assert.match(asking.footnote!, /asking prices, not completed sales/);
});

test("catalog text is escaped and copy has no em dashes", () => {
  const c = composeReactivationContent({ ...base, catalogAdds: { count: 3, topSetName: "<b>X</b>", topMainSetName: null }, newFeatures: ["a", "b"] });
  const all = c.paragraphs.join(" ") + c.subject;
  assert.ok(all.includes("&lt;b&gt;X&lt;/b&gt;"));
  assert.ok(!all.includes("\u2014"));
  assert.ok(all.includes("we added a and b"));
});

test("greeting uses a real first name only", () => {
  assert.equal(greetingName("Peter Parker"), "Peter");
  assert.equal(greetingName("kingtito"), null);
  assert.equal(greetingName("XMAN99"), null);
  assert.equal(greetingName(null), null);
  assert.match(composeReactivationContent(base, { displayName: "Peter Parker" }).paragraphs[0], /^Hi Peter,/);
  assert.match(composeReactivationContent(base, { displayName: "wolverinefan" }).paragraphs[0], /^Hi there,/);
});

test("set titles drop repeated halves", () => {
  assert.equal(setTitle("1994 Flair Marvel Annual", "1994 Flair Marvel Annual - 1994 Flair Marvel Annual"), "1994 Flair Marvel Annual");
  assert.equal(setTitle("1992 Marvel Masterpieces", "Base"), "1992 Marvel Masterpieces Base");
});
