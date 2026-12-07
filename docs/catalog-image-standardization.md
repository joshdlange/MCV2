# Bulk catalog image standardization: audit, process and plan

Status, 7 Dec 2026:
- Importer built and QA'd in development.
- Nothing has been written to production.
- The production pilot is waiting on the manifest and on owner authorization.

## 1. Catalog export (Phase 1, delivered)

- Script: `scripts/catalog-images/export-catalog.ts --prod`. It runs a read-only production transaction.
- Output files: `mcv-catalog-cards.csv`, `mcv-catalog-sets.csv` and `DATA-DICTIONARY.md`, written to `generated-artifacts/catalog-export/`.
- Size: 229,776 card IDs, of which 219,465 are active import targets.
- Active cards by front image:
  - 98,821 have a Cloudinary image;
  - 117,367 have none;
  - 3,277 have only the generic placeholder.

## 2. Infrastructure audit: what is reused and what is not

| Existing piece | Finding | Use in this project |
|---|---|---|
| Cloudinary account (cloud `dgu7hjfvn`, Plus plan) | Card images live in `marvel-cards/*` folders. The legacy cloud `dlwfuryyz` only holds the old placeholder and early images. | Reused. New folder `marvel-cards/catalog-standard/`. |
| Image Admin replacement endpoint (`PUT /api/cards/:id/images`) | It is the right pattern: upload first with a unique public ID and overwrite off, then compare-and-swap the card URL, write one audit row, write a Scan to Add vector in the same transaction, and remove the orphan upload on failure. It works one URL at a time and resizes on upload to 800×1120, so it is not suitable for preserving originals. | Its invariants and its scan-vector table are reused. The endpoint itself is not called. |
| Image migration worker (external/COMC → Cloudinary) | Continuous, advisory-locked. It only re-hosts *external* URLs. Its guarded write (`WHERE url = old`) is the same compare-and-swap idea. | Not touched. Imported URLs are already Cloudinary, so the worker ignores them. Nothing runs in parallel with it. |
| COMC finder / bulk image updater / eBay finder | These search the web for missing images. They match by name and number, which is the uncertain identity this project avoids. | Not used. |
| Google Drive importer | Retired by owner decision. | Not used or reconnected. |
| `card_image_backup` | A one-time snapshot from 2 March 2026 with 194,285 rows and one row per card (the card ID is the key). | Left untouched. Rewriting it would destroy the March backup. Rollback data lives in the new journal instead. |
| `pending_card_images` (collector submissions) | Catalog image suggestions: 3,884 approved, 223 rejected and 1 pending in production. Collections have no personal photos. | Not touched. Note: approving a pending submission later replaces the imported scan. That is an admin decision, as it is today. |
| Admin audit log (`card_image_update`) | Feeds the per-editor Image Admin activity counters. | Not written by the import, because bulk rows would distort the editor statistics. The journal is the audit trail. |
| Caching | The server's catalog cache lasts 15 s. Set tiles that use a card image as their thumbnail cache it for 10 min. Web and native clients keep loaded data until reload. Cloudinary's CDN caches per URL. | Every import gets a new, unique URL, so no CDN purge is needed. Servers pick it up within 15 s, set-tile thumbnails within 10 min, and clients on their next load. |
| Delivery transformations | Grid and thumbnail code adds `f_auto,q_auto,w_…` to Cloudinary URLs. About 26 places in the app show the stored URL as is. | The original scan is stored unchanged. The card URL carries a `f_auto,q_auto,c_limit,w_1600` default, so screens that show the stored URL get an image of at most 1,600 px, not the full master. The app's resize helper now swaps that default for the size each grid needs; this needs publishing. |
| Scan to Add (DINO) | See section 6. | Its model and replacement-vector table are reused. |

XP, badges and notifications are only raised by collector actions (adds, approvals, reactions). The importer updates only `cards.front_image_url`, its journal and the scan vector. Card backs, collections, wishlists, binders, pricing and XP are never touched. Development QA confirmed this; see section 8.

## 3. Recommended transfer mechanism

**Pilot (about 50 images): through Replit.** Drop the files and the manifest into the workspace and run the importer. This needs no new credentials.

**Full library: upload directly from the Mac to Cloudinary, then run a verify-and-swap step on Replit.**
1. In the Cloudinary console, create a separate API key for this migration. This does not change the existing key, and it can be revoked when the project ends.
2. Keep the key only in an environment variable on the Mac.
3. Claude uploads each original with `overwrite:false` to `marvel-cards/catalog-standard/…`.
4. Claude adds `cloudinary_public_id`, `file_bytes` and `md5` to the manifest.
5. The Replit importer:
   - checks Cloudinary's stored-file checksum (the ETag) and the file size against the manifest, without downloading the original;
   - fetches the 1,600 px copy to build the scan vector;
   - then swaps the card URL.

