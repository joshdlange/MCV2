---
name: Stripe coupon product scopes
description: Stripe coupon product restrictions can be hidden from ordinary SDK responses.
---

Stripe's `Coupon.applies_to` product scope is an expandable field. A coupon can
be correctly restricted in Stripe while an ordinary create or retrieve response
omits the field.

**Why:** Treating an omitted default response as an absent restriction risks
weakening a product-specific discount, while treating it as proof of scope
would silently accept an unrestricted offer.

**How to apply:** When validating a product-limited coupon, retrieve it with
`expand: ["applies_to"]` and verify the expected product ID is present before
enabling or emailing its promotion codes.
Check first-transaction restrictions separately from product and discount validity. WNFREE3 was first-transaction-only in live Stripe; reverify before promising a discount.
**Why:** A blanket rejection blocked eligible new collectors, while a free plan alone cannot rule out prior Stripe activity.
**How to apply:** Verify against the checkout customer lookup and linked account, hold ambiguous histories for review, and confirm campaign outcomes against distinct provider delivery events rather than successful startup or send acceptance.
