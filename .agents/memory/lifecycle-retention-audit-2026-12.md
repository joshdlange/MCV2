---
name: Lifecycle retention audit Dec 2026
description: Durable findings from the read-only Dec 2026 lifecycle/retention assessment — dead toggles, activation timing, churn data limits.
---

- `wishlist-nudge` and `reactivation` are switched ON in prod lifecycle_email_settings but have no runner (not in BATCH/LONGTAIL maps), so they never send. An "active" toggle is not proof a journey sends; check email_logs.
- Activation happens in the first session: of Sep–Dec signups who ever added a card, ~85% did so within 1 hour and only ~8% after 24h. Email nudges to empty vaults convert ~5%. **How to apply:** don't expect large activation gains from more empty-vault emails; in-app first session matters more.
- Win-back emails rarely bring people back (winback-90 ~3% logged in after; dormant-engaged ~10%; momentum ~14%).
- Apple subscribers whose entitlement expired after cancellation can remain `plan='SUPER_HERO'` in users (11 seen Dec 2026). Verify with the owner before treating as complimentary or emailing them as former subscribers.
- Subscription history (subscription_truth_events) only starts 2026-07-22; monthly churn before that cannot be computed. No cancellation feedback is captured anywhere (Stripe reason stored only as "cancellation_requested"; Apple gives none).
- The old "Your Vault Just Got Bigger" vault-upgrade drip still sends daily to new signups and consumes their 14-day marketing cap slot.
- Weekly emails conflict with the owner's 14-day cap rule; any weekly report needs an explicit owner exception.
