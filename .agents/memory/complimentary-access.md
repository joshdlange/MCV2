---
name: Complimentary access
description: Owner-approved explicit complimentary Super Hero marker; rules for billing downgrades and Subscription Truth.
---

Complimentary Super Hero access is an explicit admin marker on the user, separate from plan/subscription status and billing ids. Automatic billing downgrades (RevenueCat expiration/pause, Stripe subscription deleted) must skip marked accounts but still record the billing event in Subscription Truth. Removing the marker never changes the plan. Grants/removals are logged in admin_audit_logs.

**Why:** Owner (Dec 14 2026) said all existing complimentary accounts are intentional and must not be downgraded; nothing may be marked complimentary or downgraded without the owner's approval.

**How to apply:** Any new automatic downgrade path must check the marker. In Subscription Truth, live billing (paying / scheduled cancellation / payment recovery) outranks the marker; otherwise a marked account is complimentary even after past churn. Unmarked Super Hero accounts without billing are still inferred "complimentary" but labelled "not yet marked". 13 expired-Apple accounts still on Super Hero awaited the owner's per-account decision.
