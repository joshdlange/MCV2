---
name: Activation funnel measurement
description: How new-collector activation (setup, search, first card, 24h) is measured and its caveats
---
Activation is computed at read time from users + user_collections + dashboard_events (no new table). Card searches log a `card_search_run` click event (no search text). It is excluded from dashboard element click stats.
**Why:** the owner asked to reuse existing analytics, and dashboard events already have privacy and rate limits.
**How to apply:**
- Searches before the release are untracked, so the admin card shows "not tracked yet".
- The 24h rate only counts accounts at least 24h old.
- totalLogins counts login *days*, so it drives the Welcome / Welcome Back greeting and the Vault Covers popup, which never shows on day 1.
