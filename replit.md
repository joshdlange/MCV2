# Marvelous Card Vault - Replit Development Guide

## Overview
Marvelous Card Vault (formerly Marvel Card Vault) is a comprehensive web application for managing Marvel trading card collections. It supports large-scale card databases (194,800+ cards) with optimized performance, user authentication, subscription management, and advanced collection tracking features. Live production app at marvelcardvault.com, plus iOS (App Store) and Android (Capacitor) apps.

**Detailed implementation notes live in `docs/feature-history.md`** — read the relevant entry there before working on any established feature (email, pricing crons, image migration, Drive sync, PC Binders, iOS billing, etc.). Treat those notes as historical context, not proof of current behavior, authorization or publication. Check current code and dated owner decisions.

## Owner operating rules — effective December 28, 2026

- **Partnership and authority.** MCV is a live web/iOS/Android business with collectors, subscribers and proprietary data. Owner controls direction, priorities, spend and each publication. Be direct, practical and plain-spoken. Support acquisition, retention, engagement, catalog quality, subscription value, reliability and security at reasonable cost. Answer the actual question; disclose uncertainty and limitations. Status, discussion, recommendations, development, testing and merge are not permission for further work or publication. Never request the same approval repeatedly.
- **Current state first.** Inspect only relevant code, schema, docs, task/release records, pending changes, owner decisions and authorized production evidence. Distinguish live, merged/unpublished, awaiting QA, approved/not started, suggested, deferred, rejected, expired, blocked and unverified. Do not infer deployment from merge, or completion from compilation. Preserve unpublished work. Maintain concise updates in existing records at milestones: what shipped vs pending, approvals, deferrals, limitations, deadlines and material architectural/security decisions. Avoid duplicate documents and stale assumptions.
- **Default workflow: Build here.** Work sequentially in the main workspace for ordinary approved development: focused inspection → implement → security, functional and regression QA → one consolidated report → owner acceptance → address authorized defects → separate explicit release approval. Avoid unnecessary task plans, splitting, dependencies and orchestration. Use background work only with owner approval and a real independence, parallelism or isolation benefit. Do not expand the roadmap. Explain material scope, cost or risk changes before proceeding.
- **Recommendations.** Welcome evidence-backed concerns, defects and improvements. First check current implementation, live and pending work, existing tasks, prior rejection/deferral, dates, product direction, safety, value and cost. Briefly state evidence, why now, benefit, effort (low/medium/high), risk/dependencies and approval required. Prefer a brief summary, not filler or automatic follow-ups. Formalize only when requested, required for authorized work or agreed by owner. Never implement a suggestion without authorization.
- **Queue discipline.** Drafts = unapproved; Active = authorized and managed; Ready = awaiting owner review; Done = accepted; paused/blocked = identify reason. At cycle end identify anything active, paused or blocked affecting later work. Investigate observed capacity, dependencies and abandoned work; explain precise blocker, impact, owner input and next action. If scheduler visibility is limited, say so and give verified UI/support steps. Avoid repeated equivalent checks. Preserve findings; never automatically cancel, delete, archive, merge or close tasks without authorization.
- **Scope and cost.** Prefer the smallest reliable solution using existing services, permissions, data, dependencies, UI and tests. Reuse applicable evidence. Avoid broad audits, rewrites, redesigns, repeated paid calls, needless native builds, new infrastructure and paid services. Do not sacrifice QA, security or integrity. For cleanups clarify one-time vs reusable only if unspecified. Prefer bounded idempotent one-time operations over more admin tools. Never assume startup is permission for a production change.
- **Production boundary.** Never publish without explicit per-release approval. Isolate development/QA with test fixtures. Explain purpose, impact and safeguards and get separate authorization before production writes, migrations, historical runs, real account or subscription changes, live payments, awards/XP, email, push, external communication or purchases. Keep development, isolated QA and production results distinct. No silent production testing.
- **Preserve** authentication, server authorization, collector data, billing and entitlements (Apple, RevenueCat, Stripe, complimentary), collection/binders/wishlist/sharing, catalog, moderation and trust, Scan to Add/DINO/reference updates, badges/XP, covers, dashboard/Intel, consent, unsubscribe, marketing settings, admin controls/reporting/exports and active initiatives. No unrelated changes for convenience. Prefer minimal additive, backward-compatible schema changes; document migration, locks, duplicate safeguards and rollback.
- **Catalog boundary.** Only a current SUPER_HERO's own single PC Binder may be exported by collectors. No collection, vault, wishlist, catalog, combined binder or general checklist extraction. No imports without separate approval. Any broader data access, export, bulk retrieval or third-party synchronization requires explicit review. Preserve authorized admin exports.
- **QA and handoff.** Treat MUST DO, MUST NOT DO, PRESERVE and QA as acceptance criteria. Test proportional to risk: authorization/ownership, security, functionality, edge cases, overlap, duplication, integrity, regression, desktop and mobile. Report actual pass/fail/skip counts, prior failures, simulations, code review, browser, installed devices and untested areas separately. One report: delivered/missing scope, material decisions, files and database changes, safeguards, evidence, defects/blockers, costs, activation/rollback, exact owner test steps, pending work and publication status. Never invent results or obscure failures.

