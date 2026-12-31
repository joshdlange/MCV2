import express, { type Request, Response, NextFunction } from "express";
import compression from "compression";
import { createServer } from "http";
import { installStartupGate } from "./startupGate";
import { createDependencyHealthProbe, installDependencyHealth } from "./dependencyHealth";
import { installDataFixWriteGate } from "./dataFixWriteGate";
import { suppressAutomaticCatalogMutations } from "./devCatalogSnapshot";
import { allowSuperfractorDuplicateRepair } from "./startupRepairPolicy";
import { isVisualScanEnabled } from "./scanRuntime";
import { retryStartupDatabase } from "./startupDatabase";
import { catalogReadCache } from "./catalogReadCache";
import path from "path";
import fs from "fs";
import { runStartupDdl } from "./startupDdl";

const app = express();
const server = createServer(app);

function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}

// CRITICAL: Stripe webhook needs raw body for signature verification
// This MUST come BEFORE express.json() middleware
// Support both URL patterns: /api/stripe-webhook and /api/stripe/webhook
app.use('/api/stripe-webhook', express.raw({ type: 'application/json' }));
app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }));
// Resend (Svix) webhook needs the raw body for signature verification
app.use('/api/resend-webhook', express.raw({ type: 'application/json' }));

// Compress API/JSON and other compressible responses (skips images automatically)
app.use(compression());

app.use('/api/admin/upcoming-sets', express.json({ limit: '2mb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use((_req, res, next) => {
  // MCV never needs to contact devices on a collector's local network.
  // Cover both the original Chrome directive and the newer split directives.
  res.setHeader(
    'Permissions-Policy',
    'local-network-access=(), local-network=(), loopback-network=()',
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Serve uploaded images statically with long-term caching
const staticOpts = { maxAge: '1y', immutable: true };
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads'), staticOpts));
app.use('/badge_images', express.static(path.join(process.cwd(), 'badge_images'), staticOpts));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

// Keep already-loaded clients able to fetch hashed assets while a new instance
// finishes initialization. index.html is deliberately excluded until ready.
if (app.get("env") === "production") {
  const distPath = path.resolve(import.meta.dirname, "public");
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    }));
  }
}

const dependencyHealth = createDependencyHealthProbe({
  checkDatabase: async () => {
    const { healthPool } = await import("./db");
    await healthPool.query("SELECT 1");
  },
});
installDependencyHealth(app, dependencyHealth);
const startupGate = installStartupGate(app, {
  checkDependencies: async () =>
    (await dependencyHealth.check()).database === "available",
});
const port = process.env.PORT || 5000;

server.on("error", (error) => {
  console.error("HTTP server failed:", error);
  process.exit(1);
});

server.listen({
  port,
  host: "0.0.0.0",
  reusePort: true,
}, () => {
  log(`startup listener open on port ${port}`);
});

