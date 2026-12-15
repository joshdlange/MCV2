---
name: Lifecycle retention audit Dec 2026
description: Durable findings from the read-only Dec 2026 lifecycle/retention assessment — dead toggles, activation timing, churn data limits.
---

- `wishlist-nudge` and `reactivation` are switched ON in prod lifecycle_email_settings but have no runner (not in BATCH/LONGTAIL maps), so they never send. An "active" toggle is not proof a journey sends; check email_logs.
- Activation happens in the first session: of Sep–Dec signups who ever added a card, ~85% did so within 1 hour and only ~8% after 24h. Email nudges to empty vaults convert ~5%. **How to apply:** don't expect large activation gains from more empty-vault emails; in-app first session matters more.
- Win-back emails rarely bring people back (winback-90 ~3% logged in after; dormant-engaged ~10%; momentum ~14%).
- Apple subscribers whose entitlement expired after cancellation can remain `plan='SUPER_HERO'` in users (11 seen Dec 2026). Verify with the owner before treating as complimentary or emailing them as former subscribers.
- Subscription history (subscription_truth_events) only starts 2026-07-22; monthly churn before that cannot be computed. No cancellation feedback is captured anywhere (Stripe reason stored only as "cancellation_requested"; Apple gives none).
- The "Your Vault Just Got Bigger" drip was paused in code (owner request, Dec 11 2026) because it took new signups' 14-day cap slot; welcome and first-card emails stay.
- Weekly emails conflict with the owner's 14-day cap rule; any weekly report needs an explicit owner exception.
- Prod Apple subscription events never arrived: the RevenueCat webhook secret was unset in prod (webhook returns 503), so Apple changes are only seen via the overview baseline. subscription_truth_snapshots undercounts paying Apple users; the Dashboard's live Stripe+RevenueCat check is the trustworthy paying count.
- Email links must use app.marvelcardvault.com. www.marvelcardvault.com is a separate marketing site with no app or /api routes, so unsubscribe/CTA links there 404 (found and fixed Dec 11 2026).
- Cancellation feedback email and personalized dormant reactivation (`dormant-engaged-personal`) were built as drafts; neither may be switched on or sent until the owner approves content and audience. 116 of the 130 >100-card dormant collectors already got the generic dormant-engaged email.

## Billing count + reactivation decisions (Dec 11 2026)
- Authoritative paying count = live Subscription Truth overview (~63). Snapshot table undercounts because Apple "paying" rows are only written by the RevenueCat webhook, which returns 503 in prod until REVENUECAT_WEBHOOK_SECRET is set. Apple cancellations/expirations are not processed until then.
- Owner rule: never revoke access or touch billing records without explicit approval (11 expired Apple SUPER_HERO accounts + 6 no-billing accounts awaiting decision).
- Owner-approved brand for emails is "Marvelous Card Vault". lifecycleTemplate `brand:'current'` = compact header (in-app hero mark + wordmark), no hero image. Older templates still use legacy branding until reviewed one by one.
- Personal reactivation = note from Josh, reply-to josh@marvelcardvault.com, one insight only (near-set > catalog adds > top card), card count once. Rollout: phase 1 never-got-generic only; phase 2 flag adds prior generic recipients still inactive 30+ days after; 20/day; generic skips 100+ card collectors while personal is active.

## Email admin cleanup (Dec 15 2026)
- Retired campaigns must be blocked on the server, not just hidden in the UI: the old "Vault Just Got Bigger" full-send endpoint ignored the pause flag and the 14-day cap until it was made to refuse while retired.
- The admin lifecycle list now flags emails with no sender; when adding a new lifecycle key, wire it to a sender (hourly, win-back or an event) or it shows as "not functional".
- Trade email templates are retired (never called). Do not wire them up.
- Vault Report idea (preview only, not approved): fortnightly, must go through claimAndSend so the 14-day cap and priority keep activation/cancellation/reactivation emails ahead of it.
