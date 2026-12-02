---
name: App-wide dark theme
description: How the collector-wide dark Command Center theme is applied and kept consistent; admin isolation; input rule change.
---
Collector pages are dark via a remap layer keyed on `html.mcv-collector` (set by AppLayout on non-admin routes), not by rewriting each page.

**Why:** owner approved app-wide dark theme (Dec 2026), including dark inputs, while Admin Tools must stay untouched; ~28 legacy pages use hard-coded light Tailwind classes.

**How to apply:**
- New collector UI with light utility classes (bg-white, text-gray-900, bg-red-50…) → re-run `node scripts/dev/gen-collector-theme.mjs`; it only emits rules for classes in use.
- Intentional light chips need `mcv-keep-light`.
- Admin pages must never get the class; portalled dialogs follow the html class, so admin dialogs stay light.
- The Screenshot tool renders /__dev pages blank; use Playwright against the vite dev server (`/__dev/profile?page=/route`).
