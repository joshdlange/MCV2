---
name: Pricing infrastructure audit findings (Nov 2026)
description: Durable findings from the read-only eBay/SoldGraph/CompsAPI audit — quota mismatches, backfill stall, legacy estimate quality.
---
- The app's SoldGraph cap was 80/30d (20/day) against a paid 2,000/30d plan; owner approved 1,500/30d and 50/day in Dec 2026. When Check Value "stops working" for sold data, check the app cap before blaming the provider.
  **Why:** Nov 2026 audit found the app cap exhausted while the account had ~1,900 requests unused.
- Budget counts must filter `charged`; non-search outcome rows share the table. Use outcome counts for the SoldGraph-vs-CompsAPI decision.
- The nightly backfill stalled (Nov 26, 2026) because its in-process running flag was set before opening the DB connection outside try/finally; a connect timeout left it set until restart. Fixed by the shared exclusive-job runner; publishing restarts instances, which clears the old stuck flag.
  **How to apply:** scheduled jobs must go through the exclusive-job runner, never a bare module flag.
- Backfill only targets cards with no cache row: it never refreshes old prices and never retries zero results; zero-result cards burn ~9–10 Browse calls each.
- Legacy eBay "market price" = cheapest active asking prices × 0.85, mean of ≤5, no lot/parallel filtering, no shipping. Over half of priced owned cards rest on a single listing; a few cards priced at $1k–85k distort collection totals.
- Market Trends is active-listing asking prices only; never label it sales/sold or show movement without stored snapshots (stored snapshots stopped after 2026-04-20).
- Market Trends links use raw itemWebUrl (not itemAffiliateWebUrl) and send a literal placeholder affiliate header, so those clicks are untracked.
- eBay June 30, 2027 decommissions are sell-side Trading calls (GetOrders, CompleteSale); MCV uses Browse REST + client-credentials OAuth only. Finding API code is dead (decommissioned Feb 2025).
