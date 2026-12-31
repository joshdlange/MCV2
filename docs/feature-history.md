# Feature History & Implementation Details

Detailed implementation notes moved out of `replit.md` (July 2026) to keep it lean.
Nothing here was deleted — these are the full original entries. When working on one
of these areas, read the relevant entry below.

### Manage Users — December 28, 2026 (development, not published)

Account lists share one directory and user drawer. `/admin/users?view=billing` accepts a billing `status` (paying totals include scheduled cancellations); `view=followed` shows follower rankings, and `view=audit` shows the manually requested RevenueCat check. Opening the audit view does not start a scan or fix. Reports retain summary metrics and event records. Trusted upload controls and Image Admin access/history live in the drawer, not above operational tools. Stripe invoices are read only on the selected user's Payments tab in a deployed build. No new schema changes.

### Contextual Card Details — December 28, 2026 (development, not published)

Mobile and touch tablet layouts now use adjacent artwork and an inline position count; desktop keeps arrows. Preview artwork comes from loaded rows or cached cards only. Focused browser simulations covered both layouts, not installed devices.

Follow the displayed list, never adjacent catalog IDs. The Aura dialog pins the opening order, skips removed neighbors, and uses the existing detail cache for slim rows. General search extends one page at a time with the existing within-page sort; value lists reuse their infinite query. Public shares use only the read-only share payload. Market Trends links out; isolated feed and Intel cards have no artificial neighbors. No migration or native change. Browser fixtures passed; installed iOS/Android gestures and hardware Back remain unverified. Owner acceptance and publication pending.

### Annual SUPER_HERO — December 28, 2026 (development, not published)

Web-only interval selection on `/subscribe` and shared upgrades. Account Settings → Billing reads Stripe live. Only the existing $5 monthly and $50 yearly prices on the same product are accepted. Monthly-only promotion entry; no changes to Apple or RevenueCat products. The account's existing SUPER_HERO entitlement covers all devices. Stripe schedules attached to the original subscription preserve monthly coverage up to renewal. Only release a matching MCV schedule, never cancel the subscription to undo the switch. A conflicting schedule, ambiguous provider evidence, nonstandard terms or promotional invoice requires review. No new schema, jobs or migrations.

Phone preview `/__dev/billing` is an isolated local UI simulation removed from production. Live Stripe price reads verified; schedule and payment operations simulated, not Stripe test-clock or installed-device verification. Before release confirm the deployed integration can verify Apple coverage and read/write Stripe subscription schedules. Publish only with owner approval. `MCV_ANNUAL_ENABLED=false` stops new annual checkout and scheduling without revoking coverage, undo, or existing provider schedules. Prefer that to reverting billing management; outstanding Stripe-hosted sessions and scheduled changes are not voided by the flag. Subscription Truth uses Stripe's current interval for normalized gross list prices, not receipts.

## Upcoming Sets Tracker
Manages and displays upcoming Marvel card set releases with URL import, OpenGraph scraping, image caching, countdown timers, RSS auto-sync from Cardboard Connection (weekly, Mon 5 AM CT), auto-expire of released sets (daily 6 AM CT), seed data on startup, and admin manual trigger buttons. Uses `fast-xml-parser` for RSS parsing. Service: `server/services/upcomingSetsSync.ts`. sourceUrl is internal-only (stripped from public API). Admin inline edit button on public page for quick updates. Interest tracking via `upcoming_set_interests` table — on set launch, system messages sent to interested users from "Marvelous Card Vault" system account (auto-created, email: system@marvelcardvault.com).

## Email Integration (July 2026)
Resend is the primary provider for all outbound app email:
- **Resend** (`RESEND_API_KEY`, from `no-reply@marvelcardvault.com`): ALL transactional and marketing email — welcome, password reset, badge unlocked, trade notifications, card image approved/rejected, monthly nudges/digest, coupon blasts, admin notification emails, admin campaigns. Centralized in `server/services/emailService.ts`: `sendEmail(to, subject, html, template?, jobName?)` is the general interface (delegates to `sendResendEmail`); `sendResendEmail(options)` is the low-level call; `sendPasswordResetEmail({to, resetUrl})` handles reset emails. `server/email.ts` is a thin wrapper used by direct `routes.ts` call sites — also routes through Resend. Password reset flow: client `resetPassword()` → public `POST /api/auth/forgot-password` → Firebase Admin `generatePasswordResetLink` (token/expiry handled by Firebase) → branded `passwordResetTemplate` sent via Resend. Anti-enumeration: unknown emails get the same generic success response. Sends are logged to `email_logs`.
- **Brevo**: `server/contactsSync.ts` (`syncFirebaseUsersToBrevo`) — Brevo Contacts REST API for contact-list management only. Not email sending. Admin endpoint: `POST /api/admin/sync-contacts`. BREVO_SMTP_USER/BREVO_SMTP_KEY secrets no longer needed for email sending.
- Admin email endpoints (all admin-only): `POST /api/test-email` (general test, via Resend), `POST /api/admin/test-resend-email` (explicit Resend test). `POST /api/test-email` was previously unauthenticated — fixed July 2026.

## Migration Console
Admin-only tool for safely migrating cards between sets with preview, conflict detection, transaction-wrapped operations, and audit logging.

## Canonical Taxonomy & Legacy Archive
System for defining canonical sets, archiving legacy sets (soft delete), and filtering public API results.

## Large Import Handling
Pagination for card listing endpoints, optimized database indexes, and a bulk card import endpoint with batch processing and resumable imports.

## "Still Populating" Section
Displays canonical master sets without cards yet in the browse section, showing "Coming Soon" badges.

## Card Data Cleanup
Multi-phase normalization for card names, serial numbers, and deduplication of cards, with safe migration of user collections.

## Search Functionality
Enhanced `searchCardSets()` with increased limits and frontend pagination for large result sets.

## Admin User Management
Backend route for updating user details, including lifetime SUPER_HERO grants.