Why direct upload: the library goes up once, at the Mac's speed, and does not have to be copied into Replit storage first. Replit only handles small delivery copies and database writes.

Rejected options:
- **Unsigned upload presets:** anyone who learns the preset name could upload to the account.
- **Putting the existing key on the Mac:** the key could not be revoked separately.

## 4. The importer

Files:
- Importer: `scripts/catalog-images/import-images.ts`.
- Manifest format: `scripts/catalog-images/MANIFEST-SPEC.md`.
- Journal table: `catalog_image_imports`, declared in `shared/schema.ts` so that publishing treats it as known. It is created by the importer's `init` step.

```
validate  --manifest M --images DIR                 # dry run: report only
run       --manifest M --images DIR --batch pilot-1 [--limit N] [--concurrency 3] [--max-edge PX] [--no-embed]
status    --batch pilot-1
rollback  --batch pilot-1 | --card 12345
add --prod --authorized to target production (refused without both)
```

How it works:
- **Validation:** see MANIFEST-SPEC. Cards are identified by card ID together with subset, master set and number, never by file name. No cards are created. Reports are written to `generated-artifacts/catalog-images/<batch>-validation.csv`.
- **Per row:**
  1. Re-read the card's live image, so the export is never assumed to be current.
  2. Record the previous URL and asset ID in the journal.
  3. Upload with public ID `card_<id>_front_<sha16>` and overwrite off, then check Cloudinary's MD5 and that the image is reachable.
  4. Compute the scan vector.
  5. In one transaction: update the card *only if its image is still the one read in step 1*, mark the journal row applied, and write the scan vector.
- **Concurrent edit:** if the image changed during the upload, the row is held as `conflict`. The newer image stays, and the conflict stays held on later runs until `--retry-conflicts` is used.
- **Failures:**
  - Transient errors are retried 5 times with backoff.
  - A failed upload never touches the card.
  - Cloudinary errors (plain objects) are converted to readable messages.
- **Resume and idempotency:**
  - Already-applied card-and-checksum pairs show as "already imported" and are skipped.
  - A re-upload of an interrupted row reuses the stored asset (same public ID), so nothing is uploaded twice.
  - An advisory lock stops two imports or rollbacks from running at once.
  - The importer runs as a script, so no server startup or background jobs are involved.
- **Rollback:**
  - It restores the previous URL only where the card *still shows the imported image*.
  - Cards changed after the import are reported as `rollback_conflict` and left alone.
  - It also points Scan to Add back to the previous image.
  - Old Cloudinary assets are never deleted or overwritten.
- **Logs:** one JSON line per row in `generated-artifacts/catalog-images/logs/<batch>.jsonl`, plus the journal table.

## 5. Cloudinary capacity and cost (live usage as of 6 Dec 2026)

**Plus plan:** 225 credits a month, of which **173.7 (77 %) are used**.

| Usage | Amount | Credits |
|---|---|---|
| Storage | 50.3 GB | 46.8 |
| Bandwidth | 96.1 GB/month | 89.5 |
| Transformations | 37.4k | 37.4 |

There are 189,565 stored images and 172,337 derived sizes. Per-file limits are 20 MB and 25 MP.

One credit is roughly 1 GB stored, 1 GB delivered or 1,000 new derived sizes.

**What adds cost:**
- **Storage:** about 1 credit a month for every extra GB, and it is ongoing. Old assets are kept until cleanup is approved, so replaced images are stored twice during the migration.
- **Derived sizes:** every new image creates new resized versions the first time each size is viewed (about 1–4 per image). The 1,600 px copy used for scan vectors on direct uploads counts as one of them.
- **Bandwidth:** about the same as today. Screens show sized versions, not originals.

Worked example: 50,000 scans.

| Average stored file size | Extra storage | Credits per month |
|---|---|---|
| 1.5 MB (originals) | about 75 GB | about +70 |
| 0.6 MB (stored at 2,000 px with `--max-edge 2000`) | about 30 GB | about +28 |

Derived sizes add up to 50–150 credits spread over the months in which cards get viewed.

**Remaining headroom is about 50 credits a month.** A library larger than about 30 GB, or a fast rollout, will exceed the plan. Options:
- reduce the stored size (`--max-edge`), at the cost of original quality;
- spread batches across billing months;
- approve a plan change. Nothing is upgraded without approval.

The real numbers are worked out once Claude reports the file count and total size.

**Replit resources:**
- **Disk:** 242 GB free.
- **Scan vectors:** about 0.11 s of CPU per image, one at a time.
- **Upload speed:** about 2–3 images per second at concurrency 4 for small files; to be measured in the pilot with real files.
- **Database:** 1 card update and 2–3 small journal writes per image, plus one scan vector of about 5 KB.
- **Pricing jobs:** unaffected. The importer uses its own small connection pool and no eBay calls.

