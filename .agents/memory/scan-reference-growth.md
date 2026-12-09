---
name: Scan reference (override) growth sources
description: What adds rows to dev_scan_reference_overrides in production and why the count moves between image batches.
---
- In production every Image Admin front-image edit and every photo approval writes/refreshes a per-card scan reference (embedding computed on the prod server at edit time). Bulk importer ("existing" mode) never grows the count except for cards on docs/scan-bad-images.md.
- Dec 9 2026 investigation: +510 between batch-4 and batch-5 = 492 Image Admin edits by one image-admin account overnight + 18 photo approvals; none overlapped imported cards. Daily growth of 50–700 rows is normal.
- Scanner reads the whole table (≈4.8 KB embedding/row, 43 MB at 7.5k rows) on every scan; prod scan p50 drifted from ~3 s to ~4.7 s by Dec 8. Packaged DINO index unchanged since Oct 3 (90,415 vectors / 91,633 cards).
- 26 references from Oct 11 point at outdated URLs → those cards are hidden from image matching (pre-existing, not from imports).
**Why:** owner asked to explain the jump before continuing imports; avoids re-investigating.
**How to apply:** when the override count changes unexpectedly, group recent rows by admin_audit_logs card_image_update (image_admin vs photo_approval) within ±5 min of updated_at.
