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

## Stage 3 shadow results (Dec 10 2026, 49 single-card photos: 30 labelled + 19 owner-confirmed scans)
- border_sig as a parallel tie-break made things WORSE (phone exact 13→9, review 10→9): phone lighting/foil vs scan-style references swamps the border hue. Don't ship it in this form.
- Removing the "user-photo vs catalog-image" direction from DINO scores was a wash (+1/−2). User-photo references at #1 are wrong more often in prod picks (56% vs 71% agreement) but correcting globally doesn't fix it.
- The useful signal is the within-group parallel score gap: gap <0.03 between the top two scored options catches 8/12 wrong-parallel cases; "confident" wrong suggestions drop 12→5 of 23→14. Zero added time.
- Most wrong-parallel labels sit deep in the option list (only 3/12 in the top 3), so parallels are a reference-image problem, not a ranking tweak.
**Why:** avoids re-running the same dead ends. **How to apply:** Stage 3 should start from the parallel-gap "ask which version" rule, benchmarked in shadow.

## Stage 3 follow-up findings (Dec 10 2026)
- Hub references (match every photo) are collector photos in holders/toploaders, dark backgrounds, glare, often chrome. Background trimming and center-cropping do NOT fix it (crop lowers all groups equally); reference preprocessing is fine (re-embed ~0.99).
- Hub penalty (score − α·mean top-10 similarity to collector photos) left exact top-1 unchanged (23/49) at α≤0.5; only lifts label-in-top-10 31→33. Not worth shipping alone.
- Only 213/1,718 collector-photo cards also have a catalog vector; their photo-vs-catalog cosine is median 0.655 (119 below 0.7), so the two "agree" weakly. Best-of-both changed 0/49 benchmark results.
- Family grouping: the 0.85 sibling-cosine rule merges cover variants/other checklist slots that reuse the same painting (Mr. Fantastic #55 + VI68 + WI55 = 49 options). Same-slot-only grouping keeps top-3 at 32/49, shrinks p90 group 49→30 and p90 position 5→3.
- Some references are the wrong picture (e.g. a "Variant Covers Autographs" card showing base art). Bad references cap exact accuracy regardless of ranking.
- Shadow logging (dev_scan_events.shadow) records version gap, top reference kind and best-of-both; read with scripts/scan-shadow-report.ts. Collector response is unchanged.
**How to apply:** exact-card gains come from references (more/better per card) and tighter design grouping, not score tweaks.