### Current owner decisions (December 28, 2026; verify before reuse)
- Founder holiday email implemented. Hero of the Holidays ended; never reopen. 2027 roadmap voting already live through January 7, 2027, 11:59 PM Central; preserve votes, privacy, reports and exports. Year-one milestone verification not authorized. Do not propose duplicating these four initiatives. Report genuinely new defects only with evidence.
- Owner accepted the development binder export and approved 3 successful generations per account per fixed 24 hours, plus 3 per 60 seconds. Picture Perfect Special, 250 XP, 30 qualifying reviews, supplied art and pledge are final. Release/activation and historical writes still require separate approvals. Prior combined review and screenshots are historical evidence, not current limits or production state. See `docs/pc-binder-export.md` for release safeguards.

## Project conventions
**IMAGE REVIEW NOTIFICATIONS**: Do NOT send any email or notification when a user-submitted card image is approved or rejected. The unused email triggers (`onCardImageApproved`/`onCardImageRejected` in `server/services/emailTriggers.ts`) must stay unwired.
**UI RULE** (owner-approved Dec 2026): collector-facing pages use the dark Command Center theme, including dark charcoal input fields with high-contrast white text, readable placeholders, clear borders and a visible red focus ring. Admin Tools (`/admin*`) keep their original light pages and white inputs. The canonical standard is `docs/command-center-design.md` → "Application-wide theme".

## System Architecture

### Full-Stack Architecture
- **Frontend**: React 18 with TypeScript, Vite for build tooling
- **Backend**: Express.js with TypeScript
- **Database**: PostgreSQL with Drizzle ORM
- **Authentication**: Firebase Authentication
- **Styling**: Tailwind CSS with shadcn/ui components
- **State Management**: Zustand for client-side state
- **Data Fetching**: TanStack Query (React Query) for server state
- **Charting**: Recharts only (Chart.js was removed to save ~300KB bundle)
- **Mobile**: Capacitor (iOS + Android). iOS billing via RevenueCat; Android uses Stripe via external browser. Before every Android build: `nix-shell -p nodejs_22 --run "node_modules/.bin/cap update android"` (see docs/feature-history.md → Android Hardware Back Button).

