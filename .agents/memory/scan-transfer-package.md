---
name: Claude migration tech-transfer package (Scan to Add)
description: What in the Dec 2026 image-migration transfer ZIP is reusable for Scan to Add, and what isn't.
---
- Package: attached_assets/MCV-Scan-to-Add-Transfer_*.zip (Python/numpy + macOS Vision OCR). It contains no images, and the serial n/N regex was never saved.
- Worth reusing on single phone scans:
  - NameMatcher, a fuzzy OCR→checklist name match, small enough to port.
  - The verified Topps Chrome Marvel Comics 2026 print-run table (only /275, /250, /199, /150, /399, /41, /61 are unique).
  - triage.border_sig, a border-ring hue signature, as a parallel tie-break.
  - The "two agreeing independent signals or ask the user" rule.
- Not reusable for single scans: sequence alignment, clustering/order inference, the engine, migration tooling, Apple Vision OCR, and the paid AI reviewer passes.
- Don't replace DINO with features.py (HOG); it proves the same artwork, never the parallel.
- Benchmark source: REPLACE rows with SAME_ART_*/A categories have existing_front_image_url, an independent image of the same card. It leaks while the frozen index still holds those old vectors, so mask them or wait for the index refresh.
- tesseract.js 7 (server) failed as a Stage 3 signal (Dec 10 2026): 2/40 serials right vs Apple Vision, 5/40 wrong; 3/30 phone-photo names. On-device OCR is the realistic path.
**Why:** owner paid for this work and wants reuse, not reinvention.
