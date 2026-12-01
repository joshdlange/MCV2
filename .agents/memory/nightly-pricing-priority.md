---
name: Owned-card-first nightly pricing
description: Rules for the nightly pricing tiers, backoff and owner-approved price invalidation.
---
- Never invalidate a price automatically, nor because it is expensive or a search found nothing. Invalidation is owner-approved, keeps a full audit copy, and is restored automatically by a later valid estimate.
**Why:** owner requirement; high values (e.g. 1966 Spider-Man) can be legitimate.
- Quota exhaustion and provider errors are not no-match evidence; they must not advance the 7/30/90 backoff.
- Production read-only QA: `executeSql` on production returns a bare "START TRANSACTION / ROLLBACK" with no error text when a query fails (e.g. a column that exists only in dev, like card_price_cache.method/confidence). Use `to_jsonb(p)->>'col'` to probe.
**How to apply:** when changing selection or invalidation, keep tests in nightly-pricing-priority.test.ts passing; release suite needs NODE_ENV=development or DB-backed suites skip.
