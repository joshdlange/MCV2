---
name: Dashboard interaction analytics
description: Rules for first-party dashboard click/impression tracking and outcome attribution.
---
- Dashboard events live in their own table, never analytics_events (that table feeds upgrade-funnel stats and the admin Activity chart).
- Owner rule: never infer a click from a later visit to the destination; outcomes are stored only when the server finds the matching click (same user + view, within 30 min). Last navigational click wins; returning to the dashboard clears it.
- Never send search text, card ids or images — allowlisted element/mission ids only. New dashboard elements must be added to both client and server allowlists.
- Opening Share My Vault is a click, not a share outcome. Preserve explicit share attribution; do not infer sharing from navigation or opening a link dialog.
**Why:** owner asked for measured vs assumed separation before any dashboard redesign (Dec 2026).
