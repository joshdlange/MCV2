---
name: Scan index supplement (Stage 2)
description: How the scan recognition supplement works, its limits, and Cloudinary/catalog quirks found while building it (Dec 2026).
---
- The packaged Oct 3 frozen index is never rebuilt. New/changed card images go into a separate supplement (one vector per distinct image URL, listing every card showing that image). An entry applies to a card only while the card's CURRENT image URL equals the entry URL; valid per-card references win; outdated references never block it.
  **Why:** owner required preserve-the-frozen-index, exact image identity, and no double-counting of shared parallel artwork.
  **How to apply:** after more catalog image imports, rebuild with the scan-index `supplement --prod` command (reuses importer vectors; downloads very little), then `supplement-install`; rollback is `supplement-remove` or env SCAN_INDEX_SUPPLEMENT=off. The supplement is a snapshot: images changed after the build fall back to Stage 1 behaviour until rebuilt.
- Some stored Cloudinary originals (e.g. 2021 SkyBox Metal Universe X-Men) are corrupt JPEGs that sharp/libvips rejects; a fixed derived JPEG of the same asset is used instead.
- All 2023 Upper Deck What If…? images under mcv/sets/ are missing from Cloudinary (never uploaded); 493 live cards show broken images. Owner decides the fix.
- Image Admin and photo approvals write a per-card scan reference at save time, so single-card image changes need no rebuild; only bulk import batches (importer refreshes existing refs only) need a supplement rebuild afterwards.
- Importer vectors (upload bytes) vs the delivered Cloudinary copy: cosine ≈0.97–0.99; top-3 results unchanged in tests, exact rank can shift by one among near-identical parallels.
- When a pending prod restore will change a card's image at publish, a supplement entry can be swapped to the post-restore URL using the importer vector (done for 48146, Dec 10 2026); the previous supplement is kept under generated-artifacts/scan-supplement/removed-*.
- Prod (Dec 10 2026): the "[scan] supplement loaded" startup log line does not show in deployment logs, but ranked results prove the supplement is active (supplement-only cards appear). Check ranking evidence, not the log line.
