---
name: PC Binder subset additions
description: Rules for bulk subset adds to PC Binders (membership is not ownership; binder lock; route order).
---
Bulk subset adds write only pc_binder_cards — never collections, wishlists, XP or badges. Owned = a My Collection row exists (same as binder page). Concurrent adds serialize on the binder row (FOR UPDATE) so the 500-card cap can't be exceeded; the older single/search adds don't lock.
**Why:** owner brief (Dec 2026) made ownership/XP integrity and duplicate-free concurrency hard requirements.
**How to apply:** any new binder bulk path should reuse the subset service pattern; keep `/api/pc-binders/subset-preview` registered before `/api/pc-binders/:id` or Express treats it as an id.