## Nightly Pricing Backfill (July 2026)
Cron at 3 AM CT prices cards that have a front image but NO card_price_cache row — up to 1,000 cards/night, paced 10s apart, hard budget of 3,500 actual eBay API calls per run (each card can trigger multiple query variations; total stays under the ~5,000/day eBay quota alongside the 70/hr baseline limiter). Postgres advisory lock prevents duplicate runs across autoscale instances. Errored cards get a -1 cache row so they aren't retried forever. `runNightlyPricingBackfill()` / `startNightlyPricingBackfillCron()` in `server/ebay-pricing.ts`, wired at startup in `server/index.ts`. Old `startBackgroundPricingFetch` remains disabled.

## Nightly COMC → Cloudinary Image Migration (July 2026)
Cron at 1:30 AM CT copies COMC-hotlinked card images (~10.8k) into Cloudinary (folder `marvel-cards/comc-migration`, public_id `card_{id}_{side}`, overwrite/idempotent) and swaps front/back URLs only after successful upload. Server downloads COMC image directly (Cloudinary's fetch proxy gets 401 from COMC) then uploads the buffer. Up to 450 cards/night at 4s pacing, random order (bad URLs can't block queue), 30s download / 60s upload timeouts, 80-min run cutoff (never overlaps 3 AM pricing backfill), 25-consecutive-failure circuit breaker, in-memory skip set for failed ids, pg advisory lock for autoscale safety. `runImageMigrationBatch()` / `startImageMigrationCron()` / `getImageMigrationStatus()` in `server/services/imageMigration.ts`, wired at startup in `server/index.ts`. Admin: `POST /api/admin/run-image-migration` (optional maxCards 1–1000), `GET /api/admin/image-migration-status`.

## Trending Cards
Insert cards only, no repeats for 30+ days. Deterministic seeded shuffle of 34k+ insert cards; each day picks a unique slice of 10. Master set diversity enforced via round-robin.

## Upgrade Flow
Comprehensive audit and fixes for the subscription upgrade process, including client-side checks, 403 error handling, and a dedicated `/subscribe` page.

## iOS App Store Compliance
RevenueCat (`@revenuecat/purchases-capacitor` v12) is the active iOS billing layer. Product ID: `MCV_Apple_Superhero`, entitlement: `super_hero`. RC initializes on app startup (`App.tsx`), fetches offerings, and presents StoreKit sheet on purchase tap. After purchase/restore, client calls `POST /api/revenuecat/activate` to update user plan to SUPER_HERO. Old custom StoreKit (`cordova-plugin-purchase`) code is preserved in `appleIAP.ts` but gated behind `APPLE_IAP_ENABLED = false`. RC controlled via `REVENUECAT_ENABLED = true` in `revenueCat.ts`. iOS API key: `VITE_REVENUECAT_IOS_API_KEY` env var. Android still uses Stripe via external browser. Sign in with Apple added for Guideline 4.8 compliance. Account deletion for Guideline 5.1.1(v). Subscription disclosure block (price, terms, privacy links) shown on all iOS upgrade modal paths.

## Android Hardware Back Button
`useBackButton` hook (native Android only) handles hardware back: page-registered handlers (scan stage machine, mobile menu drawer) → close open Radix overlay via Escape dispatch → double-press-to-exit on Dashboard root → in-app history back. Pages with internal wizard state register via `useHardwareBackHandler` from `@/hooks/useBackButton`. **IMPORTANT for Android releases**: `npx cap update android` (or `cap sync`) MUST be run before every Android build — the Capacitor 8 CLI requires Node ≥22, so run it via `nix-shell -p nodejs_22 --run "node_modules/.bin/cap update android"`. If skipped, `android/app/src/main/assets/capacitor.plugins.json` goes stale and native plugins (App, RevenueCat, social login) silently ship missing from the AAB.

## Marketplace & eBay Affiliate
Marketplace functionality is feature-flagged. Integrated eBay affiliate links for "Buy on eBay" buttons, with dynamic query generation and customizable affiliate parameters.

## Marketplace Fulfillment System
Seller payout workflow including earnings tracking, payout account management, payout requests, admin approval, and fee calculations.

## PC Binders
User-created custom binders (`pc_binders` + `pc_binder_cards` tables) with name, optional description, and category (Character/Artist/Theme/Chase List/Other). Hold owned AND unowned cards — owned render normal with green "Owned" badge, unowned grayscale with amber "Chasing" badge. Progress = owned/total. Never mutates user_collections. Caps: 50 binders/user, 500 cards/binder (no pagination). Routes: `/pc-binders` list + `/pc-binders/:id` detail; sidebar nav "PC Binders" (BookOpen icon, gold "NEW" badge). API under `/api/pc-binders`, all owner-scoped. **SUPER_HERO-only (July 2026)**: `requirePcBinderAccess` middleware on all 12 `/api/pc-binders` routes (403 code `SUPER_HERO_REQUIRED`, admin bypass); public token-based shared-binder view stays open. Side Kick users see an upsell page at `/pc-binders` (explains feature + Super Hero perks incl. Trade Block/Marketplace "coming soon") with UpgradeModal (trigger `pc_binders`); `/pc-binders/:id` redirects them to `/pc-binders`. UpgradeModal now accepts optional `title`/`description`/`features` props (features support `comingSoon` flag); defaults preserve the original limit-reached content.

## User Blocking System
Full block/unblock functionality with enforcement across all social features (friend requests, messaging, profile viewing, collection/wishlist access, user search). Block button on user profiles with confirmation dialog. Blocked users list in profile Privacy tab for management. Blocking auto-removes friendships.

## How Users Found Us
`/admin/analytics` section (between Conversion Funnel and iOS Subscription Health) charting `users.heard_about` from onboarding. `GET /api/admin/heard-about-stats` (admin-only) groups raw answers in SQL, then normalizes free-typed "Other" text into buckets in JS (AI Chatbot, App Store, Search Engine, Social Media, Reddit/Forum, Friend Recommendation, YouTube/Streamer, Not Answered, Other) — normalization rules live in the route handler.

## Conversion Funnel Analytics
Admin page at `/admin/analytics` shows 5-stage funnel (Signup → Added Card → Returning User → Upgraded → Cancelled) with bar chart, conversion rates, and churn rate. `analyticsEvents` table tracks upgrade modal impressions, clicks, and dismissals with platform and trigger breakdown. Upgrade modal fires `upgrade_modal_shown`, `upgrade_clicked`, `upgrade_dismissed` events via `POST /api/analytics/event`. All UpgradeModal callers pass `trigger` prop (sidebar, profile, marketplace, limit_reached, card_limit_warning).

