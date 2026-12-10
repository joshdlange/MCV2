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

## 3. Transfer mechanism

**Pilot (about 50 images): through Replit.** Drop the files and the manifest into the workspace and run the importer.

**Full library: direct Mac → Cloudinary upload with one-time signatures. No credential leaves Replit.**
1. Replit runs `sign --manifest M --out signed.csv`. Each row gets its own upload signature. The signature:
   - works for one fixed public ID only: `marvel-cards/catalog-standard/card_<card id>_front_<first 16 of sha256>`;
   - has overwrite off;
   - is rejected by Cloudinary 1 hour after signing.
   The file holds the cloud's public API key but never the secret.
2. The Mac posts each file with its row's parameters (a plain HTTPS form upload, any tool).
3. Claude adds `cloudinary_public_id`, `file_bytes` and `md5` to the manifest.
4. Replit validates each uploaded asset independently before any card changes:
   - the asset must exist (read through Cloudinary's Admin API, 100 assets per call);
   - format must be JPG, PNG, WebP or TIFF;
   - the short edge must be at least 300 px;
   - the size must equal `file_bytes`;
   - the stored-file checksum (CDN ETag) must equal `md5`;
   - the public ID must be exactly the expected name.
   Any mismatch rejects the row.

Tested in development:
- the signed uploads worked;
- changing the public ID, turning overwrite on, or using an expired timestamp were all rejected by Cloudinary;
- a wrong checksum, a wrong size and a wrong name were all rejected by validation;
- the scan vector built from the hosted copy was identical to one built from the local file.

Revocation: there is nothing to revoke. Signatures expire within 1 hour. Rotating the Cloudinary secret, which needs owner approval, would cancel any unexpired ones immediately. Rejected alternatives: unsigned presets (anyone with the name can upload) and a key on the Mac (Cloudinary keys are not scoped to a folder).

## 4. The importer

Files: `scripts/catalog-images/import-images.ts`, `scripts/catalog-images/MANIFEST-SPEC.md`, journal table `catalog_image_imports` (declared in `shared/schema.ts`).

```
validate  --manifest M [--images DIR]
run       --manifest M [--images DIR] --batch pilot-1 [--limit N] [--concurrency 3] [--max-edge PX] [--scan-refs existing|all|none]
sign      --manifest M --out FILE        # direct Mac upload parameters
status    --batch pilot-1
rollback  --batch pilot-1 | --card 12345
add --prod --authorized to target production (refused without both)
```

Per row:
1. Re-read the card's live image.
2. Journal the previous URL.
3. Upload (or verify the Mac upload).
4. Compute the scan vector.
5. In one transaction, swap the URL *only if the image is unchanged*, mark the journal row applied and write the scan reference (see §6).

A concurrent edit is held as `conflict`. Re-runs skip finished rows. An advisory lock prevents parallel runs.

Rollback:
- restores the previous URL only where the imported image is still current;
- refuses when the previous image no longer loads;
- puts scan references back exactly as they were;
- never deletes or overwrites old Cloudinary assets.

Logs: `generated-artifacts/catalog-images/logs/<batch>.jsonl`, plus the journal.

## 4a. Required final step after every successful import batch: rebuild the recognition supplement

Imported images are not recognised by Scan to Add until the supplement (Stage 2) is rebuilt, because the importer only refreshes per-card references that already exist. After **every** successful batch (and after any batch or card rollback):

1. Wait until the batch's `Done:` line shows no failed rows you still intend to retry.
2. `npx tsx scripts/catalog-images/scan-index.ts supplement --prod` (read-only; reuses the importer's saved vectors, so it downloads very little; about 1 minute). Check the printed report: `badNorm` must be 0.
3. `npx tsx scripts/catalog-images/scan-index.ts supplement-install --supplement <build dir from step 2>` (the previous supplement is moved aside automatically).
4. Publish. The new supplement only reaches production with the publish.

Rollback: `scan-index.ts supplement-remove` (frozen Oct 3 index alone) or reinstall a previous build/removed folder from `generated-artifacts/scan-supplement/`; or set `SCAN_INDEX_SUPPLEMENT=off`.

Single-card changes through Image Admin and collector photo approval do **not** need this step: they write their own per-card reference at save time.

## 5. Cloudinary capacity and cost (live usage, 6 Dec 2026)

**What the 77 % means.** The Plus plan gives 225 credits per rolling 30 days. 173.8 are used:

| Usage | Amount | Credits | How it is counted |
|---|---|---|---|
| Bandwidth | 96.1 GB | 89.5 | delivered in the last 30 days |
| Storage | 50.3 GB | 46.8 | everything stored now, counted again every period |
| Transformations | 37.5k | 37.5 | new derived sizes created in the last 30 days |

There is **no separate storage allowance**: the remaining ≈ 51 credits a month are shared by storage, bandwidth and new derived images. That is about 51 GB if spent only on storage.

Trend, 2 Nov – 6 Dec:
- storage grew from 49.0 to 50.2 GB;
- bandwidth runs at about 3 GB/day (range 0.7–7);
- transformations run at 100–3,900 a day.

**Does spreading uploads across months help?**
- *Storage: no.* Stored files are charged every period for as long as they exist. REPLACE also keeps the old file until a cleanup is approved, so replaced images are stored twice in the meantime.
- *Transformations and the one-time scan download: yes.* These are one-time costs and fall in the month they happen. Spreading batches keeps each month under the plan.

**Cost per 10,000 imported images**, with an average stored size of S MB (optimized WebP hosting copies are typically 0.15–0.4 MB):

| Item | Credits |
|---|---|
| Storage | 10 × S per month, ongoing (+ the old file for REPLACE until cleanup, about 2.6) |
| Derived sizes (1–3 per image, created when first viewed) | 10–30, one-time |
| Scan-vector download | 10 × S, one-time. Files ≤ 2 MB are downloaded as stored; larger ones use the 1,600 px copy at 10 credits per 10k |

Example: 50,000 images at 0.25 MB:
- about **+12.5 credits/month ongoing**;
- about 60–160 credits one-time.

At about 15,000 images a month, the one-time part stays within the plan. Exact figures need Claude's file count and total size.

**WebP sources:** fully supported and tested end to end in development. WebP files were uploaded, validated, embedded, delivered as `f_auto` and rolled back.

**Replit resources:**
- 242 GB disk free;
- about 0.11 s of CPU per scan vector;
- 1 card update plus 2–3 journal writes per image;
- no eBay calls; pricing jobs are unaffected.

## 6. Scan to Add (DINO): main index refresh

Today Scan to Add uses two sources of card vectors:
- the packaged index: 90,415 vectors from 3 Oct;
- per-card references: 6,984 rows in production. The server reads all of these from the database **on every scan**.

Production scan time has doubled as those rows grew. Weekly median server time was 1.35 s in late September and is about 2.8 s now; p90 is up to 5.9 s. Adding tens of thousands more rows would make this much worse.

**New approach.** Reference rows are no longer added in bulk; imported images go into the main index instead.

- Importer default `--scan-refs existing`:
  - only cards that *already* have a reference row (or a reviewed bad-image flag) get theirs refreshed, so they never drop out of scanning and the row count never grows;
  - every imported image's vector is also saved locally for reuse in the index refresh.
- `scripts/catalog-images/scan-index.ts`:
  - `build [--prod]`: takes a read-only catalog snapshot. It reuses vectors by image URL from earlier indexes, the importer's saved vectors and valid reference rows, and only downloads and embeds images it has no vector for. If a download fails, the card keeps its previous vector (same card, older photo), so a card never maps to the wrong vector. Re-embedding a random sample must match the reused vectors exactly.
  - `evaluate`: ranks labeled phone photos and test scans against the current index and the new one, and times the search.
  - `check --prod`: confirms every indexed card still exists (otherwise scan startup would fail) and counts the reference rows the new index makes redundant.
  - `install` / `restore`: swap the packaged index files, with an automatic backup. This only reaches production by publishing; the live server is never modified directly.
- Publish check: the exact-count check (90,415) is now a minimum of 85,000.

**Production dry run (read-only, 7 Dec):**
- 97,655 catalog images → 97,080 vectors.
- 96,782 vectors were reused, of which 6,901 came from reference rows; 298 were newly embedded.
- 575 could not be embedded (493 return 404, 82 are corrupt JPEGs), about the same as the 576 the current index already lacks.
- Took 1.3 minutes; vectors valid; sample parity 7e-9.
- `check`: 0 indexed cards missing from the catalog. 6,901 of the 6,984 reference rows become redundant.
- Phone-photo accuracy was unchanged (top-1 14/30 both). Search time went from 172 to 200 ms per scan for 7% more rows, and the index grows from 139 to 149 MB.

**Development test with imported scans** (13 cards, queried as tilted, darkened, recompressed copies):

| Index | Correct card in top 5 | Notes |
|---|---|---|
| Old index | 4 of 13 | ADD cards were not indexed |
| Refreshed index | 13 of 13 | 8 at rank 1; the rest lost only to the other test images of the same fixture |

**Timing, effect and rollback:**
- No temporary misidentification. Between import and publish, replaced cards match on their previous artwork and ADD cards stay unmatched, as today. Cards with reference rows switch at the moment of the swap.
- The refresh runs as a one-off script (about 1.3 min plus about 0.11 s per new image) with no server or database writes. It does not interfere with production jobs.
- Rollback: `restore` puts the previous index back, then publish. Image rollbacks restore reference rows exactly. Development test: 13 images imported and rolled back; every card URL, back, collection, wishlist, XP row and reference vector matched the before snapshot byte for byte.
- Measure scan time before and after with the existing `dev_scan_events.server_ms` telemetry: weekly p50 and p90 before publishing, then 7 days after.
- **Biggest speed gain (needs approval):** after the refreshed index is published, remove the 6,901 redundant reference rows. Each one is an exact duplicate of its new index vector, so results stay identical and the per-scan database read shrinks from about 34 MB to almost nothing.

## 7. Production prerequisites (owner authorization required)

1. **Database (additive only).** `init --prod --authorized` runs:
   ```sql
   CREATE TABLE IF NOT EXISTS catalog_image_imports (id serial PRIMARY KEY, batch_id text NOT NULL, card_id integer NOT NULL,
     master_set_id integer, subset_id integer NOT NULL, card_number text NOT NULL, action text NOT NULL, source_file text NOT NULL,
     source_sha256 text NOT NULL, previous_front_url text, previous_public_id text, new_front_url text, new_public_id text,
     status text NOT NULL, error text, had_scan_reference boolean, scan_reference_written boolean NOT NULL DEFAULT false,
     created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
     applied_at timestamptz, rolled_back_at timestamptz);
   CREATE UNIQUE INDEX IF NOT EXISTS catalog_image_imports_card_sha_idx ON catalog_image_imports (card_id, source_sha256);
   CREATE INDEX IF NOT EXISTS catalog_image_imports_batch_idx ON catalog_image_imports (batch_id);
   ```
   - It creates a new, empty table, so no existing rows are locked or rewritten.
   - Nothing runs at app startup.
   - The table is declared in `shared/schema.ts`, so publishing keeps it.
2. **Publish the grid sizing change** (ready; development build and type check are clean).
   - The resize helpers (`optimizedImageUrl`, grid `SimpleImage`) replace the 1,600 px default with the tile size.
   - Five more screens are now routed through it: wishlist, quick search, scan search results, friend profile and scan home thumbnails.
   - Only imported URLs are affected, so existing images keep their current URLs and cached sizes and need no new transformations.
   - The card detail view keeps the 1,600 px copy so zoomed scans stay sharp.
   - Measured on a real 3024 px scan:

     | Version | Size |
     |---|---|
     | 1,600 px | 739 KB |
     | grid tile (w_200) | 11 KB |
     | 2× DPR 200 px tile | 30 KB |
     | 64 px thumbnail at 2× | 5–7 KB |

     That is about 25–100× less per tile than without the change. The tiles are still requested at 2× the displayed size, so they stay sharp on high-density phone screens.
3. **Index refresh:** after the pilot, run `build --prod`, `check --prod` and `evaluate`, then `install` and publish.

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
- Direct Mac upload needs no new key (signed uploads); only approval to use it.
