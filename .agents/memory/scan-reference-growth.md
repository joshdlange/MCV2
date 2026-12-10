---
name: Scan reference (override) growth sources
description: What adds rows to dev_scan_reference_overrides in production and why the count moves between image batches.
---
- In production every Image Admin front-image edit and every photo approval writes/refreshes a per-card scan reference (embedding computed on the prod server at edit time). Bulk importer ("existing" mode) never grows the count except for cards on docs/scan-bad-images.md.
- Dec 9 2026 investigation: +510 between batch-4 and batch-5 = 492 Image Admin edits by one image-admin account overnight + 18 photo approvals; none overlapped imported cards. Daily growth of 50–700 rows is normal.
- (Before the reference cache) scanner read the whole table (≈4.8 KB embedding/row, 43 MB at 7.5k rows) on every scan; prod scan p50 drifted from ~3 s to ~4.7 s by Dec 8. Packaged DINO index unchanged since Oct 3 (90,415 vectors / 91,633 cards).
- 26 references from Oct 11 point at outdated URLs → those cards are hidden from image matching (pre-existing, not from imports).
**Why:** owner asked to explain the jump before continuing imports; avoids re-investigating.
**How to apply:** when the override count changes unexpectedly, group recent rows by admin_audit_logs card_image_update (image_admin vs photo_approval) within ±5 min of updated_at.

## Dec 10 2026 read-only re-measure (Scan to Add 2.0 assessment)
- Live visual path has NO OCR and NO paid AI; GPT-4o-mini only runs on the legacy route when SCAN_VISUAL_RETRIEVAL is off. tesseract.js is installed but unused.
- The override read happens inside the serialized scan queue, so concurrent scans wait behind each other's full read (61 MB JSON from 7,524 rows). Scan p90 went from ~4 s in November to 18 s in the week of Dec 7.
- Frozen index rows carry no image URL, so the index can't tell when a card's image was replaced. Of 6,533 imported catalog-standard cards, only 124 have fresh refs; 4,563 still match against their OLD vector and 1,846 have none at all.
- Free accuracy proxy: dev_scan_events picked_card_id vs ranked_card_ids (collector picks, not ground truth). For the 30 days to Dec 10: top-1 66%, top-3 79%.
**How to apply:** treat these as the baseline for before/after comparisons, and re-measure rather than reuse them later.

## Reference cache design (Dec 10 2026, approved Stage 1)
- Per scan: one md5 fingerprint query OUTSIDE the inference queue (~170 ms); only changed rows' embeddings are fetched, in one REPEATABLE READ transaction, applied in one synchronous pass. Failure rejects the scan (never serves possibly stale refs).
- Deliberate divergence: a reference row that disappears (card deleted) is masked; the old per-scan read kept serving it.
- Gap: SQL edits that don't bump updated_at (and don't change the card URL) are invisible to the fingerprint.
**Why:** owner required no silent stale references and no queue blocking.

## Stage 2 inputs (measured Dec 10 2026)
- Precedence is override (masks when stale) > frozen index; categories are mutually exclusive, so "stale override" and "outdated index" never overlap.
- Cloudinary f_auto,q_auto URLs (all catalog-standard imports) are not byte-stable: re-embedding gave cos ≈0.98, not identical. Non-f_auto refs re-embedded bit-identically.
- "2023 Upper Deck Marvel What If…?" image URLs (raw … in path) return 404 — ≈493 live cards; Stage 2 must skip/report them.
