---
name: Upcoming release policy
description: Why releases require confirmed dates, staged checklists, and request-time catch-up.
---
Treat a release date as midnight America/Chicago on that date, not midnight UTC or the following day. Keep discovered announcements private until admin review; never infer confirmation from a feed's publication date.

**Why:** The previous expiry job could remove an upcoming announcement without creating its catalog. Date-only parsing and reliance on a daily timer also made release timing unreliable. Autoscaled instances may sleep through the release instant.

**How to apply:** Release the complete staged checklist and retire its upcoming entry atomically, and preserve request-time catch-up alongside recurring checks. An announcement without a confirmed date and prepared checklist must not silently disappear or publish an incomplete catalog. Schema changes go through Publish, never startup DDL.

The owner supplied 2026 CardFun Marvel Spider Rally as a November 30, 2026 release using the supplied box art, and later identified it as the released 2026 CardFun Spider-Man Rally with an owner-supplied checklist; the supplied Cyclops image is the upcoming 2026 Topps Chrome Marvel Studios preview.

**Why:** Owner-confirmed announcement and artwork choices, not automatically discovered checklist evidence.
**How to apply:** Treat the two Spider Rally names as the same product. The owner spreadsheet explicitly calls 24 foil numbers unresolved. Do not substitute design references or tracker guesses for verified print numbers.

The owner approved Google Alerts as a trial discovery source for a few months, with accuracy prioritized over publishing speed. Alerts are private, unverified leads requiring admin review, not confirmed release announcements.

**Why:** The owner wants customers to get an accurate heads-up about upcoming products.
**How to apply:** Preserve the approval boundary and evaluate usefulness before making the trial permanent.
## 2026 Topps Chrome Marvel Studios early release (Dec 9, 2026)
The owner approved publishing the full checklist before the Dec 23 street date, "as if released". A dedicated startup seed publishes it and retires the upcoming announcement under the same publication locks. Owner rule for this set: only Base is base; every other subset (including the base parallels) is an insert.
**Why:** the owner explicitly asked for it to appear in Browse Cards ahead of release.
**How to apply:** owner confirmed the spreadsheet clean-ups (Daredevil "Season 3–26" → one Season 2 subset, Actor's Notes pairs merged into dual cards, TA- rows under Dual Autographs omitted as Trio duplicates). Preserve them in any later repair.
