---
name: Native review policy
description: Native store prompts are the default; trading work follows the mobile update preparation.
---

Use the native Apple/Google review popup as the default automatic review experience.

**Why:** The user explicitly requested returning to the native review popup for the next updates to both mobile stores.

**How to apply:** Keep review requests independent of badge rewards, allow store suppression, and avoid repeat prompting. The latest release requirement supersedes earlier manual-store-link behavior: native sheet only, no web review modal or fallback redirect. Trading is subsequent collaborative work, not authorization to build it during mobile release preparation.

Keeping Score is a fourth authenticated device-session milestone, not a reward for clicking Leave a Review or submitting a review.

**Why:** The owner explicitly confirmed the fourth-session award after discussing review-incentive concerns; supplied artwork is approved for Keeping Score.

**How to apply:** Award independently of plugin availability and OS display. Preserve existing badges and XP calculations; use the normal bronze 10-XP convention for this new badge.

Replit prepares web code only for this release; the owner uses a separate local Mac packaging step for native builds. No publishing without explicit approval.

**Why:** Older store binaries lacked the plugin; the owner reports publishing on November 22, 2026 and believes it was included. Do not assume either presence or absence on current builds.

**How to apply:** Never modify ios/ or android/ during this preparation; guard every native review invocation with both native-platform and plugin-availability checks, silently skipping missing plugins.

Old binaries must not consume the review opportunity. The owner wants the prompt reserved for dedicated collectors, not curious newcomers. Meeting the badge milestone alone should not trigger a request.

**Why:** Remote-URL shells receive new JavaScript before their native plugin arrives. The owner explicitly requires catch-up after upgrading, while Keeping Score remains independent.

**How to apply:** Missing-plugin visits preserve counters but never set a request timestamp. Claim immediately before the guarded native call; duplicate delayed callbacks must share that durable claim. This is a one-time milestone, not a recurring campaign after the 120-day minimum suppression.