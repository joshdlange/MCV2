---
name: Protected card images vs automated repairs
description: Which card image URLs/records automated startup repairs and merges must never overwrite, and the Dec 2026 incident behind it.
---
- One shared definition of "approved/curated" image URLs (direct uploads, catalog-standard imports, Image Admin, user uploads, Drive set imports) is used by the merge image repair seed and the merge seeds. Any new approved upload folder must be added there.
  **Why:** the old pattern missed catalog-standard and image-admin folders; the repair overwrote 1 imported image (Cosmic Ghost Rider, Dec 9 2026) and 26 Image Admin What If…? images (Oct 12 2026) with missing-asset twin URLs.
  **How to apply:** automated repairs must also skip cards with any recorded approval (image audit event, applied catalog import, approved photo), not just rely on URL shape; never restore the affected 27 cards without owner approval.
- Automated image changes from the merge repair are ledgered in merge_image_repairs (old/new URL); a ledgered card+side is never touched again.
- The 27 overwritten cards were restored (owner-approved Dec 10 2026) by a ledger-matched one-time startup seed that audits each restore as 'merge_image_restore'.
- Missing-image jobs (nightly COMC/eBay finder) must save with the atomic "still missing/placeholder" condition; admin single-card finders keep replace behaviour.
  **Why:** owner required that an image approved/imported mid-run is never overwritten.
