---
name: Bulk catalog image standardization
description: Rules and non-obvious findings for importing Claude-matched front scans into the catalog.
---
- Production writes (journal init, pilot, batches) need explicit owner authorization each time; importer refuses --prod without --authorized.
- Imported URLs carry a baked `f_auto,q_auto,c_limit,w_1600` delivery segment (originals stored untouched); client optimizedImageUrl strips it. Keep both in sync.
- Do NOT write bulk imports to card_image_backup (one-row-per-card March 2026 snapshot) or admin_audit_logs card_image_update (feeds per-editor counters). The journal table is the audit trail.
- Scanner reads ALL dev_scan_reference_overrides rows on every scan (~5 KB each; 7k rows ≈ 34 MB, ~4.5 s). Bulk batches should use --no-embed + incremental packaged-index refresh, not thousands of override rows.
  **Why:** per-scan cost grows linearly with overrides.
- Cloudinary CDN ETag of an untransformed original = MD5 of the stored file — lets us verify Mac-direct uploads without downloading.
- Cloudinary Plus plan was 77% of 225 credits used (Dec 2026); storage is the main risk — owner must decide originals vs --max-edge once library size is known.
