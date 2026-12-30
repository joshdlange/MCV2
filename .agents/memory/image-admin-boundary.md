---
name: Image Admin boundary
description: Security and accounting invariants for restricted card-image editors.
---

Card image URL replacements must go through the dedicated Image Admin workflow. The server normally downloads bytes itself using a validated, pinned public destination, re-hosts them to Cloudinary, then atomically updates the card and writes one audit event. Generic metadata-write routes must not accept image fields. For new imports the narrow exception is verified HTTPS `img.comc.com/i/` URLs: COMC blocks application-server downloads, so these use Cloudinary remote fetch after public-host validation.

**Why:** Passing arbitrary URLs directly to a remote fetcher allows redirect/DNS SSRF gaps, and alternative write paths can leave external URLs behind or bypass per-editor counters. COMC's Cloudflare policy makes the allowlisted exception necessary. Successful operations must remain recoverable, attributable, and all-or-nothing.

**How to apply:** Any new UI or API that replaces card images must reuse this workflow, preserve optimistic concurrency and old Cloudinary assets, and derive distinct-card/total-operation counters only from committed image-update audit events. Custom pinned DNS lookup callbacks must support Node's `options.all` array response form or production requests fail with an undefined IP.

Historical activity must be described as images **updated**, not newly added images. Count each recorded front/back side separately from edit operations and distinct cards.

**Why:** The existing historical audit records do not retain whether a side was previously missing, so new additions cannot be separated reliably from replacements. Do not infer historical additions from the card's current image.

**How to apply:** Keep this distinction in reports and comparisons; unknown side information is an explicit coverage gap, not an assumed single image.

Centralize user permissions and individual activity in Manage Users, including Image Admins and trusted uploaders.

**Why:** The owner wants one user backend, not separate user lists above operational tools.

**How to apply:** Keep approvals focused on submissions, automation on image jobs and individual access controls in user details.

2016 Masterpieces Silver Spectrum Autograph and Red Spectrum Foil must use manually approved images, not automatic search results. The owner authorized clearing their existing images: Silver retains supplied Fin Fang Foom #3 and Werewolf By Night #4; Red retains supplied Werewolf By Night #4 and Jean Grey #75.

**Why:** The owner reported incorrect images and explicitly approved preventing automated searches from repopulating the cleared subset.

**How to apply:** Preserve these subsets' manual-only policy in any future image-search or bulk-fill implementation; do not apply this clearing authorization to What If... or other parallels.

The owner also permits reuse of verified internal Cloudinary artwork already published in the active catalog, not arbitrary same-host URLs. **Why:** Avoid a duplicate original while retaining approval and recovery guarantees. **How to apply:** Confirm the exact asset and version, retain the same audited edit boundary, and never treat a reused asset as disposable after a failed edit.
