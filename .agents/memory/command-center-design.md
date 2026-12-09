---
name: Command Center dashboard design
description: Owner-approved Dashboard 2.0 visual direction and constraints for reusing it on other pages.
---
Dashboard 2.0 follows the owner's approved mockups: angular chamfered panels, comic red-slash headings, hex icons, a gold collector panel, and colour-coded stats (red Cards, cyan Value USD, pink Wishlist, violet Powers).
**Why:** the owner supplied the spec and mockups and wants the look to spread to other pages later, not now.
**How to apply:** opt pages in with `.cc-root` + docs/command-center-design.md. Superseded Dec 2026: the owner approved dark headers and dark inputs on all collector pages (see app-wide-dark-theme.md); admin stays light. The power-up replays on every navigation to the dashboard (owner revised the once-per-session rule) but never on refetch; ambient loops are limited to mission sweep, XP glint and shield breathing, gated by visibility. Owner wants less texture and premium depth, not more decoration. No count-ups. The owner reviews before any publish. The "Vault is updating" splash redesign is wanted later, as a separate request.

Collector Profile 2.0 (Dec 2026) adopted the look on /collectors/:username.
Preview grids must show complete rows (columns × rows from measured container width), never padded or duplicated items.
**Why:** the owner's spec flagged uneven last rows on previews as a defect.
**How to apply:** any new preview strip uses usePreviewGrid; full lists don't. The Screenshot tool renders /__dev harnesses blank — use playwright-core + /repl/tools/bin/chromium against a vite dev server on 5173.

Profile refinement (Dec 2026): owner wants Overview as a short highlight reel — phone card previews 3 across (2 at <~360px), owner Edit Profile lives on the cover beside Edit Cover, empty preview sections are one-line notes.
**Why:** owner said the 2-column mobile Overview and tall empty states made the profile too long.
**How to apply:** catalog "no image" = null URL or the card-placeholder_ysozlo URL (that Cloudinary file 404s); show the app logo fallback, never generated art. The vite harness on 5173 doesn't serve /uploads — route it to 5000 in playwright.

## Social Hub / notifications (Dec 2026)
- Social Hub URL is the source of truth (`tab`, `user`); bare `/social` must keep defaulting to Powers (owner rule).
- Fixed-position layers (phone conversation) break inside `clip-path` panels or transformed ancestors — keep them outside, and keep tab animations opacity-only.
- Notification panel lives in a body portal; opening must never auto-mark read.
**Why:** both bugs (cut-off phone chat, clipped dropdown) came from ancestor clipping/positioning.

## Dashboard audit (Dec 9 2026)
- MissionCard also hosts useNativeReview (native review prompt + returning-collector milestone badge). Any mission shrink/removal must keep that hook mounted on the dashboard.
- Dashboard click tracking now exists (see dashboard-analytics.md). Replit-hosted analytics had zero events as of Dec 9 2026 (not enabled).

## Dashboard hierarchy (owner request, Dec 9 2026)
- Order: welcome/search → Collector Progress (focal) → Snapshot → Continue Building → compact Today's Mission → Trending → Recent. Mission skyline art removed; per-variant emblem instead.
- Dashboard-only tweaks are scoped under `.cc-dash` so profile/Social Hub (shared cc-* classes) don't change.
- Analytics events carry a layout version; bump it whenever the dashboard layout changes.
**Why:** owner wanted progression first and less visual competition; layout tag lets engagement be compared before/after.
- Running a second vite on 5173 re-adds `exposeLocalhost = true` to .replit; remove it afterwards.