## Admin Area Reorganization (July 2026)
Admin dashboard (`client/src/pages/admin/dashboard.tsx`) is registry-driven: `ADMIN_SECTIONS` array with per-tool metadata (title, description, href, status badges: Active/Legacy/Advanced/Dangerous/Needs Review/Coming Soon, warning text) rendered in 7 sections — Users, Cards & Sets, Images, Notifications, APIs & Integrations, Data & Migrations, Advanced/Legacy Tools. New pages: `/admin/notifications` (Resend test email, Brevo contact sync with confirm, legacy campaign history moved from automation page) and `/admin/legacy-tools` (old SchedulerManager, PriceChartingImporter, payouts link). `/admin/automation` is now Images-only ("Image Automation"): COMC→Cloudinary migration status panel + manual 50-card batch trigger (confirm-gated) + BulkImageUpdater. RC-audit panel now lives only in `/admin/analytics` (duplicate removed from automation). Dead pages archived to `attic/admin-legacy/` (old `pages/admin.tsx`, `pages/admin/card-editor.tsx`). No backend routes were removed.

## Trusted Uploaders & Bulk Image Approval (July 2026)
`users.trusted_uploader` boolean (added via idempotent startup ALTER in `server/index.ts` — db:push is blocked by legacy dupes). Trusted users' image uploads auto-approve (skip queue) in both `POST /api/cards/:cardId/upload` and `POST /api/cards/:cardId/submit-scan-image` (`skipsQueue = isAdmin || trustedUploader`). Admin routes: `GET /api/admin/trusted-uploaders`, `POST /api/admin/trusted-uploaders` {identifier(username/email)|userId, trusted}, `POST /api/admin/pending-images/bulk-approve` {ids[] max 100} (reuses single-approve logic incl. contributor badge). Admin UI on `/admin/image-approvals`: Trusted Uploaders panel (add/remove with confirm) + per-card checkboxes, select-all, confirm-gated "Approve Selected". Security: `PUT /api/users/:id` now uses a self-service field allowlist — privileged fields (isAdmin, trustedUploader, plan, subscription/stripe fields) cannot be set through it.

## Drive Image Sync v1 — Dry-Run Only (July 2026)
Admin-only, read-only Google Drive scan that maps a Drive hierarchy (Root → Main Set → Subset → Card Number → 2 images) to mainSets/cardSets/cards via strict normalized matching (no fuzzy). NO imports, NO Cloudinary, NO DB writes, NO scheduling in v1. Service: `server/services/driveImageSync.ts` (service-account JWT via crypto.sign, drive.readonly scope, 6000-listing cap, 8-way concurrent card-folder listing, front/back filename inference, container/wrapper folder detection, duplicate file-id & duplicate card-match tracking). Secrets: `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_DRIVE_ROOT_FOLDER_ID`. Routes: `POST /api/admin/drive-sync/dry-run`, `GET /api/admin/drive-sync/last-report` (both admin-only). TEMP dev-only boot trigger in `server/index.ts` (flag files `/tmp/run_drive_dryrun`, `/tmp/run_drive_cleanup`, NODE_ENV=development only, prod-inert) — remove after v1 review. First scan (July 17, 2026): 1030 card folders, 949 matched, 81 unmatched, 0 duplicates. Cleanup report: `buildDriveCleanupReport()` (same service) derives 4 admin tables from the last dry-run (unmatched + token-similarity DB candidates [suggestions only, never auto-mapped], ambiguous front/back with filename-marker-first proposals, wrong image counts, structure oddities); route `GET /api/admin/drive-sync/cleanup-report` (admin-only, read-only). CSV exports in `exports/drive-cleanup-*.csv`.

## Drive Image Sync v2 — Real Import (July 2026)
`runDriveImageImport({maxFolders?, overwrite?})` in `server/services/driveImageSync.ts`. Always runs a fresh read-only scan first, then imports ONLY folders passing every gate: exact card match, exactly 2 images, no nested/non-image files, front/back resolved by the approved marked-file-wins rule (one file marked FRONT/BACK → unmarked file is the opposite side; sort order never used), no duplicate Drive file ids, no duplicate card targets. Skips cards that already have an image on that side unless `overwrite:true` (default off). Downloads via Drive `alt=media`, uploads to Cloudinary folder `marvel-cards/drive-sync` (`card_{id}_{side}`), card URL + `drive_image_imports` ledger row commit in one transaction only after confirmed upload. Ledger table `drive_image_imports` (created via idempotent startup CREATE TABLE in `server/index.ts`) makes reruns idempotent — unchanged Drive file ids are skipped. Advisory lock + 400ms pacing. Routes (admin-only): `POST /api/admin/drive-sync/import` (requires body `{"confirm":"IMPORT"}`, optional `maxFolders` 1–2000, `overwrite`; returns 202, runs in background) and `GET /api/admin/drive-sync/import-report` (poll progress/result). Never creates cards, never touches user collections, never modifies Drive. Verified July 17, 2026: 5-folder test → 10 images uploaded, 5 cards updated; rerun → all 10 skipped as already-imported. Admin UI: "Drive Image Sync" section on `/admin/automation` — latest dry-run summary stats (incl. Already Imported count from ledger via `GET /api/admin/drive-sync/last-report?summary=1`, which strips large detail arrays), Run Dry Run button, confirm-gated Run Import (must type IMPORT in dialog; overwrite/maxFolders not exposed in UI), 5s polling of import-report while running, last-batch results + failure list.

## AU Duplicate Card Cleanup (July 2026)
One-time import artifact left ~1,297 cards with "AU"-suffixed names (e.g. "WolverineAU,") duplicating a base card with same set + card_number across 30 autograph subsets. Fix is a ONE-TIME STARTUP CLEANUP (no admin UI/routes by user request): `runAuDuplicateCleanup()` in `server/services/auDuplicateCleanup.ts`, invoked at startup in `routes.ts` (near the other one-time seeds). Single transaction + pg advisory lock, remaps user_collections/user_wishlists/pc_binder_cards (unique-index-safe)/listings/migration_log_cards/scan refs to base card, drops pending images + price cache rows, deletes AU cards; idempotent (rerun = zeros), lone AU-named cards without a twin never touched. Logs to admin_audit_logs (action_type `au_duplicate_cleanup`) only when it deletes something. Runs in prod on first boot after publish — the startup block can be removed once the audit-log entry exists.

