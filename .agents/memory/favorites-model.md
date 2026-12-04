---
name: Favorites model
description: How card favorites and subset favorites are stored, migrated and kept independent.
---

Card favorites = per-collection-row flag; subset favorites = account table (user + subset, composite key). They are independent: never auto-favorite cards from a subset or vice versa. users.favorite_sets is unrelated free-text onboarding data (517 prod users) — never repurpose it.

Older apps stored subset favorites only on the device (per-account key). Each device imports its list once (additive merge), then sets a per-account "migrated" marker and clears the old list, so stale device data can't resurrect a removed favorite. The unscoped legacy key can't be tied to an account and is never imported.

**Why:** owner approved account-level storage (Dec 2026) so favorites follow collectors across web/iOS/Android, with no data loss from multiple devices and no cross-account leakage.

**How to apply:** In My Collection, "Favorites" means favorite subsets on the overview and favorite cards inside a set. The new table ships through Publish's schema diff (declared in schema + created in dev), not startup DDL — owner forbids new blocking startup DB work.

**QA tooling:** browser QA with a real temporary collector: scripts/dev/favorites-ui-qa.mjs (uses the harness ?live flag, which disables all sample data).
