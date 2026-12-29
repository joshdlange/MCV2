import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import test from "node:test";
import { HeroMembership, HeroPlans } from "./HeroPlans";
const props = { busy: false, onAction: () => {}, portal: () => {} };
const monthly = {
  provider: "stripe" as const,
  interval: "monthly" as const,
  status: "active",
  switchAllowed: true,
  revision: "a",
  renewal: 1900000000,
};
test("mobile and desktop web plan options disclose annual charge, savings and recurrence; only monthly mentions codes", () => {
  const html = renderToStaticMarkup(<HeroPlans available initial="annual" busy={false} onCheckout={() => {}} />);
  for (const term of [
    "$5/month",
    "$50/year",
    "$4.17/month",
    "Save $10",
    "two months free",
    "applicable taxes",
    "Renews automatically",
    "Continue · $50/year",
  ])
    assert.ok(html.includes(term));
  assert.ok(!html.includes("promo codes"));
  assert.match(
    renderToStaticMarkup(<HeroPlans available initial="monthly" busy={false} onCheckout={() => {}} />),
    /promo codes/,
  );
});
test("only eligible web accounts see the annual action; native accounts still see accurate terms", () => {
  for (const web of [true, false]) {
    const page = (billing: any) => renderToStaticMarkup(<HeroMembership {...props} web={web} billing={billing} />);
    assert.equal(page(monthly).includes("Switch to Annual"), web);
    const annual = page({ ...monthly, interval: "annual", switchAllowed: false });
    assert.match(annual, /\$50\/year/);
    assert.doesNotMatch(annual, /\$5\/month|Switch to Annual/);
    const pending = page({ ...monthly, pending: monthly.renewal, undoAllowed: true, switchAllowed: false });
    assert.match(pending, /Annual billing scheduled/);
    assert.equal(pending.includes("Keep monthly"), web);
    for (const provider of ["apple", "complimentary"])
      assert.doesNotMatch(page({ provider, status: "active" }), /Switch to Annual/);
  }
});
