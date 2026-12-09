---
name: Dashboard interaction analytics
description: Rules for first-party dashboard click/impression tracking and outcome attribution.
---
- Dashboard events live in their own table, never analytics_events (that table feeds upgrade-funnel stats and the admin Activity chart).
- Owner rule: never infer a click from a later visit to the destination; outcomes are stored only when the server finds the matching click (same user + view, within 30 min). Last navigational click wins; returning to the dashboard clears it.
- Never send search text, card ids or images — allowlisted element/mission ids only. New dashboard elements must be added to both client and server allowlists.
- Share My Vault opens the public profile, which has no share action, so its share outcomes stay 0 by design.
**Why:** owner asked for measured vs assumed separation before any dashboard redesign (Dec 2026).
