---
name: Bulk catalog image standardization
description: Rules and non-obvious findings for importing Claude-matched front scans into the catalog.
---
- Production writes (journal init, pilot, batches) need explicit owner authorization each time; importer refuses --prod without --authorized.
- Imported URLs carry a baked `f_auto,q_auto,c_limit,w_1600` delivery segment (originals stored untouched); client optimizedImageUrl strips it. Keep both in sync.
- Do NOT write bulk imports to card_image_backup (one-row-per-card March 2026 snapshot) or admin_audit_logs card_image_update (feeds per-editor counters). The journal table is the audit trail.
- Scanner reads ALL dev_scan_reference_overrides rows on every scan (~5 KB each). Prod scan p50 doubled (1.35→2.8 s) as rows grew to 7k. Never grow the row count in bulk: importer default refreshes only existing rows; new images go into the packaged index via the scan-index refresh script (reuses vectors by URL).
  **Why:** per-scan cost grows linearly with overrides. Once a refreshed index is published, ~6.9k rows become exact duplicates and can be pruned (owner approval).
- Any override whose image_url ≠ card URL masks the card (drops it from scanning) — a URL swap must refresh an existing override in the same transaction.
- Admin API resources_by_ids does NOT return etag; verify checksums via a HEAD on secure_url instead.
- Direct Mac upload = per-row signed params (fixed public_id, overwrite=false, 1 h expiry); Cloudinary keys can't be folder-scoped, so never hand out a key.
- Cloudinary CDN ETag of an untransformed original = MD5 of the stored file — lets us verify Mac-direct uploads without downloading.
- Cloudinary Plus: 225 credits per rolling 30 days shared by storage (charged every period), bandwidth and transformations; ~51 headroom Dec 2026. Spreading batches only spreads one-time costs (derived sizes, scan download), never storage.
- Owner wants to avoid a Cloudinary upgrade without losing customer-facing images. Treat previous originals as protected even if absent from live cards.
  **Why:** December 30 review found development still referenced thousands of prior originals; import records are pointers, not backup bytes. Cold thumbnail generation also spends plan credits.
  **How to apply:** Recheck usage before batching. Prefer on-demand reuse over prewarming. Check both databases, scanner, embedded links and rollback history; require a verified restorable archive and separate owner approval before any removal.
- Production journal table exists since the Dec 2026 pilot (owner-approved). Pilot batch `pilot-1`: 49 applied, 0 scan refs written (none of the cards had one). Backups + before/after snapshots in generated-artifacts/catalog-images/backups (not in git).
- Batch `batch-2` (293 = 63 ADD + 230 REPLACE, Dec 8 2026) applied cleanly in 3 internal runs of ≤100 (~1 min each). Manifests now carry existing_front_image_url — compare it to live prod before running (importer itself doesn't). Cloudinary usage API lags ~1 day.
- Batch `batch-3` (2,101 = 858 ADD + 1,243 REPLACE, Dec 8 2026): 21 chunks of 100 in ~21 min, 0 failures; ~+3–4 credits incl. traffic. Health curls from the workspace to prod occasionally time out (15 s) with no prod-side errors — retry before stopping.
- Batch `batch-4` (1,982 REPLACE, Dec 8 2026): 20 chunks, 0 failures. Credits keep rising ~5 after a batch as display sizes get derived (transformations) — budget ~8–10 credits per 2k images. Cards on docs/scan-bad-images.md get a NEW override in "existing" mode (lifts suppression) — expect override count +N for those.
- Batch `batch-5` (359 = 32 ADD + 327 REPLACE, Dec 9 2026): 4 chunks, 0 failures, ~+0.4 credits. Temp verify/snapshot scripts are recreated per batch under scripts/.*-tmp.mjs and deleted after.
- Catalog export (export-catalog.ts --prod) does NOT rebuild mcv-catalog-export.zip — re-zip the 3 files manually; keep the prior export in a dated sibling folder for diffing.
- The site has no per-card URL; link to the set page /browse/<main slug>/<set slug> (card opens in a modal).
- Batch `batch-6` (1,750 = 871 ADD + 879 REPLACE, Dec 9 2026): 18 chunks in ~22 min, 0 failures/conflicts; 47 existing refs refreshed, override total unchanged; ~+1.7 credits during run (usage API lags a day). Results CSV URLs contain commas (f_auto,q_auto) — parse with a CSV reader, not awk.
- "Imported images not showing" (Dec 9 2026): DB, APIs, prod bundle and browser loads all verified good. Only stale path = React Query staleTime Infinity + no refetch on focus → sessions/native apps open before a swap keep old URLs until reload/relaunch (ADD cards look blank, REPLACE show old). Ask for specific card examples before deeper digging.
- Full reconciliation (Dec 10 2026): all 6,534 manifest rows = journal 'applied' = live front_image_url (exact, sha prefix matches), all present in Cloudinary, none archived. "Approved but missing" reports therefore point to cards never exported from the Mac tool, a sibling card row (base vs parallel), or stale in-app session cache — ask for examples + the Mac approval list. Scripts in generated-artifacts/image-recon/.

## Asset accounting
The owner wants “upload an image once and reuse that asset wherever appropriate” without sacrificing artwork, moderation, recovery or scanner accuracy.
**Why:** Submission statuses are not exclusive asset populations. Even a rejected photo ID can also appear in approved records and on a live card. URL versions can differ for one physical asset.
**How to apply:** Count public IDs once, retain separate role overlaps, and never infer deletion safety from review status. For bounded provider metadata checks use the workspace SDK in Node, not the notebook runtime (different module and working-directory behavior). Treat absent backup-byte fields as unknown, not confirmed zero.
