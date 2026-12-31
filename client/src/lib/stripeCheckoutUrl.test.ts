import { test } from "node:test";
import assert from "node:assert/strict";
import { stripeCheckoutUrl } from "./stripeCheckoutUrl";

test("hosted checkout keeps the Stripe session fragment intact", () => {
  const url = "https://checkout.stripe.com/c/pay/example#fragment";
  assert.equal(stripeCheckoutUrl(url), url);
});
test("never send the native checkout back into the upgrade modal or to an unknown host", () => {
  for (const invalid of [
    undefined,
    "",
    "/subscribe",
    "https://app.marvelcardvault.com/subscribe",
    "http://checkout.stripe.com/pay",
    "https://checkout.stripe.com.invalid/pay",
    "https://checkout.stripe.com/",
  ])
    assert.throws(() => stripeCheckoutUrl(invalid));
});
