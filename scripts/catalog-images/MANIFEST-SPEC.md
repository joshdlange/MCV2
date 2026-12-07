# Catalog image import — manifest format

One CSV, UTF-8, header row required. Column names are case-insensitive. Keep every value as text
(card numbers such as `007` or `AU-3` must not be reformatted).

| column | required | meaning |
|---|---|---|
| `mcv_card_id` | yes | MCV card ID from `mcv-catalog-cards.csv`. The only key used to find the card. |
| `master_set_id` | yes | Must equal the card's current master set ID (blank only if the catalog shows blank). |
| `subset_id` | yes | Must equal the card's current subset ID. A parallel is its own subset. |
| `card_number` | yes | Must equal the catalog card number exactly. |
| `action` | yes | `ADD` (card has no front image or only the placeholder), `REPLACE` (card has a front image), or `HOLD` (skip). |
| `verification_status` | yes | Only `verified` or `approved` rows are imported. Anything else is rejected. |
| `source_file` | yes | Path of the image relative to the images folder (also recorded in the journal). |
| `sha256` | yes | SHA-256 of the exact file, 64 hex characters. |
| `cloudinary_public_id` | only for direct-to-Cloudinary uploads | Public ID of the already-uploaded original. Must start with `marvel-cards/catalog-standard/`. |
| `file_bytes` | with `cloudinary_public_id` | Size of the uploaded file in bytes. |
| `md5` | with `cloudinary_public_id` | MD5 of the uploaded file (checked against Cloudinary's stored-file ETag). |

Any other columns (notes, confidence, Claude's reasoning) are allowed and ignored.

## Rules enforced by the importer

The importer rejects a row (the card is left unchanged) when any of these is true:
- The card ID, master set, subset or card number differ from the live catalog.
- The card, its subset or its master set is archived or hidden.
- The same card appears in more than one ADD/REPLACE row.
- The same checksum or the same file is mapped to more than one card.
- The file is missing, is not a real JPEG/PNG/WebP/TIFF, does not match its checksum, or has a short edge under 300 px.
- The file is over 20 MB or 25 megapixels. These are the Cloudinary plan limits; to import such a file, `--max-edge` must be used.
- The action does not match the card's current state, for example ADD on a card that already has a real front image.

## Uploading directly from the Mac (optional)

Upload each original with `overwrite: false` to the public ID
`marvel-cards/catalog-standard/<anything unique, e.g. the first 16 characters of the sha256>`.
Do not apply any upload transformation, so the original is stored unchanged. Then fill in
`cloudinary_public_id`, `file_bytes` and `md5`. Use a dedicated Cloudinary API key held only in a local
environment variable on the Mac. Never put a key in the manifest, a file name or a log.