(async () => {
  const { warmPool } = await import("./db");
  await warmPool();

  // SoldGraph pricing tables: additive, idempotent check at boot (publishing
  // normally applies these columns first). Serialized across instances by the
  // same transaction advisory lock Check Value uses; never drops or rewrites data.
  try {
    const { pool } = await import("./db");
    const { SoldgraphCache } = await import("./pricing/soldgraph-cache");
    await new SoldgraphCache(pool).init();
    console.log("[SoldGraph schema] ready");
  } catch (error: any) {
    console.error("[SoldGraph schema] startup check failed; Check Value will retry on first use:", error?.code ?? error?.message);
  }

  // Scanner startup is independent of development-only catalog maintenance.
  if (isVisualScanEnabled()) {
    const { initializeScanSchema } = await import("./scanSchema");
    await retryStartupDatabase(() => initializeScanSchema());
    const { initializeDevScanTelemetry } = await import("./services/devScanTelemetry");
    await retryStartupDatabase(() => initializeDevScanTelemetry());
    const { initializeDevScanVisual } = await import("./services/devScanVisual");
    await retryStartupDatabase(() => initializeDevScanVisual());
  }

  // Idempotent startup migration: trusted uploader flag (bypasses image approval queue).
  // Safe to run on every boot in dev and prod; drizzle db:push is blocked by legacy data.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS trusted_uploader boolean NOT NULL DEFAULT false`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS image_admin boolean NOT NULL DEFAULT false`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS native_mobile_logins integer NOT NULL DEFAULT 0`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS native_mobile_login_events (
        id serial PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id text NOT NULL,
        platform text NOT NULL,
        login_number integer NOT NULL,
        created_at timestamp NOT NULL DEFAULT now()
      )
    `);
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS native_mobile_login_events_user_session_unique
      ON native_mobile_login_events (user_id, session_id)
    `);
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS native_mobile_login_events_user_number_unique
      ON native_mobile_login_events (user_id, login_number)
    `);
    // CONVENTION (bulk/retro badge awards): any startup seed or admin backfill
    // that inserts user_badges rows in bulk MUST set retro = true (or backdate
    // earned_at to the true qualifying moment). runFeedBackfill's badge_earned
    // source skips retro rows, so a retro award for dozens of users can never
    // flood the feed with identical "earned the X badge" posts again.
    // Live awards via badgeService.awardBadge stay retro = false and emit
    // their own feed event at award time.
    await runStartupDdl(sql`ALTER TABLE user_badges ADD COLUMN IF NOT EXISTS retro boolean NOT NULL DEFAULT false`);
    // One-time historical classification: the Hall of Fame and Contributor
    // bulk seeds ran BEFORE the retro column existed, so their rows default
    // to retro = false and would still be feed-backfill candidates (the
    // Contributor wall's feed posts were deleted, so a reopened backfill
    // would recreate it). Selection strategy: a row of those two badges with
    // NO matching badge_earned feed event was either quiet-seeded or had its
    // spam post cleaned up — both mean retro; genuine live awards always
    // have their (idempotent) feed event. Marker-gated + advisory-locked.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS startup_migrations (name text PRIMARY KEY, run_at timestamp NOT NULL DEFAULT now())`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS subscription_truth_events (
        id serial PRIMARY KEY,
        provider text NOT NULL,
        provider_event_id text NOT NULL,
        user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type text NOT NULL,
        reason text NOT NULL,
        occurred_at timestamp NOT NULL,
        applied boolean NOT NULL DEFAULT false,
        created_at timestamp NOT NULL DEFAULT now(),
        UNIQUE(provider, provider_event_id)
      )`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS subscription_truth_event_user_occurred_idx ON subscription_truth_events(user_id, occurred_at DESC)`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS subscription_truth_snapshots (
        id serial PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider text NOT NULL,
        status text NOT NULL,
        reason text NOT NULL,
        provider_occurred_at timestamp NOT NULL,
        recovery_ends_at timestamp,
        evidence_id text NOT NULL,
        updated_at timestamp NOT NULL DEFAULT now(),
        UNIQUE(user_id, provider)
      )`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS stripe_recovery_claims (
        invoice_id text PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subscription_id text NOT NULL,
        first_failed_at timestamp NOT NULL,
        recovery_ends_at timestamp NOT NULL,
        next_attempt_at timestamp,
        attempt_count integer NOT NULL DEFAULT 0,
        status text NOT NULL DEFAULT 'pending',
        claim_token text,
        claimed_at timestamp,
        last_error text,
        updated_at timestamp NOT NULL DEFAULT now()
      )`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS stripe_recovery_due_idx ON stripe_recovery_claims(status, next_attempt_at)`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS stripe_recovery_attempts (
        id serial PRIMARY KEY,
        invoice_id text NOT NULL,
        attempt_number integer NOT NULL,
        idempotency_key text NOT NULL UNIQUE,
        status text NOT NULL DEFAULT 'claimed',
        decline_code text,
        error text,
        attempted_at timestamp NOT NULL DEFAULT now(),
        UNIQUE(invoice_id, attempt_number)
      )`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('retro_badge_flag_backfill_v1'))`);
      const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('retro_badge_flag_backfill_v1') ON CONFLICT (name) DO NOTHING RETURNING name`);
      if ((m as any).rows?.length > 0) {
        const upd = await tx.execute(sql`
          UPDATE user_badges ub SET retro = true
          FROM badges b
          WHERE b.id = ub.badge_id
            AND b.name IN ('Hall of Fame', 'Contributor')
            AND ub.retro = false
            AND NOT EXISTS (
              SELECT 1 FROM feed_events fe
              WHERE fe.dedupe_key = 'badge_earned:' || ub.user_id || ':' || b.id)`);
        console.log(`[Retro Badge Flag] Marked ${(upd as any).rowCount ?? 0} historical bulk-seeded badge rows retro = true`);
      }
    });
  } catch (error) {
    console.error('Startup migration (trusted_uploader) failed:', error);
  }

  // Idempotent startup migration: Collector Profile Customization v1 columns.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS collector_avatar_key text`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS collector_focus text`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS allow_followers boolean NOT NULL DEFAULT false`);
    // New accounts should be followable by default (existing users' choices are untouched)
    await runStartupDdl(sql`ALTER TABLE users ALTER COLUMN allow_followers SET DEFAULT true`);
    // Per Joshua (Aug 2026): show-email and marketing emails default ON for new accounts
    await runStartupDdl(sql`ALTER TABLE users ALTER COLUMN show_email SET DEFAULT true`);
    await runStartupDdl(sql`ALTER TABLE users ALTER COLUMN marketing_opt_in SET DEFAULT true`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS show_activity_in_feed boolean NOT NULL DEFAULT true`);
    // Feed is opt-OUT: activity is visible by default unless the user unticks it.
    await runStartupDdl(sql`ALTER TABLE users ALTER COLUMN show_activity_in_feed SET DEFAULT true`);
    // Existing choices are never rewritten: false may be an explicit opt-out.
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_customization_completed_at timestamp`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_customization_dismissed_at timestamp`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_customization_skips integer NOT NULL DEFAULT 0`);

    // Vault Covers (earned profile banners)
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS vault_cover_id text`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS vault_covers_announced_at timestamp`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS vault_covers_seen_at timestamp`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS vault_cover_notified_level integer`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS user_vault_cover_unlocks (
      user_id integer NOT NULL,
      cover_id text NOT NULL,
      unlocked_at timestamp NOT NULL DEFAULT now()
    )`);
    await runStartupDdl(sql`CREATE UNIQUE INDEX IF NOT EXISTS user_vault_cover_unlocks_user_cover_idx ON user_vault_cover_unlocks (user_id, cover_id)`);

    // PC binder share analytics (views / share taps / signup attribution)
    await runStartupDdl(sql`ALTER TABLE pc_binder_share_links ADD COLUMN IF NOT EXISTS view_count integer NOT NULL DEFAULT 0`);
    await runStartupDdl(sql`ALTER TABLE pc_binder_share_links ADD COLUMN IF NOT EXISTS share_count integer NOT NULL DEFAULT 0`);
    // Wishlist share links (mirrors pc_binder_share_links)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS wishlist_share_links (
      id serial PRIMARY KEY,
      user_id integer NOT NULL CONSTRAINT wishlist_share_links_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
      token text NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamp NOT NULL DEFAULT now(),
      revoked_at timestamp,
      last_accessed_at timestamp,
      view_count integer NOT NULL DEFAULT 0,
      share_count integer NOT NULL DEFAULT 0
    )`);
    await runStartupDdl(sql`CREATE UNIQUE INDEX IF NOT EXISTS wishlist_share_links_token_idx ON wishlist_share_links (token)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS wishlist_share_links_user_idx ON wishlist_share_links (user_id)`);
    // Optional cancellation feedback answers (one row per collector).
    await db.execute(sql`CREATE TABLE IF NOT EXISTS cancellation_feedback (
      id serial PRIMARY KEY,
      user_id integer NOT NULL CONSTRAINT cancellation_feedback_user_id_fkey REFERENCES users(id) ON DELETE CASCADE,
      provider text NOT NULL,
      reason text NOT NULL,
      details text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await runStartupDdl(sql`CREATE UNIQUE INDEX IF NOT EXISTS cancellation_feedback_user_uniq ON cancellation_feedback (user_id)`);
    // Pricing method marker: NULL rows stay labelled as legacy estimates.
    await runStartupDdl(sql`ALTER TABLE card_price_cache ADD COLUMN IF NOT EXISTS method text`);
    await runStartupDdl(sql`ALTER TABLE card_price_cache ADD COLUMN IF NOT EXISTS confidence text`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_share_token text`);
    // Admin-granted complimentary Super Hero access (separate from billing).
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS complimentary_access_granted_at timestamp, ADD COLUMN IF NOT EXISTS complimentary_access_granted_by integer, ADD COLUMN IF NOT EXISTS complimentary_access_note text`);

    // Feed v1 tables + feed_reaction XP dedupe
    await db.execute(sql`CREATE TABLE IF NOT EXISTS feed_events (
      id serial PRIMARY KEY,
      user_id integer NOT NULL,
      event_type text NOT NULL,
      title text NOT NULL,
      metadata text,
      related_type text,
      related_id integer,
      visibility text NOT NULL DEFAULT 'public',
      hidden boolean NOT NULL DEFAULT false,
      dedupe_key text NOT NULL,
      created_at timestamp NOT NULL DEFAULT now()
    )`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS feed_events_created_idx ON feed_events (created_at)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS feed_events_user_idx ON feed_events (user_id)`);
    await runStartupDdl(sql`CREATE UNIQUE INDEX IF NOT EXISTS feed_events_dedupe_idx ON feed_events (dedupe_key)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS feed_reactions (
      id serial PRIMARY KEY,
      feed_event_id integer NOT NULL,
      user_id integer NOT NULL,
      reaction_type text NOT NULL,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    )`);
    await runStartupDdl(sql`CREATE UNIQUE INDEX IF NOT EXISTS feed_reactions_event_user_idx ON feed_reactions (feed_event_id, user_id)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS feed_reactions_event_idx ON feed_reactions (feed_event_id)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS feed_reactions_user_idx ON feed_reactions (user_id)`);
    await runStartupDdl(sql`ALTER TABLE xp_events ADD COLUMN IF NOT EXISTS feed_event_id integer`);
    await runStartupDdl(sql`CREATE UNIQUE INDEX IF NOT EXISTS xp_events_feed_reaction_idx ON xp_events (user_id, feed_event_id) WHERE event_type = 'feed_reaction'`);
    // Follow system v1 — one-way follows; mutual = Friends. No FKs dropped, additive only.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS follows (
      id serial PRIMARY KEY,
      follower_user_id integer NOT NULL REFERENCES users(id),
      following_user_id integer NOT NULL REFERENCES users(id),
      created_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT follows_no_self CHECK (follower_user_id <> following_user_id)
    )`);
    await runStartupDdl(sql`CREATE UNIQUE INDEX IF NOT EXISTS follows_unique_idx ON follows (follower_user_id, following_user_id)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS follows_follower_idx ON follows (follower_user_id)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS follows_following_idx ON follows (following_user_id)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS follows_created_at_idx ON follows (created_at)`);
  } catch (error) {
    console.error('Startup migration (collector profile columns) failed:', error);
  }

  const ownerEmail = 'joshdlange045@gmail.com';
  // Idempotent startup seed: Joshua's exclusive reserved avatar (matched by
  // email so it works in dev and prod; only sets it if he hasn't picked one).
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`UPDATE users SET collector_avatar_key = 'reserved-sabretooth'
      WHERE lower(trim(email)) = ${ownerEmail} AND collector_avatar_key IS NULL`);
  } catch (error) {
    console.error('Startup seed (reserved-sabretooth avatar) failed:', error);
  }

  // Idempotent startup migration: users.upgraded_at + trigger that stamps the
  // first transition to a paid plan (covers Stripe, Apple/RevenueCat, and admin
  // paths without touching every route). One-time Stripe backfill for
  // pre-existing subscribers, gated by a startup_migrations marker.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS upgraded_at timestamp`);
    await runStartupDdl(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS push_enabled boolean NOT NULL DEFAULT false`);
    await runStartupDdl(sql`ALTER TABLE users ALTER COLUMN push_enabled SET DEFAULT false`);
    // Marks bulk/retro badge grants so feed backfill never turns them into
    // a wall of identical "earned the X badge" posts (Contributor incident).
    await runStartupDdl(sql`ALTER TABLE user_badges ADD COLUMN IF NOT EXISTS retro boolean NOT NULL DEFAULT false`);
    // feed_reactions had no FK to feed_events, so feed-event cleanups could
    // race a concurrent reaction insert and orphan it. Purge orphans, then
    // enforce ON DELETE CASCADE at the DB level (small table — fast DDL).
    await db.execute(sql`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'feed_reactions_feed_event_id_fk') THEN
          DELETE FROM feed_reactions WHERE feed_event_id NOT IN (SELECT id FROM feed_events);
          ALTER TABLE feed_reactions ADD CONSTRAINT feed_reactions_feed_event_id_fk
            FOREIGN KEY (feed_event_id) REFERENCES feed_events(id) ON DELETE CASCADE;
        END IF;
      END $$`);
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION set_upgraded_at() RETURNS trigger AS $$
      BEGIN
        -- Covers both INSERT (e.g. admin-created paid accounts) and UPDATE
        -- transitions to a paid plan. Never overwrites an existing/supplied value.
        IF NEW.plan = 'SUPER_HERO' AND NEW.upgraded_at IS NULL
           AND (TG_OP = 'INSERT' OR OLD.plan IS DISTINCT FROM 'SUPER_HERO') THEN
          NEW.upgraded_at := now();
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await db.execute(sql`DROP TRIGGER IF EXISTS users_set_upgraded_at ON users`);
    await db.execute(sql`CREATE TRIGGER users_set_upgraded_at BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_upgraded_at()`);
    const marker = await db.execute(sql`SELECT 1 FROM startup_migrations WHERE name = 'upgraded_at_backfill_v1'`);
    if ((marker as any).rows?.length === 0) {
      const { backfillUpgradedAtFromStripe } = await import('./services/upgradedAtBackfill');
      const result = await backfillUpgradedAtFromStripe();
      if (result.errors === 0) {
        // Only mark done on a clean pass — a transient Stripe failure must not
        // permanently exclude those users; next boot retries (idempotent:
        // only rows still NULL are touched).
        await db.execute(sql`INSERT INTO startup_migrations (name) VALUES ('upgraded_at_backfill_v1') ON CONFLICT (name) DO NOTHING`);
      }
      console.log('[UpgradedAt Backfill] Complete:', JSON.stringify(result), result.errors > 0 ? '(will retry failed users next boot)' : '');
    }
  } catch (error) {
    console.error('Startup migration (upgraded_at) failed:', error);
  }

  // Idempotent startup seed: correct Hall of Fame badge description to match
  // its actual award condition (top 10 by card count, not XP leaderboard).
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`
      UPDATE badges
      SET description = 'One of the 10 largest card collections in the Vault. A monument to dedication.',
          requirement = '{"type":"top_10_collection_count"}'::jsonb
      WHERE name = 'Hall of Fame'
        AND description = 'Unlocked when you reach the top 10 on the global leaderboard'
    `);
  } catch (error) {
    console.error('Startup seed (Hall of Fame description fix) failed:', error);
  }

  // One-time retroactive sweep: award Hall of Fame to users currently in the
  // top 10 by card count who never triggered a badge check after the
  // description fix (checkHallOfFame only fires on card adds). Quiet SQL
  // insert — no notification blast — gated by a startup_migrations marker
  // and advisory-locked so concurrent boots can't double-run it.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('hall_of_fame_retro_award_v1'))`);
      const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('hall_of_fame_retro_award_v1') ON CONFLICT (name) DO NOTHING RETURNING name`);
      if ((m as any).rows?.length > 0) {
        const ins = await tx.execute(sql`
          INSERT INTO user_badges (user_id, badge_id, retro)
          SELECT t.user_id, b.id, true
          FROM (
            SELECT user_id
            FROM user_collections
            GROUP BY user_id
            ORDER BY COUNT(*) DESC, user_id ASC
            LIMIT 10
          ) t
          CROSS JOIN (SELECT id FROM badges WHERE name = 'Hall of Fame') b
          ON CONFLICT (user_id, badge_id) DO NOTHING`);
        console.log(`[Hall of Fame Retro] Awarded Hall of Fame to ${(ins as any).rowCount ?? 0} existing top-10 collectors`);
      }
    });
  } catch (error) {
    console.error('Startup seed (Hall of Fame retro award) failed:', error);
  }

  // One-time migration: convert legacy accepted friendships into mutual
  // follows so the unified Followers/Following/Friends counts reflect them
  // (the old Add Friend system wrote to a separate table the profile header
  // never counted). Idempotent via marker + ON CONFLICT; no notifications.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.transaction(async (tx) => {
      const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('friends_follows_merge_v2') ON CONFLICT (name) DO NOTHING RETURNING name`);
      if ((m as any).rows?.length > 0) {
        const ins = await tx.execute(sql`
          INSERT INTO follows (follower_user_id, following_user_id)
          SELECT s.a, s.b FROM (
            SELECT f.requester_id AS a, f.recipient_id AS b FROM friends f
              WHERE f.status = 'accepted' AND f.requester_id <> f.recipient_id
            UNION
            SELECT f.recipient_id AS a, f.requester_id AS b FROM friends f
              WHERE f.status = 'accepted' AND f.requester_id <> f.recipient_id
          ) s
          WHERE NOT EXISTS (
            SELECT 1 FROM blocks bl
            WHERE (bl.blocker_id = s.a AND bl.blocked_user_id = s.b)
               OR (bl.blocker_id = s.b AND bl.blocked_user_id = s.a))
          ON CONFLICT (follower_user_id, following_user_id) DO NOTHING`);
        // Safety net for any env where an earlier merge ran without the block
        // filter: remove follow rows between blocked pairs.
        const del = await tx.execute(sql`
          DELETE FROM follows f USING blocks bl
          WHERE (bl.blocker_id = f.follower_user_id AND bl.blocked_user_id = f.following_user_id)
             OR (bl.blocker_id = f.following_user_id AND bl.blocked_user_id = f.follower_user_id)`);
        console.log(`[Friends Merge] Converted legacy friendships into mutual follows (+${(ins as any).rowCount ?? 0} follow rows, -${(del as any).rowCount ?? 0} blocked-pair rows)`);
      }
    });
  } catch (error) {
    console.error('Startup migration (friends→follows merge) failed:', error);
  }

  // One-time migration (Aug 2026): retire the friend-request workflow.
  // Pending requests convert to "requester follows recipient" (one-way),
  // then the legacy rows are archived (not deleted) so nothing is lost.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.transaction(async (tx) => {
      const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('pending_friend_requests_to_follows_v1') ON CONFLICT (name) DO NOTHING RETURNING name`);
      if ((m as any).rows?.length > 0) {
        const ins = await tx.execute(sql`
          INSERT INTO follows (follower_user_id, following_user_id)
          SELECT f.requester_id, f.recipient_id FROM friends f
          WHERE f.status = 'pending' AND f.requester_id <> f.recipient_id
            AND NOT EXISTS (
              SELECT 1 FROM blocks bl
              WHERE (bl.blocker_id = f.requester_id AND bl.blocked_user_id = f.recipient_id)
                 OR (bl.blocker_id = f.recipient_id AND bl.blocked_user_id = f.requester_id))
          ON CONFLICT (follower_user_id, following_user_id) DO NOTHING`);
        const upd = await tx.execute(sql`
          UPDATE friends SET status = 'archived_pending' WHERE status = 'pending'`);
        console.log(`[Friend Requests Retirement] Converted pending requests to follows (+${(ins as any).rowCount ?? 0} follows, ${(upd as any).rowCount ?? 0} rows archived)`);
      }
    });
  } catch (error) {
    console.error('Startup migration (pending requests→follows) failed:', error);
  }

  // One-time startup backfill: retroactive feed events (first cards, milestones,
  // recent badges/binders/images). Idempotent via dedupe-key ON CONFLICT, but
  // gated by a startup_migrations marker so the scan only runs once per env.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    // Image-approved events were originally emitted one per image; they now
    // collapse to one per uploader per day (UTC, matching the emit sites'
    // toISOString date). Rekey any env that already has per-image events:
    // delete the old-style rows and re-open the backfill marker so the daily
    // aggregates get rebuilt. Transactional so a crash can't strand us keyless.
    await db.transaction(async (tx) => {
      const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('feed_image_daily_v1') ON CONFLICT (name) DO NOTHING RETURNING name`);
      if ((m as any).rows?.length > 0) {
        const del = await tx.execute(sql`DELETE FROM feed_events WHERE event_type = 'image_approved' AND dedupe_key ~ '^image_approved:[0-9]+:[0-9]+$'`);
        await tx.execute(sql`DELETE FROM startup_migrations WHERE name = 'feed_backfill_v1'`);
        console.log(`[Feed] Rekeyed image-approved events to daily aggregates (removed ${(del as any).rowCount ?? 0} per-image events)`);
      }
    });
    const marker = await db.execute(sql`SELECT 1 FROM startup_migrations WHERE name = 'feed_backfill_v1'`);
    if ((marker as any).rows?.length === 0) {
      const { runFeedBackfill } = await import('./services/feedService');
      const result = await runFeedBackfill(false);
      await db.execute(sql`INSERT INTO startup_migrations (name) VALUES ('feed_backfill_v1') ON CONFLICT (name) DO NOTHING`);
      console.log('Startup backfill: feed events backfilled', JSON.stringify(result));
    }
  } catch (error) {
    console.error('Startup backfill (feed events) failed:', error);
  }

  // Idempotent startup migration: Drive → Cloudinary import history table.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`CREATE TABLE IF NOT EXISTS drive_image_imports (
      id serial PRIMARY KEY,
      drive_file_id text NOT NULL,
      drive_file_name text NOT NULL,
      drive_modified_time text,
      drive_folder_path text NOT NULL,
      card_id integer NOT NULL,
      image_type text NOT NULL,
      cloudinary_public_id text,
      cloudinary_url text,
      import_batch_id text NOT NULL,
      status text NOT NULL,
      error text,
      created_at timestamp NOT NULL DEFAULT now()
    )`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS idx_drive_image_imports_file_id ON drive_image_imports (drive_file_id)`);
  } catch (error) {
    console.error('Startup migration (drive_image_imports) failed:', error);
  }

  // Idempotent startup migration: durable Drive sync job status/progress,
  // set-level checkpoints, and sync state (Changes API cursor / baseline).
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`CREATE TABLE IF NOT EXISTS drive_sync_jobs (
      id serial PRIMARY KEY,
      batch_id text NOT NULL UNIQUE,
      job_type text NOT NULL,
      mode text NOT NULL DEFAULT 'incremental',
      status text NOT NULL,
      stage text,
      folder_listings integer NOT NULL DEFAULT 0,
      total_set_folders integer NOT NULL DEFAULT 0,
      processed_set_folders integer NOT NULL DEFAULT 0,
      current_set text,
      card_folders_processed integer NOT NULL DEFAULT 0,
      images_uploaded integer NOT NULL DEFAULT 0,
      cards_updated integer NOT NULL DEFAULT 0,
      scan_errors_count integer NOT NULL DEFAULT 0,
      skipped_sets_unchanged integer NOT NULL DEFAULT 0,
      latest_error text,
      detail jsonb,
      options jsonb,
      started_at timestamp NOT NULL DEFAULT now(),
      heartbeat_at timestamp NOT NULL DEFAULT now(),
      finished_at timestamp
    )`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS idx_drive_sync_jobs_status ON drive_sync_jobs (status)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS idx_drive_sync_jobs_started ON drive_sync_jobs (started_at DESC)`);

    await db.execute(sql`CREATE TABLE IF NOT EXISTS drive_sync_set_checkpoints (
      id serial PRIMARY KEY,
      drive_folder_id text NOT NULL UNIQUE,
      folder_name text NOT NULL,
      last_modified_time text,
      content_signature text,
      completed boolean NOT NULL DEFAULT false,
      last_scanned_at timestamp NOT NULL DEFAULT now(),
      last_batch_id text
    )`);

    await db.execute(sql`CREATE TABLE IF NOT EXISTS drive_sync_state (
      id integer PRIMARY KEY DEFAULT 1,
      changes_page_token text,
      baseline_completed_at timestamp,
      updated_at timestamp NOT NULL DEFAULT now()
    )`);

    // Recover stale "running" jobs left behind by a crashed/redeployed instance.
    // Anything running with no heartbeat in the last 5 minutes is interrupted
    // (recoverable): the advisory lock is released with the process, so a new
    // run can safely take over.
    const staleRes = await db.execute(sql`
      UPDATE drive_sync_jobs
      SET status = 'interrupted',
          latest_error = COALESCE(latest_error, 'Instance restarted or crashed before completion (recoverable)'),
          finished_at = now()
      WHERE status = 'running' AND heartbeat_at < now() - interval '5 minutes'
      RETURNING id`);
    if (staleRes.rows.length > 0) {
      console.log(`[DriveSync] Marked ${staleRes.rows.length} stale running job(s) as interrupted on startup`);
    }
  } catch (error) {
    console.error('Startup migration (drive_sync_jobs/checkpoints/state) failed:', error);
  }

  // Idempotent startup migration: soft-archive columns for duplicate card cleanup.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await runStartupDdl(sql`ALTER TABLE cards ADD COLUMN IF NOT EXISTS archived_at timestamp`);
    await runStartupDdl(sql`ALTER TABLE cards ADD COLUMN IF NOT EXISTS archive_reason text`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS idx_cards_archived_at ON cards (archived_at) WHERE archived_at IS NOT NULL`);
  } catch (error) {
    console.error('Startup migration (cards archive columns) failed:', error);
  }

  // Idempotent startup migration: fast text-search (trigram) support.
  // Ensures pg_trgm + the search indexes exist in any environment so publish
  // schema diffs never try to create them on a DB without the extension.
  try {
    const { db } = await import('./db');
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS cards_name_trgm_idx ON cards USING gin (name gin_trgm_ops)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS cards_variation_trgm_idx ON cards USING gin (variation gin_trgm_ops)`);
    await runStartupDdl(sql`CREATE INDEX IF NOT EXISTS card_sets_name_trgm_idx ON card_sets USING gin (name gin_trgm_ops)`);
  } catch (error) {
    console.error('Startup migration (pg_trgm search indexes) failed:', error);
  }

  // Heavy data-fix seeds are deferred until AFTER the server is listening —
  // in production these can take minutes of real work on first run, and the
  // deployer only waits ~60s for port 5000 to open (a 2026-08-13 publish
  // failed exactly this way). All are idempotent, marker-gated, and
  // advisory-locked, so running them post-listen (and concurrently across
  // autoscale instances) is safe; requests arriving before they finish just
  // see pre-fix data briefly.
  // Until the deferred data-fix seeds finish, reject card/collection/wishlist/
  // binder/listing/scan WRITES with a 503 so nobody can attach a card that a
  // seed is about to archive or merge away (reads stay open; seeds are
  // sub-second no-ops once their markers exist, so this window only matters on
  // a first run).
  const dataFixWriteGate = installDataFixWriteGate(app);

  const runDataFixSeeds = async () => {
    const { seedReturningCollectorBadge } = await import('./services/returningCollectorMilestone');
    await seedReturningCollectorBadge();
    if (app.get('env') === 'production' && process.env.REPLIT_DEPLOYMENT === '1') {
      try {
        const { grantReturnBadges } = await import('./seeds/grantReturnBadges');
        await grantReturnBadges();
      } catch {
        console.error('[Return badges] Grant not confirmed. Review account and badge identities.');
      }
    }
    if (!suppressAutomaticCatalogMutations()) {
      const { seedToppsChromeMarvel2026 } = await import('./seeds/seedToppsChromeMarvel2026');
      await seedToppsChromeMarvel2026();

      const { completeSapphire2025 } = await import('./seeds/completeSapphire2025');
      await completeSapphire2025();

      const { importSkyboxWizardChromium1996 } = await import('./seeds/importSkyboxWizardChromium1996');
      await importSkyboxWizardChromium1996();

      const { importFirstCoversII1991 } = await import('./seeds/importFirstCoversII1991');
      await importFirstCoversII1991();

      const { restoreWolverineThenTilNow } = await import('./seeds/restoreWolverineThenTilNow');
      await restoreWolverineThenTilNow();
      const { resetSilverSpectrumAutographImages } = await import('./seeds/resetSilverSpectrumAutographImages');
      await resetSilverSpectrumAutographImages();
      const { correctMasterpiecesBuybackCount } = await import('./seeds/correctMasterpiecesBuybackCount');
      await correctMasterpiecesBuybackCount();
      const { resetRedSpectrumImages } = await import('./seeds/resetRedSpectrumImages');
      await resetRedSpectrumImages();
      const { updateOwnerUpcomingPreviews } = await import('./seeds/updateOwnerUpcomingPreviews');
      await updateOwnerUpcomingPreviews();

      const { importJimLee1990 } = await import('./seeds/importJimLee1990');
      await importJimLee1990();
      const { importFleerXMenWalmart1996 } = await import('./seeds/importFleerXMenWalmart1996');
      await importFleerXMenWalmart1996();

      const { importGhostRiderIIGlow1992 } = await import('./seeds/importGhostRiderIIGlow1992');
      await importGhostRiderIIGlow1992();

      const { importCrossoverChecklists1993 } = await import('./seeds/importCrossoverChecklists1993');
      await importCrossoverChecklists1993();

      const { importFoxKids1995 } = await import('./seeds/importFoxKids1995');
      await importFoxKids1995();

      const { repairToppsChromeMarvel2025 } = await import('./seeds/repairToppsChromeMarvel2025');
      await repairToppsChromeMarvel2025();

      // Add-only catalog import; includes all checklist rows and the supplied thumbnail.
      const { importToppsVaultMarvel2026 } = await import('./seeds/importToppsVaultMarvel2026');
      await importToppsVaultMarvel2026();
      const { addVaultFromTheSetAutographs2026 } = await import('./seeds/addVaultFromTheSetAutographs2026');
      await addVaultFromTheSetAutographs2026();
      const { repairToppsNeon2026 } = await import('./seeds/repairToppsNeon2026');
      await repairToppsNeon2026();
      const { addNeonSnapVariants2026 } = await import('./seeds/addNeonSnapVariants2026');
      await addNeonSnapVariants2026();
      const { addNeonMagenta2026 } = await import('./seeds/addNeonMagenta2026');
      await addNeonMagenta2026();
      // Owner checklist: Sparkle parallel of the 200-card base, with the owner's Warlock #126 photo.
      const { addNeonSparkle2026 } = await import('./seeds/addNeonSparkle2026');
      await addNeonSparkle2026();
      // Owner checklist: unnumbered 1994 Flair base cards #135–149.
      const { addFlair1994MissingBase } = await import('./seeds/addFlair1994MissingBase');
      await addFlair1994MissingBase();
      // Owner-approved early release: full 2026 Topps Chrome Marvel Studios checklist
      // (retires its upcoming announcement) with Cyclops and Doctor Doom starter images.
      const { releaseToppsChromeMarvelStudios2026 } = await import('./seeds/releaseToppsChromeMarvelStudios2026');
      const { retryCatalogTransaction } = await import('./seeds/retryCatalogTransaction');
      await retryCatalogTransaction(async () => { await releaseToppsChromeMarvelStudios2026(); });
      const { releaseSpiderManRally } = await import('./seeds/releaseSpiderManRally');
      await retryCatalogTransaction(async () => { await releaseSpiderManRally(); });
      const { populateOverPower1996 } = await import('./seeds/populateOverPower1996');
      await retryCatalogTransaction(async () => { await populateOverPower1996(); });
      const { releaseMagicSuperHeroes } = await import('./seeds/releaseMagicSuperHeroes');
      await retryCatalogTransaction(async () => { await releaseMagicSuperHeroes(); });
      const { fillChrome2025Inserts } = await import("./seeds/fillChrome2025Inserts");
      await retryCatalogTransaction(async () => { await fillChrome2025Inserts(); });
      const { populateMarvelStaff } = await import("./seeds/populateMarvelStaff");
      await retryCatalogTransaction(async () => { await populateMarvelStaff(); });
      const { populateFamilyReunion1990 } = await import("./seeds/populateFamilyReunion1990");
      await retryCatalogTransaction(async () => { await populateFamilyReunion1990(); });
      const { populateJimLeeII1991 } = await import("./seeds/populateJimLeeII1991");
      await retryCatalogTransaction(async () => { await populateJimLeeII1991(); });
      const { populateCrunchNMunch1994 } = await import("./seeds/populateCrunchNMunch1994");
      await retryCatalogTransaction(async () => { await populateCrunchNMunch1994(); });
      const { populateWalletCards1995 } = await import("./seeds/populateWalletCards1995");
      await retryCatalogTransaction(async () => { await populateWalletCards1995(); });
      const { populateZiploc1995 } = await import("./seeds/populateZiploc1995");
      await retryCatalogTransaction(async () => { await populateZiploc1995(); });
      const { populateMasterPrints2001 } = await import("./seeds/populateMasterPrints2001");
      await retryCatalogTransaction(async () => { await populateMasterPrints2001(); });
      const { populateAnimatedGuardians2015 } = await import("./seeds/populateAnimatedGuardians2015");
      await retryCatalogTransaction(async () => { await populateAnimatedGuardians2015(); });
      const { populateMarvelCyber2020 } = await import("./seeds/populateMarvelCyber2020");
      await retryCatalogTransaction(async () => { await populateMarvelCyber2020(); });
      const { finishEmptyListings2026, archiveQuantumania2024 } = await import("./seeds/finishEmptyListings2026");
      await retryCatalogTransaction(async () => { await finishEmptyListings2026(); });
      await retryCatalogTransaction(async () => { await archiveQuantumania2024(); });
      const { populateWomenOfMarvel2008 } = await import("./seeds/populateWomenOfMarvel2008");
      await retryCatalogTransaction(async () => { await populateWomenOfMarvel2008(); });
      const { populateFleerSpiderMan1997, addFleerRose1997 } = await import("./seeds/populateFleerSpiderMan1997");
      await retryCatalogTransaction(async () => { await populateFleerSpiderMan1997(); });
      await retryCatalogTransaction(async () => { await addFleerRose1997(); });
      const { completeInfinityWar2018 } = await import("./seeds/completeInfinityWar2018");
      await retryCatalogTransaction(async () => { await completeInfinityWar2018(); });
      const { completeIronMan2010 } = await import("./seeds/completeIronMan2010");
      await retryCatalogTransaction(async () => { await completeIronMan2010(); });
      const { completeX2United2003 } = await import("./seeds/completeX2United2003");
      await retryCatalogTransaction(async () => { await completeX2United2003(); });
      const { completeSpiderMan3 } = await import("./seeds/completeSpiderMan3");
      await retryCatalogTransaction(async () => { await completeSpiderMan3(); });
      const { completeCivilWar2016 } = await import("./seeds/completeCivilWar2016");
      await retryCatalogTransaction(async () => { await completeCivilWar2016(); });
      // Owner checklist: 2002 Topps Spider-Man base #81–100 (runs before the
      // Spider-Man checklist repair, which now expects all 100).
      const { addTopps2002SpiderManBase81to100 } = await import('./seeds/addTopps2002SpiderManBase81to100');
      await addTopps2002SpiderManBase81to100();
      // Folds duplicate 2016 What If... Autograph/Printing Plate buckets; awaited inside the write gate.
      const { repairMasterpiecesWhatIf2016 } = await import('./seeds/repairMasterpiecesWhatIf2016');
      await repairMasterpiecesWhatIf2016();

      // Idempotent duplicate/relocation repair: consolidate legacy set twins and
      // repoint every live card reference before archived source cards disappear
      // from normal browsing. This must be awaited under the write gate above.
      try {
        const { mergeDuplicateLegacySets } = await import('./seeds/mergeDuplicateLegacySets');
        await mergeDuplicateLegacySets();
        const { repairUltraXMenChromium1995 } = await import('./seeds/repairUltraXMenChromium1995');
        await repairUltraXMenChromium1995();
        const { completeXMenArchives2009 } = await import('./seeds/completeXMenArchives2009');
        await completeXMenArchives2009();
        const { repairSpiderManChecklists } = await import('./seeds/repairSpiderManChecklists');
        await repairSpiderManChecklists();
        const { repairOwnerBaseAudit } = await import('./seeds/repairOwnerBaseAudit');
        await repairOwnerBaseAudit();
        const { completeVintageAndGold1994 } = await import('./seeds/completeVintageAndGold1994');
        await completeVintageAndGold1994();
        const { completeOvaltine1983 } = await import('./seeds/completeOvaltine1983');
        await completeOvaltine1983();
        const { completeLegends2010 } = await import('./seeds/completeLegends2010');
        await completeLegends2010();
        const { completeLegends2011 } = await import('./seeds/completeLegends2011');
        await completeLegends2011();
        const { completeLegends2012 } = await import('./seeds/completeLegends2012');
        await completeLegends2012();
        const { completeLegends2013 } = await import('./seeds/completeLegends2013');
        await completeLegends2013();
        const { seedLegendsThumbnails } = await import('./seeds/legendsThumbnails');
        await seedLegendsThumbnails();
        const { removeOwnerApprovedEmptySets } = await import('./seeds/removeOwnerApprovedEmptySets');
        await removeOwnerApprovedEmptySets();
      } catch (error) {
        console.error('Startup repair (legacy set merge) failed:', error);
        throw error;
      }

      // Idempotent startup repair: restore curated card images that the Aug 4
      // legacy duplicate-set merge left on the archived twin (ledger-guarded,
      // never re-touches a card an admin fixed by hand).
      try {
        const { restoreTwinMergeImages } = await import('./seeds/restoreTwinMergeImages');
        await restoreTwinMergeImages();
      } catch (error) {
        console.error('Startup repair (merge image restore) failed:', error);
      }

      // One-time owner-approved restore (Dec 2026) of the 27 imported / Image
      // Admin images the merge image repair overwrote before its protection fix.
      // Ledger-matched and only while the card still shows the wrong image.
      try {
        const { restoreOverwrittenApprovedImages } = await import('./seeds/restoreOverwrittenApprovedImages');
        await restoreOverwrittenApprovedImages();
      } catch (error) {
        console.error('Startup repair (approved image restore) failed:', error);
      }

      // Idempotent startup fix: 2025 Topps Chrome Marvel Studios checklist —
      // completes the 200-card base + parallels, relocates mislabeled parallel
      // strays, dedupes The Snap Variations (slug-matched, safe in dev and prod).
      try {
        const { fixTcms2025Checklist } = await import('./seeds/fixTcms2025Checklist');
        await fixTcms2025Checklist();
      } catch (error) {
        console.error('Startup fix (TCMS 2025 checklist) failed:', error);
      }

      // Idempotent startup fix: 2025 Topps Chrome Marvel Studios INSERT sets —
      // strips "[Color]"/"#XX-N" decorations from card names, moving each row to
      // its correct insert/parallel set or merging it into the existing clean row
      // (slug-matched, marker-gated, safe in dev and prod).
      try {
        const { fixTcms2025Inserts } = await import('./seeds/fixTcms2025Inserts');
        await fixTcms2025Inserts();
      } catch (error) {
        console.error('Startup fix (TCMS 2025 inserts) failed:', error);
      }

      // Idempotent startup fix: parallel cards that leaked into base/insert set
      // checklists across all products — moves them to their correct parallel sets
      // (creating sets where missing), strips self-labelling decorations, and
      // archives ambiguous Printing Plate entries (marker-gated, dev + prod safe).
      try {
        const { fixParallelLeaks } = await import('./seeds/fixParallelLeaks');
        await fixParallelLeaks();
      } catch (error) {
        console.error('Startup fix (parallel leaks) failed:', error);
      }

      // Only remove the approved, empty duplicates. Leave every listing intact on drift.
      try {
        const { removeEmptySubsetTwins } = await import('./seeds/removeEmptySubsetTwins');
        await retryCatalogTransaction(async () => { await removeEmptySubsetTwins(); });
      } catch (error) {
        console.error('Empty subset cleanup deferred; review the verified pairs:', error);
      }

      try {
        const { reconcileAura2025 } = await import("./seeds/reconcileAura2025");
        await retryCatalogTransaction(async () => { await reconcileAura2025(); });
      } catch (error) {
        console.error('Aura reconciliation rolled back; review catalog before retry:', error);
      }

      // Idempotent startup fix: 2026 Topps Chrome Superfractor — merges the 200
      // junk one-card "Superfractor 1/N" subsets into the single canonical
      // Superfractor subset, repointing owned copies (marker-gated, dev + prod).
      try {
        if (allowSuperfractorDuplicateRepair()) {
          const { fixSuperfractor2026JunkSets } = await import('./seeds/fixSuperfractor2026JunkSets');
          await fixSuperfractor2026JunkSets();
        } else {
          console.log('[Superfractor 2026 Fix] Disabled; explicit maintenance opt-in required.');
        }
      } catch (error) {
        console.error('Startup fix (2026 Superfractor junk sets) failed:', error);
      }
    }

    // Idempotent badge/feed seeds (deferred post-listen — bulk aggregations
    // must never delay the deploy health check):
    try {
      await (await import("./pricing/value-scout")).ensureValueScout();
      const { db } = await import('./db');
      const { sql } = await import('drizzle-orm');

      // Contributor badge v2 (atomic): create badge + retro-award existing
      // qualifying uploaders (quiet, retro=true) + delete ONLY the retro
      // cohort's bulk "earned the Contributor badge" feed posts — all in one
      // locked transaction so a genuine live earn during a rolling deploy can
      // never be mislabeled retro or have its post deleted. Reactions vanish
      // via the feed_reactions ON DELETE CASCADE FK.
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('contributor_badge_seed_v2'))`);
        const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('contributor_badge_seed_v2') ON CONFLICT (name) DO NOTHING RETURNING name`);
        if ((m as any).rows?.length > 0) {
          await tx.execute(sql`
            INSERT INTO badges (name, description, category, requirement, rarity, points, unlock_hint, is_active, icon_url)
            SELECT 'Contributor', 'Community builder! Contributed 3+ approved card images to the Vault.',
              'Achievement', '{"type":"approved_images","count":3}', 'silver', 25,
              'Upload card images and get 3 of them approved', true, '/badge_images/contributor.png'
            WHERE NOT EXISTS (SELECT 1 FROM badges WHERE name = 'Contributor')`);
          await tx.execute(sql`UPDATE badges SET icon_url = '/badge_images/contributor.png' WHERE name = 'Contributor' AND (icon_url IS NULL OR icon_url = '')`);
          const cohort = await tx.execute(sql`
            INSERT INTO user_badges (user_id, badge_id, retro)
            SELECT p.user_id, b.id, true
            FROM (SELECT user_id FROM pending_card_images WHERE status = 'approved' GROUP BY user_id HAVING COUNT(*) >= 3) p
            CROSS JOIN (SELECT id FROM badges WHERE name = 'Contributor') b
            ON CONFLICT (user_id, badge_id) DO NOTHING
            RETURNING user_id`);
          const cohortIds = ((cohort as any).rows ?? []).map((r: any) => Number(r.user_id));
          if (cohortIds.length > 0) {
            const del = await tx.execute(sql`
              DELETE FROM feed_events fe USING badges b
              WHERE fe.event_type = 'badge_earned' AND fe.related_id = b.id AND b.name = 'Contributor'
                AND fe.user_id IN (SELECT unnest(ARRAY[${sql.join(cohortIds.map((id: number) => sql`${id}`), sql`, `)}]::int[]))`);
            console.log(`[Contributor Seed v2] Retro-awarded ${cohortIds.length}, removed ${(del as any).rowCount ?? 0} bulk feed posts`);
          }
        }
      });

      // One-time feed cleanup: "reached 100 cards" milestone posts duplicated
      // the Hundred Club badge post; 100 was removed from live milestones.
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('hundred_club_milestone_dupe_cleanup_v1'))`);
        const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('hundred_club_milestone_dupe_cleanup_v1') ON CONFLICT (name) DO NOTHING RETURNING name`);
        if ((m as any).rows?.length > 0) {
          const del = await tx.execute(sql`
            DELETE FROM feed_events
            WHERE event_type = 'collection_milestone' AND dedupe_key LIKE 'collection_milestone:%:100'`);
          console.log(`[Hundred Club Dupe Cleanup] Removed ${(del as any).rowCount ?? 0} duplicate 100-card milestone posts`);
        }
      });

      // New collection-count badges (Joshua's artwork, Aug 2026): Round 50,
      // Round 250, No Longer a Sidekick (500). Replaces the plain
      // collection_milestone feed posts at those thresholds. Existing
      // qualifying collectors are retro-awarded quietly (retro=true).
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('collection_badges_50_250_500_v1'))`);
        const m = await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES ('collection_badges_50_250_500_v1') ON CONFLICT (name) DO NOTHING RETURNING name`);
        if ((m as any).rows?.length > 0) {
          const newBadges = [
            { name: 'Round 50', value: 50, rarity: 'bronze', points: 15, icon: '/badge_images/round_50.png', desc: 'Fifty strong! Reached 50 cards in your collection.', hint: 'Collect 50 cards' },
            { name: 'Round 250', value: 250, rarity: 'gold', points: 50, icon: '/badge_images/round_250.png', desc: 'Serious stacker! Reached 250 cards in your collection.', hint: 'Collect 250 cards' },
            { name: 'No Longer a Sidekick', value: 500, rarity: 'gold', points: 100, icon: '/badge_images/no_longer_a_sidekick.png', desc: 'Hero status! Reached 500 cards in your collection.', hint: 'Collect 500 cards' },
          ];
          for (const nb of newBadges) {
            await tx.execute(sql`
              INSERT INTO badges (name, description, category, requirement, rarity, points, unlock_hint, is_active, icon_url)
              SELECT ${nb.name}, ${nb.desc}, 'Collection', ${JSON.stringify({ type: 'collection_count', value: nb.value })},
                ${nb.rarity}, ${nb.points}, ${nb.hint}, true, ${nb.icon}
              WHERE NOT EXISTS (SELECT 1 FROM badges WHERE name = ${nb.name})`);
            const ins = await tx.execute(sql`
              INSERT INTO user_badges (user_id, badge_id, retro)
              SELECT t.user_id, b.id, true
              FROM (SELECT user_id FROM user_collections GROUP BY user_id HAVING COUNT(*) >= ${nb.value}) t
              CROSS JOIN (SELECT id FROM badges WHERE name = ${nb.name}) b
              ON CONFLICT (user_id, badge_id) DO NOTHING`);
            console.log(`[Collection Badges] ${nb.name}: retro-awarded ${(ins as any).rowCount ?? 0} collectors (quiet)`);
          }
        }
      });
    } catch (error) {
      console.error('Startup seed (badge/feed fixes) failed:', error);
    } finally {
      // Noncritical seeds above log and continue. Reaching this point means the
      // required card merge completed (or was intentionally suppressed for the
      // local catalog snapshot), so card-reference writes are safe.
      dataFixWriteGate.markReady();
    }
  };

  // Idempotent startup fix: user collection/wishlist/binder rows still pointing
  // at archived (merged-away) cards — repoints them to the canonical card
  // embedded in archive_reason, merging quantities where the user already owns
  // the canonical (prod had ~39 such rows from the legacy set-merge passes).
  try {
    const { fixArchivedCollectionRows } = await import('./seeds/fixArchivedCollectionRows');
    await fixArchivedCollectionRows();
  } catch (error) {
    console.error('Startup fix (archived collection rows) failed:', error);
  }

  const { registerRoutes } = await import("./routes");
  await registerRoutes(app, server);

  // Production-only, safe account recovery: Firebase identities with no user
  // row and no existing email match are restored before the app becomes ready.
  // Same-email identities are deliberately skipped to avoid unsafe merges.
  if (app.get("env") === "production") {
    const { recoverSafeFirebaseOnlyAccounts } = await import("./services/firebaseUserRecovery");
    const maxRecoveryAttempts = 5;
    for (let attempt = 1; attempt <= maxRecoveryAttempts; attempt += 1) {
      try {
        const recovery = await recoverSafeFirebaseOnlyAccounts();
        console.log(
          `[Firebase Recovery] scanned=${recovery.scanned} created=${recovery.created} ` +
          `converged=${recovery.converged} email_conflicts_skipped=${recovery.skippedEmailConflict} ` +
          `missing_email_skipped=${recovery.skippedMissingEmail} failed=${recovery.failed} ` +
          `already_completed=${recovery.alreadyCompleted}`,
        );
        if (recovery.failed > 0) {
          throw new Error(`${recovery.failed} safe account recovery write(s) failed`);
        }
        break;
      } catch (error) {
        console.error(
          `[Firebase Recovery] Required startup recovery attempt ${attempt}/${maxRecoveryAttempts} failed:`,
          error,
        );
        if (attempt === maxRecoveryAttempts) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000 * (2 ** (attempt - 1))));
      }
    }
  }

  // Start background services
  console.log('Starting background services...');
  // Background pricing disabled to conserve eBay API calls
  // Only run when explicitly needed via admin interface
  // startBackgroundPricing();
  console.log('Background services started successfully (image and pricing services disabled)');

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error('Server error:', err);
    res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  const { setupVite, serveStatic } = await import("./vite");
  if (app.get("env") === "development" && !process.argv.includes("--phone-preview")) {
    await setupVite(app, server);
  } else {
    serveStatic(app, app.get("env") === "development" ? "dist/public" : undefined);
  }

  // Publication-only verification award, not live qualification or history.
  if (app.get('env') === 'production' && process.env.REPLIT_DEPLOYMENT === '1') {
    try {
      const { awardOwnerPicture } = await import('./services/picturePerfect');
      const outcome = await awardOwnerPicture(ownerEmail);
      if (outcome !== 'complete') log(`[Picture Perfect] owner verification: ${outcome}`);
    } catch {
      console.error('[Picture Perfect] owner verification failed; no partial award, retry on next startup');
    }
  }
  startupGate.markReady();
  log(`application ready on port ${port}`);

  // The recovery email describes this deployment as fixed, so it must never
  // start until routes, static assets, and the startup gate are all ready.
  import('./services/onboardingCompensation')
    .then(({ startOnboardingCompensationWorker }) => {
      startOnboardingCompensationWorker();
    })
    .catch((error) => {
      console.error('[OnboardingCompensation] Failed to schedule worker:', error);
    });

  // Kick off the heavy data-fix seeds now that the app is ready (see
  // runDataFixSeeds above — deferred so slow first runs can't fail startup).
  runDataFixSeeds().then(() => {
    catalogReadCache.invalidate();
  }).catch((error) => {
    dataFixWriteGate.markFailed();
    console.error('Deferred data-fix seeds failed:', error);
  });


    // Nightly pricing backfill: prices cards that have an image but no
    // pricing data yet — up to 1,000/night at 3 AM CT (see ebay-pricing.ts).
    import('./ebay-pricing').then(({ startNightlyPricingBackfillCron }) => {
      startNightlyPricingBackfillCron();
    }).catch((error) => {
      console.error('Failed to start nightly pricing backfill cron:', error);
    });

    // Daily Market Trends snapshot: 6 AM CT, exclusive across instances, one
    // eBay call at most (see market-trends-snapshot.ts).
    Promise.all([import('./market-trends-snapshot'), import('./market-trends-service')])
      .then(([{ startMarketTrendsSnapshotCron }, { marketTrendsService }]) => {
        startMarketTrendsSnapshotCron(marketTrendsService.recentSample);
      }).catch((error) => {
        console.error('Failed to start Market Trends snapshot scheduler:', error);
      });

    // Development-only experiment data must never ship. Report it on every
    // production boot so the first publish confirms the deploy payload.
    if (process.env.NODE_ENV === 'production') {
      const devOnly = ['.local', '.pythonlibs', 'pyproject.toml', 'uv.lock'].filter(entry => fs.existsSync(entry));
      if (devOnly.length) console.warn(`[deploy-check] Development-only paths present in deployment: ${devOnly.join(', ')}`);
      else console.log('[deploy-check] No development-only paths in deployment.');
    }

    // Visual-index schema lives in shared/schema.ts (applied by the publish
    // migration), not startup DDL. The worker loads only when explicitly enabled.
    if (process.env.CATALOG_VISUAL_INDEX_ENABLED === 'true') {
      import('./services/catalogVisual').then(({ startCatalogVisualIndexWorker }) => {
        startCatalogVisualIndexWorker();
      }).catch((error) => {
        console.error('[CatalogVisual] Image index worker failed to start:', error);
      });
    }

    // External → Cloudinary image migration worker: continuously (paced)
    // copies all externally-hosted card images (PriceCharting, COMC, eBay, …)
    // into our Cloudinary account until none remain (see services/imageMigration.ts).
    if (!suppressAutomaticCatalogMutations()) import('./services/imageMigration').then(({ startImageMigrationWorker }) => {
      startImageMigrationWorker();
    }).catch((error) => {
      console.error('Failed to start image migration cron:', error);
    });

  // Handle uncaught exceptions and unhandled rejections to prevent crashes
  process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error);
    console.log('Application will continue running...');
  });

  process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
    console.log('Application will continue running...');
  });
})().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
