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
- Readability check: `node scripts/dev/contrast-audit.mjs` audits text contrast on collector pages (Side Kick + Super Hero, 390/1280). Owner complained repeatedly about yellow-on-yellow; run it after theme or paywall changes. Remaining known hits are the sidebar logo wordmark only.
- Remap selectors must use exact class names; `[class*="bg-amber-5"]` also matches pale `bg-amber-50`.