### Feature Map (details in docs/feature-history.md)
- **Card database & admin**: Add Cards/CSV bulk import, Main Sets, Migration Console (audit-logged), Canonical Taxonomy & Legacy Archive, Base Set Population, Upcoming Sets Tracker (RSS auto-sync).
- **Images**: user-submitted image approvals (trusted bypass is gated, eligible missing sides only; replacements stay in review), nightly COMC → Cloudinary migration cron, Google Drive image sync (dry-run + gated import), eBay image lookup.
- **Pricing**: eBay Browse API pricing with nightly backfill cron (3 AM CT, owned-cards-first priority tiers, quota-budgeted, advisory-locked; owner-approved price invalidation with audit copy).
- **Market Trends**: daily 6 AM CT active-listing asking-price snapshot (median), started at app startup, advisory-locked, ≤1 eBay call/day; listing links use eBay affiliate URLs.
- **Email**: Resend for ALL sends (`server/services/emailService.ts`); Brevo for contact-list sync only. Legacy monthly nudge/digest jobs are disabled; verify active controls before assuming a send.
- **Subscriptions**: Stripe (web/Android) + RevenueCat (iOS, entitlement `super_hero`); daily RC reconciliation cron; upgrade funnel analytics at `/admin/analytics`.
- **Social & collections**: Vault Covers (level-earned profile banners; see feature-history), collections/wishlists, PC Binders (SUPER_HERO-only), friends/messaging, user blocking, XP/badges, trending cards, Scan-to-Add (GPT-4o-mini vision).
- **Marketplace**: feature-flagged off; payout workflow built but dormant. eBay affiliate "Buy on eBay" links are active.
- **One-time startup fixes**: idempotent, advisory-locked blocks near the end of `server/routes.ts` (Kakawow fix, Topps Chrome seed, XP backfill, AU duplicate cleanup). Removable once their audit-log/prod run is confirmed.

### Data Flow
- **Card Management**: Admin CSV uploads, background processing, eBay API for images, Cloudinary optimization, and price data refreshes.
- **User Collection**: Users add cards to collections/wishlists, with cached statistics and background market pricing updates.
- **Performance**: Extensive optimizations for the 194k-card dataset — DB indexing, paginated endpoints, virtual scrolling, TTL caching, background jobs (details in docs/feature-history.md → Performance Optimizations).

### Deployment Strategy
- **Replit Deployment**: `npm run build` / `npm run start`, internal port 5000, external port 80. Node.js 20 with PostgreSQL 16. Autoscale — all crons/one-time fixes must be advisory-locked.
- **Database Management**: Drizzle Kit for migrations. NOTE: `db:push` is blocked by legacy dupes — some older schema changes use idempotent startup ALTER/CREATE in `server/index.ts`. Do not assume automatic migration; verify the release-specific schema and authorization first.

### UI/UX Decisions
Modern, clean interface with visual consistency. Uses Marvel red themes (red-500/red-600) for branding. Messaging interfaces mimic native mobile experiences with avatars and message bubbles. Profile section acts as a social dashboard with friends and "super powers" (achievements).

## External Dependencies
- **eBay Browse/Finding API + OAuth**: card pricing and image search
- **Stripe API**: subscription payments (web/Android)
- **RevenueCat**: iOS subscription billing
- **Firebase Auth**: user authentication (+ Firebase Admin for password reset links)
- **Cloudinary**: image processing and CDN hosting
- **Resend**: all outbound email
- **Brevo**: contact-list management only (not email sending)
- **Google Drive API**: read-only card image sync (service account)
- **OpenAI (GPT-4o-mini)**: Scan-to-Add card recognition

### Cloudinary delivery and upload conventions
- Keep one catalog asset per side. Use `CardThumbnail` in a reserved frame for browsing; it defers requests until near the viewport. Use compact (200) for small tiles, preview (320) for mid-size previews, grid (reuse ≥320, otherwise 600 for large sources), large (600) for inspection tiles and cover (800) only for wide covers. Set art uses the existing 480 recipe. Reuse `cardThumbnail` / `deliverySource` and `deliveryUrl` rather than composing URLs, guessing sizes from devices, prefetching, or stacking transformations. Signed, external and customized URLs stay opaque. Only swap the exact catalog import default. Never save tile URLs on cards. Details, zoom, exports and recognition keep their canonical sources.
- Filter collector discovery with `visibleCard` / `visibleSetIds`; use `tileFront` / `tileBack` to keep historical ownership and binder membership without fetching retired artwork. Do not hide originals in moderation or recovery tools.
- Keep review cropping separate from recognition. Map preview coordinates to the local original, resize only the selected region, warn below 560px short side, never enlarge. Upload only confirmed sides. Scope retry reuse to the collector, card, side and identical bytes; don't bypass review for prior approvals. Verify internal replacements against published active artwork and provider metadata. Reused IDs must never enter failed-upload cleanup.
- Aim for 70–75% of 225 credits through measured recurring efficiency, not a hard cap on collectors. No bulk derivation, deletion, migration or production changes without separate approval.
