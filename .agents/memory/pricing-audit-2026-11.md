---
name: Pricing infrastructure audit findings (Nov 2026)
description: Durable findings from the read-only eBay/SoldGraph/CompsAPI audit — quota mismatches, backfill stall, legacy estimate quality.
---
- The app's own SoldGraph cap (default 80 per 30 days, 20/day) is far below the paid Lite plan (2,000 per rolling 30 days). When Check Value "stops working" for sold data, check the app cap before blaming the provider.
  **Why:** Nov 2026 audit found the app cap exhausted while the account had ~1,900 requests unused.
- The nightly eBay backfill keeps an in-process "still running" flag; a DB connection timeout mid-run left it stuck, so every later night logged "Previous run still in progress — skipping" until a restart.
  **How to apply:** when backfill counts flatline, grep deployment logs for that message before assuming quota limits.
- Backfill only targets cards with no cache row: it never refreshes old prices and never retries zero results; zero-result cards burn ~9–10 Browse calls each.
- Legacy eBay "market price" = cheapest active asking prices × 0.85, mean of ≤5, no lot/parallel filtering, no shipping. Over half of priced owned cards rest on a single listing; a few cards priced at $1k–85k distort collection totals.
- Market Trends links use raw itemWebUrl (not itemAffiliateWebUrl) and send a literal placeholder affiliate header, so those clicks are untracked.
- eBay June 30, 2027 decommissions are sell-side Trading calls (GetOrders, CompleteSale); MCV uses Browse REST + client-credentials OAuth only. Finding API code is dead (decommissioned Feb 2025).
