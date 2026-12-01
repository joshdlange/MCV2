---
name: Market Trends snapshot policy
description: Rules for the daily Market Trends asking-price snapshot, history exclusions and affiliate links.
---
- Market Trends is a sampled ASKING-price statistic from active eBay listings — never call it sales, a market index, or show sentiment/gainers/losers.
  **Why:** owner requirement (Dec 2026 restoration); listings differ every day.
- Never fill gaps, back-fill or rewrite `market_trends` rows; exclude bad rows by rule and report the reason. The 30 rows dated Jul–Aug 2025 were bulk-inserted on 2025-08-22 and are not real daily observations.
- % change only between snapshots with the same methodology string; changing the Browse query must change `MARKET_SAMPLE_METHODOLOGY`.
- Affiliate links: use eBay's `itemAffiliateWebUrl` via `X-EBAY-C-ENDUSERCTX` with the real campaign from `VITE_EBAY_CAMPID`; never invent IDs.
**How to apply:** any change to the Market Trends page, snapshot job, or eBay listing links.
