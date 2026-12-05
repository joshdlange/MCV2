---
name: Load event / third-party single points of failure
description: Findings from the Dec 2026 "window load never fires" audit — which external hosts can stall load, rendering, auth or screenshots.
---
Measured normally: DOMContentLoaded/load fire in ~0.3–0.9s (prod signed-out, dev signed-in, phone/desktop, cold/warm); app usable ~1–1.5s. The app itself never waits on window load.

Black-holed (never-answering) hosts, tested by routing them to hang:
- fonts.googleapis.com (index.html link + index.css @import): load never fires AND the app never starts (module script waits on the stylesheet) → blank page.
- fonts.gstatic.com: load fires, but Playwright-style screenshots time out forever (they wait for document.fonts.ready).
- apis.google.com on mobile/Safari/iOS UAs: Firebase getAuth proactively awaits the gapi auth iframe before auth state resolves → endless spinner (desktop Chrome unaffected). Native apps load the live site, so they share this.
- firebaseapp.com, res.cloudinary.com: no effect on load or render.
**Why:** an external AI browser reported "load never fires, screenshots time out"; the likely cause is its network blocking Google hosts, not an app defect, but these are real hard dependencies.
**How to apply:** re-measure with `scripts/dev/load-event-audit.mjs` (supports hang/slow/auth/verbose). Fix ideas awaiting approval: self-host fonts, and a timeout/fallback around auth init on mobile.
