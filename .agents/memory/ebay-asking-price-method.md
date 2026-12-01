---
name: eBay asking-price method (v2)
description: Rules for the active-listing eBay valuation, its cache marker, and how to replay the frozen cohort.
---
- eBay active listings are ASKING prices: median of matching fixed-price listings, no 0.85 discount, no $1–$500 cap. Auctions/shipping reported separately, never mixed in.
- Cache rows with NULL `method` are legacy (cheapest-five ×0.85) and must never be labelled as the new method.
- 0 usable listings or an API error must preserve the existing cached value/timestamp; never write -1 or $0 over a valid value.
- Max 2 Browse calls per card (primary + broader fallback); the dev cohort replay averaged ~1.2.
- Manufacturer omission in titles is tolerated only when no manufacturer is named; a different manufacturer still fails.
- Frozen cohort + saved raw eBay responses live in generated-artifacts/ebay-pricing; `scripts/ebay-pricing-cohort.mts offline` re-runs matching with 0 calls.
**Why:** owner spec (Dec 2026) for pricing accuracy; legacy values were often single-listing or wrong-variant prices (e.g. $85k printing plate).
**How to apply:** any eBay pricing change re-runs the offline cohort and the ebay-active tests before claiming improvement. Not yet published as of 2026-12-01.