## Monthly Email
Updated `weeklyDigestTemplate` to include iOS App Store section (https://apps.apple.com/us/app/marvelous-card-vault/id6759801987) with download CTA button.

## Performance Optimizations (Mar 3, 2026)
- Removed verbose auth middleware logging (JWT tokens were logged on every request — security + perf issue)
- Moved `recordUserLogin` from auth middleware (every request) to auth/sync endpoint (once per login)
- Optimized trending cards query: replaced correlated subqueries with JOIN approach (2046ms → 327ms)
- Added 30s user stats cache with invalidation on collection/wishlist changes (1513ms → 198ms, cached: <1ms)
- Silenced cache cleanup and image processing spam logs
- Raised slow query warning threshold from 100ms to 500ms (appropriate for 194k card dataset)

## Vault Covers (earned profile banners) — Dec 2026

One earned cover per Collector Level through 30, never subscription-gated. Dec 29, 2026 (development, not published): 8 additional free designs require no card. The separate 13-design SUPER_HERO pack can be previewed by everyone but saving and public display require the owner’s SUPER_HERO plan. On downgrade, the original red banner displays without erasing the saved preference. Neither group affects level counts, XP or notifications.

- **Registry:** `shared/vaultCovers.ts` (id, name, description, level, order, active, focal). Server validation and gallery both read it.
- **Artwork:** `client/src/assets/vault-covers/<id>.webp` (≈1800px wide banner) + `<id>-thumb.webp` (480×160 gallery thumb). Bundled by Vite with hashed, long-cacheable URLs; shared by every collector.
- **DB:** `users.vault_cover_id` (null = original red), `vault_covers_announced_at`, `vault_covers_seen_at`, `vault_cover_notified_level`; table `user_vault_cover_unlocks` (unique user_id+cover_id). Created by idempotent startup SQL in `server/index.ts` and declared in `shared/schema.ts`.
- **Unlocked =** recorded unlocks ∪ covers at/below current level. Rows are never deleted (except account deletion), so covers survive XP drops.
- **Notifications:** `handleVaultCoverLevelUp` runs after card adds; it atomically advances `vault_cover_notified_level` and sends one consolidated in-app notification (`vault_cover_unlocked`). A null baseline is set silently, so existing collectors get no launch backlog.
- **Launch announcement:** `VaultCoversAnnouncement` (mounted in App.tsx) — once per eligible account per release (first gallery request records a shared cutoff in startup_migrations; no bulk reset), skipped on scan/checkout/auth/admin routes and while another dialog is open.
- **Color covers:** registry entries with a CSS `swatch` and `unlock: "first_card"` (no artwork). They unlock for every collector once they have at least one collection card; on that check they are recorded as unlock rows, so they stay unlocked. They appear as a separate "Color Covers" group and are excluded from the unlocked/total counts and from "Next unlock". No notification is sent.
- **API:** `GET /api/vault-covers`, `PUT /api/vault-covers/selection`, `POST /api/vault-covers/{seen|announced}`.
- **Tests:** `npm run test:vault-covers`.

### Adding a new cover
1. Export the artwork as `<new-id>.webp` (~1800px wide, ~3:1) and `<new-id>-thumb.webp` (480×160) into `client/src/assets/vault-covers/`. (Any PNG/JPEG can be converted with the Python PIL snippet: resize, `save(..., "WEBP", quality=80)`.)
2. Append an entry to `VAULT_COVERS` in `shared/vaultCovers.ts`: `{ id: "new-id", name, description, level: 16, active: true }` (optional `order`, `focal: "50% 40%"`).
3. Publish. Collectors already at that level qualify immediately; collectors who reach it later get one in-app notification.
- IDs are permanent: never rename or reuse. To retire a cover set `active: false` — unlock history is kept and anyone using it falls back to the original red banner.

## Background job reliability & pricing repairs — Dec 2026
- Scheduled jobs (nightly eBay backfill, Stripe recovery, account-deletion retry) run through `server/jobs/exclusiveJob.ts`: Postgres session advisory lock on a dedicated connection (cross-instance), in-process marker cleared in `finally` (stale after a max age), unlock + release always, connection destroyed if unlock fails, secret-free diagnostics (pool counts, elapsed, error code) on connect failures.
- Root cause of the Nov 26, 2026 backfill stall: flag set before `pool.connect()` outside try/finally.
- SoldGraph app limits 1,500/rolling 30 days and 50/day (env-overridable). `soldgraph_request_budget` gained `charged`, `outcome`, `user_id` (additive startup ALTER).
- `/api/ebay-api-status` is admin-only (`server/ebay-api-status-route.ts`).
- Market Trends shows active-listing asking prices only; no random/synthetic movement; trend chart uses stored `market_trends` snapshots in the date range only.
- SoldGraph tables (`soldgraph_*`, `market_refresh_usage`) are declared in `shared/schema.ts` matching the live tables and constraint names; publish applies the 3 additive columns. Boot also runs the idempotent, advisory-locked SoldGraph schema check (skips DDL when nothing is missing).
- Exclusive jobs heartbeat their lock connection; on loss `ctx.signal` aborts (backfill stops with `lock_lost`).
- Market Trends snapshots: the 6 AM snapshot cron lives in `background-scheduler.ts`, which is only instantiated when an admin opens the scheduler routes, so stored snapshots are sporadic (last 2026-04-20).
- PC Binder whole-subset additions: Browse Cards subset header "Add to PC Binder" and the binder Add Cards window's "Add Entire Subset" tab both use `GET /api/pc-binders/subset-preview` and `POST /api/pc-binders/:id/cards/subset` (`server/pcBinderSubsetRoutes.ts`, `server/services/pcBinderSubset.ts`). Modes all/owned/missing; binder row locked FOR UPDATE; checklist-ordered INSERT…SELECT with ON CONFLICT DO NOTHING; 500-card cap respected; only pc_binder_cards is written. The preview route must stay registered before `/api/pc-binders/:id`.

## eBay asking-price accuracy (v2) — Dec 2026 (dev only, not yet published)
- eBay active-listing valuation now: at most 2 Browse queries per card, strict identity matching (card number prefixes/suffixes, serial denominators, sibling parallels), exclusions for lots/breaks/sealed/reprints/digital/graded/damaged/autograph/plate mismatches, de-duplication by item ID, USD-only, no $1–$500 cap.
- Value = median of matching fixed-price asking prices (no 0.85 discount). 3+ listings = asking-price estimate; 1–2 or a wide spread (p75/p25 > 4) = limited; 0 = keep the previous cached value.
- `card_price_cache.method`/`confidence` columns mark new rows (`ebay_active_median_v2`); NULL method = legacy value, labelled "Older asking-price estimate".
- UI wording via `client/src/lib/pricingLabels.ts`: listings are never called sales; USD shown.
- Logic: `server/pricing/ebay-active-matching.ts`; tests `server/tests/ebay-active-*.test.ts` (in `test:reliability`); cohort replay `scripts/ebay-pricing-cohort.mts`.

## Owned-card-first nightly pricing — Dec 2026 (dev only, not yet published)
- Nightly 3 AM CT run (same cron, same exclusive-job lock) now picks cards by priority tier: P1 owner-invalidated or review-flagged values; P2 owned with no usable value; P3 owned with legacy-method value; P4 owned current-method value older than 30 days; P5 wishlist/recently requested; P6 catalog. Each tier has a guaranteed share, unused share flows down; within a tier, popularity (capped) and round-robin per collector so one big collection can't fill the night.
- Images are no longer required. Cards missing name, a 1960–2100 year or a set are skipped and recorded (retry after 90 days).
- Retry state per card (`card_pricing_state`): no-match backoff 7/30/90 days; provider errors retry after 24h without counting as no-match; quota exhaustion stops the run and leaves the card untouched.
- Invalidation (`card_price_invalidations`): owner-approved only, via admin POST. Copies the full old row, sets value 0 / confidence `invalidated` (shown as unavailable, excluded from totals), queues the card P1; a later valid estimate restores it and stamps `restored_at`. Never automatic.
- Run history in `pricing_nightly_runs`; admin status card on Legacy Tools (`GET /api/admin/pricing/nightly-status`).
- Tunable with `PRICING_*` env vars (card limit 2,500, call budget 3,000, delay 5s, refresh 30/60/90 days, backoff, tier shares). Budget counts reservations, including fallback searches.
- Tests: `server/tests/nightly-pricing-priority.test.ts` (in `test:reliability`).

## Market Trends restoration & eBay affiliate links — Dec 2026 (dev only, not yet published)
- **What it measures**: one daily sample of the newest ~200 USD "Marvel trading card" listings on eBay (Browse API, category 183050). Stored as median, 25th/75th percentile, mean and listing count. These are ASKING prices of different cards each day — a sampled statistic, not a market index and never sales. SoldGraph/CompsAPI data is never mixed in.
- **Scheduler** (`server/market-trends-snapshot.ts`): started from `server/index.ts` at startup; cron 6 AM `America/Chicago` (DST-safe), keyed by Central date. `runExclusiveJob('market-trends-snapshot')` + `UNIQUE(date)` + `ON CONFLICT DO NOTHING` prevent duplicates across Autoscale instances. Catch-up: 3 min after a production boot and on `GET /api/market-trends` (throttled to once per 10 min) when today's snapshot is missing after 6 AM. Live snapshots run only in production (dev opt-in: `MARKET_TRENDS_SNAPSHOTS_IN_DEV=true`). The old `background-scheduler.ts` job (6 AM Eastern, only started when an admin opened the scheduler page) was removed.
- **API usage**: ≤1 Browse call per snapshot (0 when a live page sample under 15 min old is reused) → ≤31/month. Reserved through `reserveBrowseRequest`, so the 1,000-call reserve and the daily budget apply; a refusal is recorded as `skipped: ebay_quota_reserve` and nothing is estimated. The live page itself makes ≤1 call per 15 min per instance (cached). Overlap with the 3 AM nightly pricing job is safe: separate lock, one call, ≤2 DB connections.
- **History rules**: rows are never deleted or rewritten. Excluded from charts with a reason: `bulk_inserted` (several "daily" rows written in the same second — the 30 rows dated 2025-07-24…08-22 were all inserted on 2025-08-22) and `recorded_after_date`. The 9 genuine 2026 rows recorded only a mean (no median) and are not charted. Chart needs ≥7 comparable snapshots (same methodology string) in range; % change needs ≥3 in each half and compares the median of each half, showing both date ranges. Insufficient-data copy: "Market history is being collected. Check back as more daily pricing data becomes available."
- **UI**: sentiment banner (Seller's/Buyer's/Stable) removed; replaced with a factual "Active eBay Listings · Asking Prices" label. Chart is median asking price with the actual observation range. Listings vs. Median uses neutral colours.
- **Affiliate**: Browse requests send `X-EBAY-C-ENDUSERCTX: affiliateCampaignId=<VITE_EBAY_CAMPID>,affiliateReferenceId=MCV-market-trends` (eBay Buy API docs, "Header for affiliate information"); listing links use eBay's `itemAffiliateWebUrl`, falling back to adding EPN params once to an https ebay.com `itemWebUrl` (`server/ebay-affiliate.ts`). Missing/invalid campaign config → no header, plain links, one warning. Verified live in dev: eBay returned affiliate URLs with campid 5339142318.
- **Admin**: Legacy Tools → "Market Trends Status" (`GET /api/admin/market-trends/status`); manual `POST /api/admin/market-trends/update` records today's snapshot only if missing. Run history: `market_trend_snapshot_runs`.
- Tests: `server/tests/market-trends-snapshot.test.ts`, `client/src/lib/marketSentiment.test.ts` (both in `test:reliability`).

## Pre-publish schema audit — Dec 2026
- Read-only comparison of dev vs prod database structure: production has no table, column, index, constraint, sequence, function or trigger that development lacks, and no type/nullability differences, so Publish should only add (5 tables, 14 columns on existing tables, 7 indexes, 6 constraints, 3 sequences).
- Eleven runtime-created tables (dev_scan_events, dev_scan_reference_overrides, processed_sets, card_price_history, card_image_backup, image_migration_failures, merge_image_repairs, startup_migrations, lifecycle_email_settings, push_logs, push_tokens) and `cards.updated_at` are now declared in `shared/schema.ts` with their live names, so `db:push` never treats them as obsolete. Declarations only; no DB change.
- `.gitignore` blocks private key files (`*.p8`, `*.pem`, `*.key`, keystores, `AuthKey_*`).

## Dashboard 2.0 "Command Center" redesign — Dec 2026 (dev only, awaiting owner review)
- A visual and interaction redesign of the dashboard only; data, missions, links, entitlements and calculations are unchanged. There are no new API calls or dependencies.
- The design language and motion rules are in `docs/command-center-design.md`. The styles are scoped under `.cc-root` and loaded only with the dashboard chunk.
- The power-up entrance plays once per tab session and is skipped with reduced motion. Stat values show immediately (the count-up and infinite shimmer were removed).
- Wording: the Trending flip side says "Est. Value (USD)" and "eBay asking price" (matching the asking-price methodology).
- Development-only preview with sample data is at `/__dev/dashboard` when running Vite dev (`npx vite --port 5173`).


## Photo framing and paired review — Dec 30, 2026 (development)
- Card Details uses a client-side 5:7 / 7:5 guide per side. Uniform-background suggestions are adjustable, not perspective correction. The collector confirms each crop before the normal upload. Scan recognition is unchanged.
- For paired photos, tap the submitted side to skip, then approve the other. Partial and custom reviews are excluded from Select All. The server accepts `onlySide` for single paired reviews without overrides, records the skipped URL and digest in the admin audit, and keeps only accepted sides in approved photo evidence. Back-only approval leaves the front and its scan reference intact.
- Local, review-only batch: `node_modules/.bin/tsx scripts/catalog-images/preview-crops.ts <local-folder> [--upscale]`. Use a dedicated folder of local JPEG/PNG/WebP photos. Writes previews plus review.jsonl under generated-artifacts. Enlargement is optional Lanczos interpolation up to 2× and 1600px, not reconstruction. Never point at the live catalog or import outputs automatically. No production batch approved or run.

## Collector contrast — December 30, 2026 (development)
Privacy and notification switches pair white icons/text with red on or outlined charcoal off. Preserved handlers and admin theme. Checked seven controls with isolated settings markup at 375 and 1024 px and a simulated toggle. 90 explicit collector foreground/background combinations tested against built CSS; seven below 4.5:1 initially, zero after fixes. Not complete authenticated/device coverage or an audit of gradients and inherited styles.

### December 30, 2026 — Cloudinary delivery and upload efficiency (development only)
Shared near-viewport thumbnails, active-catalog image filters, immutable collector upload retry IDs, verified published admin asset reuse and source-coordinate review crops. No schema or historical operations. Release/rollback by app version; submitted URLs remain valid. See replit.md for conventions.

Isolated QA: 73 passed after limiting duplicate queue suppression to pending reviews. Local browser comparison of pre/post search tiles (96 entries) and 9 shared binder slots; synthetic 1200×1680 JPEG and 600px WebP, first viewport, unscrolled, not provider traffic. Phone search: 14→8 requests, 1,303,932→745,104 transfer bytes. Desktop search: 42→18, 3,911,796→1,676,484. Phone binder: 9→9, 4,547,646→838,242. Desktop binder confirmed same encoded bodies with some warm cache hits. Browser crop outputs: 857×1200 and warned 430×602. No installed device or live provider validation; first-time rendition costs and real usage mix unknown.

### December 30, 2026 — Android upgrade prompt (development only)
Android now requests authenticated monthly checkout rather than navigating back to the same native subscription screen. Reopen the same session or check account access without creating a second checkout. No schema, price, provider or native package change. 22 isolated checks passed; simulated six taps issued one request. Installed Android browser handoff and the reporting customer's platform and payment state remain unverified. Activation and rollback by web release.

### December 30, 2026 — Android checkout service apology (unpublished)
Owner authorized one direct incident-resolution email to the five affected accounts at publication, including the account with marketing off, with the frequency rule waived for this notice alone. No change to marketing consent, regular journeys or unrelated recipients. The job checks the public client bundle and the live three-month WNFREE3 monthly offer before claiming messages. Expires January 8 at 00:00 Central. Verify service-android-upgrade-apology-dec26 claims and provider events after publication; do not reset claims or resend on uncertain delivery. No database migration. Development used simulated Stripe and an isolated inbox only.

### December 30, 2026 — 2026 CardFun Spider-Man Rally (development; pending publication)
The owner checklist supersedes the 2026 CardFun Marvel Spider Rally preview. Preserve its box art and retire the announcement atomically with the catalog import. 804 cards in 49 subsets; only Classic Illustration is base. The 12 Iconic Event Golden Foil and 6 each Spider Multi-Signature Black Foil and Spider-Web Foil slots use subset-local TBD labels. Correct their numbers in place when verified, not by adding replacement rows.

### December 30, 2026 — 1996 Fleer Marvel OverPower (development; pending publication)
Owner CSV: 143 non-insert cards in 15 groups. Preserve repeated game codes and use NNO for blank numbers. Kept the existing main set and reused its empty base for Character Cards. Kept the 12 separate Mission Control cards and their artwork, hiding only three unused duplicate tiles. Verified 155 cards in 18 populated groups in the development catalog. No schema changes.

### December 30, 2026 — 2026 Magic: Marvel Super Heroes and badge correction (pending publication)
Linked the released Magic: The Gathering announcement in development to 1,444 cards in five subsets from the MTG spreadsheet. Art Series alone is an insert. Browse serves a byte-identical local copy of the original Play Booster image. A separate production-only one-time correction grants the two requested return badges quietly to the verified account, matching both ID and username. Neither step requires schema changes. Confirm live catalog and badge rows after publication.

### December 31, 2026 — locked subsets (development only, pending publication)
Browse uses live card counts, not stored totals. At review 638 live zero-card subsets belonged to 236 active main sets. Added 50 Topps checklist entries in 32 empty 2025 Topps Chrome Marvel parallels in development. Cross-checked names and codes against the Topps PDF and parallel coverage against TraderCracks. The one-time release transaction refuses changed targets or existing codes. No merges, hidden subsets, moves or removals. Of 606 remaining, 22 possible duplicate listings and 11 unconfirmed Chrome variants need review; 573 need source checklists. Recheck live counts after publication.

### December 31, 2026 — Picture Perfect pledge first (development only)
Supersedes the original award-at-30 and history instructions. Thirty distinct qualifying approvals now trigger an invitation on sign-in, foreground or periodic status check. Acceptance saves the pledge, grants earned trust and inserts the badge together; Not now preserves eligibility in Badges. Existing admin grants remain independent. Historical repair requires recorded acceptance. Preserve holds for uncertain prior revocations; Manage Users → Clear hold only permits the pledge without granting access. Production switches remain off pending separate activation. No production awards, historical runs or schema changes.

### December 31, 2026 — empty subset twins (development only)
Removed 20 verified, unreferenced empty listings from six main sets; preserved the populated counterparts (437 active cards). The release operation validates exact slugs, names, parent, checklist fingerprints and dependencies, aborting the whole cleanup on drift. No schema changes. Re-adding a listing requires a deliberate separate catalog change. Golden Anniversaries Gold Wave and The Legend of Iron Man Black Refractor remain for identification. The numbered research list uses subset IDs from the December 31 snapshot; confirm the name and parent before any later import. The preview has 586 remaining empty subsets, including 115 under 113 entirely empty main sets. Verify again after publication.

### December 31, 2026 — Marvel Staff Series (development only)
Populated existing 1991 and 1992 Marvel Employees records with the owner’s Staff Series titles, retaining the main/base IDs and slugs. Corrected inverted number and name headers during parsing. Base and Autograph Cards have 32 and 45 cards each by year, with job notes. The covers reuse the unsigned 1991 Mike Rockwitz #17 base front and signed 1992 Stan Lee #1 autograph front. Both local lossless images matched the source pixels. Verified 154 rows, conflict rollback, repeat run, Browse counts and artwork delivery. Pending publication.

### December 31, 2026 — 1990 Marvel Annuals Family Reunion (development only)
Filled the existing base subset with NNO1–NNO4 in owner order. Front characters are card names; back checklists are descriptions. Original thumbnail shared by main set and subset only. Verified all four records, repeat safety, Browse counts and image delivery. Pending publication.

### December 31, 2026 — 1991 Comic Images Marvel Comics Jim Lee II (development only)
Reused the empty 1991 base listing. Matched all 46 CSV names; numbers 1–45 plus the final cover card recorded as NNO per the supplied image label. Used the box as the thumbnail and the Doctor Doom pack artwork only for the NNO front. Verified lossless images, Browse counts, repeat safety and conflict rollback. Pending publication.

### December 31, 2026 — 1994 Crunch 'N Munch Marvel Super Heroes (development only)
Filled the existing base with six NNO1–NNO6 cards in owner order. Saved orientation notes, shared the promo poster across set thumbnails and used the Wolverine front on NNO6 only. Verified both lossless assets in preview, all six entries, repeat safety, rollback on drift and unchanged 1993 cards. Pending publication.

### December 31, 2026 — 1995 Marvel Wallet Cards (development only)
Populated the existing base subset with NNO1–NNO8, including separate Wolverine 1 and Wolverine 2 entries. Verified all eight cards, conflict rollback, repeat safety, Browse totals and the original thumbnail on the set and subset only. Pending publication.

### December 31, 2026 — 1995 Ziploc Marvel Team-Ups (development only)
Populated the existing base with cards 1–3 and featured duos in descriptions. Packaging is the set thumbnail. The cropped Hulk and Thing front belongs only to #1. Verified the rows, conflict rollback, repeat safety, Browse and both images. Pending publication.

### December 31, 2026 — 2001 Marvel Masterprints (development only)
One parent with Series 1 (12), Series 2 (12) and Promo Cards (4), each restarting at NNO1. Reused both base subset IDs, archived the redundant parent and preserved old Browse links. The Avengers is the main and Series 1 thumbnail and NNO9 front. Nick Fury is the Series 2 thumbnail and NNO6 front. Verified empty and partially populated imports, conflict rollback, repeat safety, artist and distribution details, Browse and image delivery. Pending publication.

### December 31, 2026 — 2015 Marvel Animated Guardians of the Galaxy (development only)
Added NNO1–NNO6 with spotlight details. Verified the six-back photo as the main and base thumbnail, and the cropped, straightened Rocket Raccoon front on NNO4 only. Checked Browse counts, asset delivery, conflict rollback and repeat safety. Pending publication.

### December 31, 2026 — 2020 Upper Deck Marvel Cyber (development only)
Verified all 14 base identities against TCDB 239996, including 1011 Black Panther and 1100 Magneto. Preserved binary numbers with decimal equivalents in descriptions. Verified the nine-card thumbnail, Spider-Man #100 front, Browse counts, conflict rollback and repeat safety. Separate promo listing untouched. Pending publication.

### December 31, 2026 — Panini Versus and empty master cleanup (development only)
Imported the owner's 175 numbered 2022 Panini Marvel Versus base cards and box thumbnail; retained Limited Edition NNO. Archived the fixed snapshot of 101 other empty masters (including Versus Stickers) and 102 active empty subsets. Quantumania remains active but empty, hence hidden by the populated-only master list. Verified CSV identity, card delta, preview responses, thumbnail delivery, conflict rollback and repeat safety. No hard deletes or schema changes. Pending release approval: one locked transaction rejects scope or card drift. Recovery: restore the snapshot entries by matching slugs and shared archive timestamp, keeping IDs; review any new references before reversing Panini separately.

### December 31, 2026 — Final empty listing and Cyber thumbnail (pending publication)
Owner skipped 2024 Quantumania. Archived its empty parent and base in development with a separate guarded transaction; 2023 Weekly retained. Zero empty active master listings remain in the cleanup scope. Replaced the Cyber nine-card thumbnail with the supplied convention pack on master and base. Verified drift rejection, repeat safety, Browse responses, original PNG delivery and release bundle inclusion. Production verification pending publication.

### December 31, 2026 — 2008 Rittenhouse Women of Marvel (development only)
Filled the existing base subset with the owner's #1–81 checklist and the trimmed Spiral front on #67 only. Verified Browse totals (123 across six subsets), image delivery, drift rejection, repeat safety and release bundle inclusion. Pending publication.

### December 31, 2026 — 1997 Fleer Spider-Man (development only)
Owner confirmed Fleer independently of Ultra. Filled existing Base and created Blue Foil with identical #1–81, including #45 The Rose and #69 Original X-Men. Verified both checklists, Browse total 208 including 46 OverPower cards, conflict rollback and repeat safety. Blue Foil #45 image not received. Pending publication.

### December 31, 2026 — Eternal Glory checklist and Fleer Blue Foil (development only)
Reconciled 1,842 supplied rows in 60 subsets, retaining 40 base IDs and their images, aligning numbers and MR-A-40 Phoenix, reusing 21 listings and adding 39. MR-GC numbers are subset-specific; Art Gallery MR-PS-16 absent from source. Verified row equality (singular copy wording), drift rollback, repeat safety, Browse counts and release bundle. Applied supplied Rose front to Fleer Blue Foil #45 only and verified delivery. Snapshot tests 3/4: unrelated outdated Topps Chrome route import expectation. Pending publication.

### December 31, 2026 — 2018 Upper Deck Marvel Avengers Infinity War (development only)
Matched 264 of 457 supplied entries, including the existing unnumbered Adam Fields sketch. Added 90 Base, 30 autographs and 73 sketch artists with supplied notes. Retained all 274 prior records unchanged, including four ePack Achievements and six Purple Precious Metal Gems. Verified 467 total, all 27 mapped Browse counts, added rows against source, drift rejection, repeat safety and release bundle inclusion. No printing plates inferred from notes. Pending publication.

### December 31, 2026 — 2010 Upper Deck Iron Man 2 (development only)
Added Base #1–55, Behind the Scenes #56–75 and sketch artists #2–152 from the supplied CSV. Matched Irma Ahmed to the existing NNO sketch and actor die-cuts to AH1–AH9. Verified all 44 original records unchanged, 226 additions with notes, 270 entries across eight Browse subsets, drift rejection, repeat safety and release bundle inclusion. Pending publication.

### December 31, 2026 — 2003 Topps X2: X-Men United (development only)
Verified all 103 CSV entries in six subsets: 72 Base, nine additional autographs and two additional costume cards. Kept existing NNO entries and continued at NNO2 in each subset. Preserved 20 IDs and changed only the requested fronts (Foil #9, Clear C1, Memorabilia NNO); recorded prior URLs in admin audit logs. Verified image drift rollback, repeat safety, Browse totals, asset delivery and release bundle inclusion. Pending publication.

### December 31, 2026 — 2007 Rittenhouse Spider-Man 3 (development only)
Added 105 cards including Base #1–70 and seven new subsets, with both 2008 expansion groups under the 2007 parent. Preserved all 40 prior records, including differing captions on matching insert numbers and NNO Avi Arad and Jonathan D. Gordon. Verified new rows against CSV, 145 cards across 17 Browse subsets, unique numbers per subset, drift rollback, repeat safety and release bundle inclusion. Pending publication.

### December 31, 2026 — 2016 Upper Deck Captain America Civil War (development only)
Added 557 rows and 21 subsets. Preserved all seven Team Iron Man Bios and images. Verified the box thumbnail, all 564 checklist entries, 23 Browse totals, conflict rollback, repeat safety and release bundle inclusion. Kept the CSV's single unnumbered printing plate group as one NNO entry. Pending publication.

### December 31, 2026 — 2025 Kakawow Aura Marvel (development only; publication and production verification pending)
Owner approved Sheet9 reconciliation. All 2,591 AM codes agree with GTS's Aura workbook, including AM-IIGI-01–10. Matched 70 IM entries to seven populated Topps Chrome Iron Man Gold subsets and merged 160 Aura duplicates. Reused existing IDs, archived 13 obsolete subsets, added 20 and 30 missing cards. Verified CSV identities, subset odds and 139 active Browse totals plus seven Chrome totals. Only reviewed photos fill empty Chrome fronts (26 development; production already had more photos); Gold Wave #1, #3 and #10 show a different cover and remain on archived records only. No originals deleted.

Marker owner_aura_2025_2591 gates the one-time transaction. Changes to source identities, incompatible references or failed conservation checks trigger rollback; check for a deferred error and reverify production counts after release. Preserves collector quantities and earned points on collisions, with absorbed collection metadata in the deletion-aware private ledger. Catalog before-state and pair IDs logged under aura_catalog_before. After commit a code revert does not unmerge records: use a pre-release database checkpoint and reconcile intervening activity before any separately authorized restore. No schema changes. Seven focused tests passed after correcting fixture requirements. Release bundling passed; standalone type check reports the pre-existing db PoolConfig acquireTimeoutMillis incompatibility.

### December 31, 2026 — Android checkout apology delivered (approved one-time production run)
Two release attempts stopped before any claim. Live Stripe reproduced the incompatibility: WNFREE3 is first-transaction-only, which the original verifier rejected globally. No offer or billing changes. Owner authorized the remaining four; excluded the upgraded collector. Checked live price, product, offer, published monthly page and Stripe customer absence by address and linked ID. Ran the corrected sender once against production without publishing. Four distinct sends 15:28:17–23 Central; four Resend delivery receipts by 15:28:26; no remaining eligible recipients. Completion recorded; never reset claims or rerun. Delivery is not evidence of opening or redeeming.

Pending code publication only: bounded checks, stage-specific failures, receipt-gated completion, no retry of ambiguous claims. Existing live release respects the same completion marker. No schema changes. 17 isolated tests passed after completing the disposable billing fixture; server bundle passed. No device or paid checkout test.

### December 31, 2026 — Six additional Vault Covers (development, pending publication)
Two additional free designs (10 total), plus X-Jacket, Colossus, BAMF! and Daily Bugle at levels 31–34. The 13 membership designs remain separate. No announcement reset, schema change or bulk grants. All 12 cover tests passed, and all six banners and six thumbnails matched the files served by the rebuilt phone preview. Inspected the thumbnail sheet, not the authenticated gallery.
