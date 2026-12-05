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
Dec 2026 fixes (dev, owner-approved, each revertible alone): fonts self-hosted as WOFF2 (byte-identical to Google's, OFL licences kept); auth start-up no longer waits for the Google helper — Firebase's own resolver with proactive init turned off, warmed after window load on the browsers Firebase would have warmed, and Google/Apple web taps wait at most 10s then show a friendly message.
**Why warm after load:** inserting the helper script before load holds the load event open while Google never answers.
**How to apply:** re-measure with `scripts/dev/load-event-audit.mjs` (hang/slow/auth/verbose); auth regression with `scripts/dev/sign-in-helper-qa.mjs`; pixel checks with `scripts/dev/visual-compare.mjs`. If Firebase is upgraded, confirm the resolver internals still exist (code falls back to default behaviour otherwise, which restores the spinner risk).