## 6. Scan to Add (DINO) impact and refresh strategy

How production recognition works today:
- A packaged index of 90,415 card vectors built on 3 Oct 2026, keyed by card ID.
- Plus per-card replacement vectors in `dev_scan_reference_overrides`: 6,984 rows in production, written by Image Admin.
- A replacement vector hides the card's packaged vector. A stored vector whose image URL no longer matches the card is ignored.

What goes stale:
- **REPLACE:** the card's packaged vector shows the old image. The artwork is usually the same, so recognition mostly still works, but crop and lighting differ.
- **ADD:** the card has no vector, so it cannot be recognized by image today.
- **A card with an Image Admin vector:** after a URL change, that vector no longer matches, and **the card drops out of image matching until it gets a new vector**.

What the importer does: it writes the new vector in the same transaction as the URL swap, so there is no gap. Rollback restores the vector of the previous image. Cost is about 0.11 s of CPU per image; there are no paid services and the server does nothing extra.

**Scaling limit found during the audit:**
- The scanner reads *all* replacement vectors from the database on **every scan**.
- With today's 6,984 rows that is about 34 MB, and the read took about 4.5 s from the workspace.
- Adding tens of thousands of rows through bulk import would make scans much slower.

Recommendation:
- Pilot and small batches (up to about 1,000): use the default per-card vectors.
- Bulk batches:
  1. Run with `--no-embed`.
  2. Refresh the packaged index with the existing indexer (`scripts/dev-phase-c0-index.ts --run=prod`). It reuses vectors for unchanged URLs, so only new images are embedded: about 0.11 s each, roughly 1.5 h per 50k on this machine.
  3. Publish.
- Between steps 1 and 3, replaced cards match on their old artwork and ADD cards stay unmatched, which is how they behave today.
- Separately, the per-scan read should be cached; this is suggested as a follow-up.

## 7. Production prerequisites (owner authorization required)

1. `init --prod --authorized`: creates the empty journal table in production. Publishing would also create it.
2. Publishing the small resize-helper change. This is optional for the pilot: without it, grids load the 1,600 px version of imported images, which works but costs more bandwidth.

## 8. Development QA (7 Dec 2026)

Fixture: 9 development cards, made up of 3 with no image, 3 with the placeholder, and 3 Cloudinary images on cards collectors own. Some also have backs.

| Check | Result |
|---|---|
| Dry-run negatives | Wrong subset, wrong number, bad checksum, missing file, unverified, HOLD, duplicate card, same image for two cards, and ADD on a card that already has an image: **all rejected**. |
| Interrupted run (`--limit 3`), then resume | The remaining rows were imported and completed rows were skipped. |
| Re-run | Showed "9 already imported" and did nothing. |
| Concurrent change simulated mid-upload | Held as `conflict`. The newer image was kept, and the conflict stayed held on the next run. |
| Single-card rollback and batch rollback | Restored. A card edited after the import was skipped (`rollback_conflict`). A rollback whose previous image no longer loads was refused safely. |
| Scan vectors | 384-dimension vectors were written with each swap and restored or removed on rollback. |
| Direct-to-Cloudinary path | ETag (MD5) and size verified, and a wrong MD5 was rejected. |
| Delivery URL | Returns a 200 JPEG response. The resize helper swaps the default size correctly. |
| Before and after snapshot | Backs, quantities, wishlists and XP events were identical. Notification, XP-event and admin-audit totals were unchanged. |
| Clean-up | The development cards were restored exactly and the 10 test Cloudinary assets were deleted. |

## 9. Proposed production pilot (about 50 images, after authorization)

Selection, taken from Claude's manifest:
- about 15 ADD (missing and placeholder);
- about 15 REPLACE of existing Cloudinary images;
- about 5 REPLACE of external or COMC URLs, if any are present;
- cards from at least 5 master sets, including base, insert and parallel subsets;
- at least 10 cards owned by collectors;
- at least 10 cards with backs.

Steps:
1. Run `validate`.
2. `run --batch pilot-1 --limit 25`, to test an interruption.
3. `run` again to resume.
4. Run again to confirm duplicates are prevented.
5. Spot-check about 10 cards in the web app and on a phone: card page, set grid, collection, wishlist, binder and scan.
6. Roll back one card.
7. Roll back and re-apply a small test batch.
8. Snapshot collections and backs before and after.

## 10. Blockers

- The manifest and image files from Claude: needed for real validation and the cost numbers.
- Owner authorization: the production `init`, the pilot, and any publish.
- The decision on original versus reduced (`--max-edge`) storage, once the library size is known, because of plan headroom.
- If direct Mac upload is chosen: the owner creates a separate Cloudinary API key for the Mac.
