import type { Pool, PoolClient } from "pg";

/**
 * Nightly eBay pricing: candidate selection, per-card retry state, owner-
 * approved invalidation of demonstrably wrong historical values, and run
 * history for the admin tools.
 *
 * Every table here is also declared in shared/schema.ts so publishing never
 * treats it as obsolete. The runtime DDL only runs when something is missing
 * (no-op ALTER/CREATE INDEX statements still take table locks).
 */

type Q = Pick<Pool | PoolClient, "query">;

// ---------------------------------------------------------------------------
// Configuration (environment variables; no code change needed to tune)
// ---------------------------------------------------------------------------

const int = (name: string, fallback: number, min = 0) => {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= min ? n : fallback;
};

export type Tier = "P1" | "P2" | "P3" | "P4" | "P5" | "P6";
export const TIERS: Tier[] = ["P1", "P2", "P3", "P4", "P5", "P6"];

export interface NightlyConfig {
  cardLimit: number;
  callBudget: number;
  delayMs: number;
  ownedRefreshDays: number;
  demandRefreshDays: number;
  catalogRefreshDays: number;
  noMatchBackoffDays: number[];
  providerErrorRetryHours: number;
  metadataRetryDays: number;
  /** A card attempted this recently is never picked again (any outcome). */
  minHoursBetweenAttempts: number;
  /** Guaranteed share (percent of cardLimit) per tier; unused share flows down in priority order. */
  tierShares: Record<Tier, number>;
}

export function nightlyConfig(): NightlyConfig {
  const backoff = (process.env.PRICING_NO_MATCH_BACKOFF_DAYS ?? "7,30,90")
    .split(",").map(s => Number(s.trim())).filter(n => Number.isFinite(n) && n > 0);
  const shares: Record<Tier, number> = { P1: 100, P2: 40, P3: 30, P4: 10, P5: 10, P6: 10 };
  for (const part of (process.env.PRICING_TIER_SHARES ?? "").split(",")) {
    const [k, v] = part.split(":").map(s => s.trim());
    if (TIERS.includes(k as Tier) && Number.isFinite(Number(v)) && Number(v) >= 0) shares[k as Tier] = Number(v);
  }
  return {
    cardLimit: int("PRICING_NIGHTLY_CARD_LIMIT", 2500, 0),
    callBudget: int("PRICING_NIGHTLY_CALL_BUDGET", 3000, 0),
    delayMs: int("PRICING_NIGHTLY_DELAY_MS", 5000, 0),
    ownedRefreshDays: int("PRICING_REFRESH_OWNED_DAYS", 30, 1),
    demandRefreshDays: int("PRICING_REFRESH_DEMAND_DAYS", 60, 1),
    catalogRefreshDays: int("PRICING_REFRESH_CATALOG_DAYS", 90, 1),
    noMatchBackoffDays: backoff.length ? backoff : [7, 30, 90],
    providerErrorRetryHours: int("PRICING_PROVIDER_ERROR_RETRY_HOURS", 24, 1),
    metadataRetryDays: int("PRICING_METADATA_RETRY_DAYS", 90, 1),
    minHoursBetweenAttempts: int("PRICING_MIN_HOURS_BETWEEN_ATTEMPTS", 20, 0),
    tierShares: shares,
  };
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const ready = new WeakMap<object, Promise<void>>();

export function ensurePricingStateSchema(pool: Pool): Promise<void> {
  let p = ready.get(pool);
  if (!p) {
    p = (async () => {
      const db = await pool.connect();
      try {
        const { rows: [found] } = await db.query(`SELECT
          to_regclass('card_pricing_state') IS NOT NULL AS state,
          to_regclass('card_pricing_state_next_idx') IS NOT NULL AS state_idx,
          to_regclass('card_price_invalidations') IS NOT NULL AS inval,
          to_regclass('card_price_invalidations_card_idx') IS NOT NULL AS inval_idx,
          to_regclass('pricing_nightly_runs') IS NOT NULL AS runs`);
        if (Object.values(found).every(Boolean)) return;
        await db.query("BEGIN");
        await db.query("SELECT pg_advisory_xact_lock(78441,0)");
        await db.query(`CREATE TABLE IF NOT EXISTS card_pricing_state (
          card_id integer PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
          last_attempt_at timestamptz, last_outcome text, last_success_at timestamptz,
          consecutive_no_match integer NOT NULL DEFAULT 0,
          next_eligible_at timestamptz, last_error text,
          review_flag text, review_flagged_at timestamptz,
          updated_at timestamptz NOT NULL DEFAULT now())`);
        await db.query(`CREATE INDEX IF NOT EXISTS card_pricing_state_next_idx ON card_pricing_state(next_eligible_at)`);
        await db.query(`CREATE TABLE IF NOT EXISTS card_price_invalidations (
          id serial PRIMARY KEY,
          card_id integer NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
          original_price numeric(12,2) NOT NULL, original_sales_count integer,
          original_last_fetched timestamptz, original_method text, original_confidence text,
          original_recent_sales text[],
          reason text NOT NULL, evidence text, invalidated_by text NOT NULL,
          invalidated_at timestamptz NOT NULL DEFAULT now(),
          restored_at timestamptz, restored_price numeric(12,2))`);
        await db.query(`CREATE INDEX IF NOT EXISTS card_price_invalidations_card_idx ON card_price_invalidations(card_id)`);
        await db.query(`CREATE TABLE IF NOT EXISTS pricing_nightly_runs (
          id serial PRIMARY KEY, run_id text NOT NULL,
          started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
          status text NOT NULL, stop_reason text,
          attempted integer NOT NULL DEFAULT 0, estimates integer NOT NULL DEFAULT 0,
          limited integer NOT NULL DEFAULT 0, no_match integer NOT NULL DEFAULT 0,
          preserved integer NOT NULL DEFAULT 0, skipped_metadata integer NOT NULL DEFAULT 0,
          provider_errors integer NOT NULL DEFAULT 0, restored integer NOT NULL DEFAULT 0,
          api_calls integer NOT NULL DEFAULT 0, tiers jsonb)`);
        await db.query("COMMIT");
      } catch (e) {
        await db.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        db.release();
      }
    })().catch(e => { ready.delete(pool); throw e; });
    ready.set(pool, p);
  }
  return p;
}

// ---------------------------------------------------------------------------
// Candidate selection
// ---------------------------------------------------------------------------

export interface Candidate { cardId: number; tier: Tier; owners: number }

/**
 * One row per distinct catalog card. Ownership counts distinct collectors, so
 * a card is priced once for everyone who owns it. Each tier is limited to
 * its guaranteed share first, then leftover capacity is filled in priority
 * order, so lower tiers are never starved while higher tiers have work.
 *
 * Within a tier: cards owned by more collectors first (capped at 5 so the
 * long tail still rotates), then round-robin across each card's anchor
 * collector so one very large collection cannot fill the night, then the
 * card that has waited longest.
 */
export async function selectNightlyCandidates(
  q: Q, config: NightlyConfig = nightlyConfig(), opts: { onlyCardIds?: number[]; soldDisplayDays?: number } = {},
): Promise<Candidate[]> {
  if (config.cardLimit <= 0) return [];
  const soldDays = opts.soldDisplayDays ?? Number(process.env.SOLDGRAPH_DISPLAY_MAX_AGE_DAYS ?? 30);
  const { rows } = await q.query(`
    WITH owned AS (
      SELECT card_id, count(DISTINCT user_id)::int AS owners, min(user_id) AS anchor
      FROM user_collections WHERE quantity > 0 GROUP BY card_id
    ),
    demand AS (
      SELECT card_id FROM user_wishlists
      UNION SELECT card_id FROM soldgraph_price_demand WHERE requested_at > now() - interval '30 days'
    ),
    base AS (
      SELECT c.id AS card_id, coalesce(o.owners, 0) AS owners, o.anchor,
        p.avg_price, p.method, p.confidence, p.last_fetched,
        st.review_flag, st.last_attempt_at,
        (d.card_id IS NOT NULL) AS demanded,
        (sg.card_id IS NOT NULL AND sg.refreshed_at >= now() - $3 * interval '1 day'
          AND jsonb_typeof(sg.result->'median') = 'number' AND (sg.result->>'median')::numeric > 0
          AND coalesce((sg.result->>'usableCount')::numeric, 0) > 0) AS sold_ok
      FROM cards c
      JOIN card_sets s ON s.id = c.set_id
      JOIN main_sets m ON m.id = s.main_set_id
      LEFT JOIN owned o ON o.card_id = c.id
      LEFT JOIN card_price_cache p ON p.card_id = c.id
      LEFT JOIN card_pricing_state st ON st.card_id = c.id
      LEFT JOIN demand d ON d.card_id = c.id
      LEFT JOIN soldgraph_price_cache sg ON sg.card_id = c.id
      WHERE c.archived_at IS NULL AND s.archived_at IS NULL AND s.is_active
        AND m.archived_at IS NULL AND m.is_active
        AND ($4::int[] IS NULL OR c.id = ANY($4::int[]))
        AND (st.next_eligible_at IS NULL OR st.next_eligible_at <= now())
        AND (st.last_attempt_at IS NULL OR st.last_attempt_at < now() - $5 * interval '1 hour')
    ),
    tiered AS (
      SELECT *, CASE
        WHEN review_flag IS NOT NULL OR confidence = 'invalidated' THEN 'P1'
        WHEN sold_ok THEN NULL
        WHEN owners > 0 AND (avg_price IS NULL OR avg_price <= 0) THEN 'P2'
        WHEN owners > 0 AND method IS NULL THEN 'P3'
        WHEN owners > 0 AND last_fetched < now() - $6 * interval '1 day' THEN 'P4'
        WHEN owners > 0 THEN NULL
        WHEN demanded AND (avg_price IS NULL OR avg_price <= 0 OR last_fetched < now() - $7 * interval '1 day') THEN 'P5'
        WHEN demanded THEN NULL
        WHEN avg_price IS NULL OR last_fetched < now() - $8 * interval '1 day' THEN 'P6'
      END AS tier
      FROM base
    ),
    ranked AS (
      SELECT card_id, tier, owners,
        row_number() OVER (PARTITION BY tier ORDER BY
          least(owners, 5) DESC,
          rr, coalesce(last_attempt_at, '-infinity'::timestamptz), last_fetched NULLS FIRST, card_id) AS pos
      FROM (SELECT *, row_number() OVER (PARTITION BY tier, least(owners, 5), coalesce(anchor, card_id)
              ORDER BY coalesce(last_attempt_at, '-infinity'::timestamptz), last_fetched NULLS FIRST, card_id) AS rr
            FROM tiered WHERE tier IS NOT NULL) t
    ),
    shares AS (
      SELECT * FROM jsonb_each_text($2::jsonb) AS s(tier, pct)
    ),
    guaranteed AS (
      SELECT r.*, (r.pos <= ceil($1 * s.pct::numeric / 100)) AS in_share FROM ranked r JOIN shares s ON s.tier = r.tier
    )
    SELECT card_id AS "cardId", tier, owners FROM guaranteed
    ORDER BY in_share DESC, tier, pos
    LIMIT $1`,
    [config.cardLimit, JSON.stringify(config.tierShares), soldDays, opts.onlyCardIds ?? null,
      config.minHoursBetweenAttempts, config.ownedRefreshDays, config.demandRefreshDays, config.catalogRefreshDays]);
  // Process in priority order regardless of which allocation admitted the card.
  return rows.sort((a: Candidate, b: Candidate) => a.tier.localeCompare(b.tier));
}

// ---------------------------------------------------------------------------
// Outcomes and retry backoff
// ---------------------------------------------------------------------------

export type PricingOutcome =
  | "estimate" | "limited" | "no_match" | "no_match_preserved"
  | "insufficient_metadata" | "provider_error" | "quota_exhausted" | "ineligible";

export function nextEligibleAt(outcome: PricingOutcome, consecutiveNoMatch: number, config: NightlyConfig, now = new Date()): Date | null {
  const days = (d: number) => new Date(now.getTime() + d * 86400000);
  switch (outcome) {
    case "estimate": case "limited": return null;
    case "no_match": case "no_match_preserved": {
      const steps = config.noMatchBackoffDays;
      return days(steps[Math.min(Math.max(consecutiveNoMatch, 1), steps.length) - 1]);
    }
    case "insufficient_metadata": return days(config.metadataRetryDays);
    case "provider_error": return new Date(now.getTime() + config.providerErrorRetryHours * 3600000);
    default: return null;
  }
}

/**
 * Record one background attempt. Quota exhaustion and ineligible cards are not
 * attempts: they say nothing about the card and must not push it back.
 */
export async function recordAttempt(q: Q, cardId: number, outcome: PricingOutcome, config: NightlyConfig, error?: string) {
  if (outcome === "quota_exhausted" || outcome === "ineligible") return;
  const success = outcome === "estimate" || outcome === "limited";
  const noMatch = outcome === "no_match" || outcome === "no_match_preserved";
  const prev = (await q.query("SELECT consecutive_no_match FROM card_pricing_state WHERE card_id=$1", [cardId])).rows[0];
  const count = success ? 0 : noMatch ? (prev?.consecutive_no_match ?? 0) + 1 : (prev?.consecutive_no_match ?? 0);
  const next = nextEligibleAt(outcome, count, config);
  await q.query(`INSERT INTO card_pricing_state(card_id,last_attempt_at,last_outcome,last_success_at,consecutive_no_match,next_eligible_at,last_error,updated_at)
    VALUES($1,now(),$2,CASE WHEN $3 THEN now() END,$4,$5,$6,now())
    ON CONFLICT(card_id) DO UPDATE SET last_attempt_at=now(), last_outcome=$2,
      last_success_at=CASE WHEN $3 THEN now() ELSE card_pricing_state.last_success_at END,
      consecutive_no_match=$4, next_eligible_at=$5, last_error=$6, updated_at=now(),
      review_flag=CASE WHEN $3 THEN NULL ELSE card_pricing_state.review_flag END,
      review_flagged_at=CASE WHEN $3 THEN NULL ELSE card_pricing_state.review_flagged_at END`,
    [cardId, outcome, success, count, next, error ? error.slice(0, 300) : null]);
}

// ---------------------------------------------------------------------------
// Invalidation (owner-approved; never deletes history)
// ---------------------------------------------------------------------------

/**
 * Marks the current eBay value as demonstrably wrong. The full original row is
 * copied into card_price_invalidations; the live cache row keeps its date but
 * its value becomes 0 with confidence 'invalidated', so every collection
 * total, top-card list and price display (which all require a value > 0)
 * excludes it and shows the card as unavailable. The card is queued first
 * (P1) for a replacement; a later valid estimate restores it automatically.
 */
export async function invalidateCardPrice(pool: Pool, cardId: number, reason: string, evidence: string | null, by: string) {
  if (!reason?.trim()) throw new Error("A reason is required");
  await ensurePricingStateSchema(pool);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const row = (await db.query(`SELECT avg_price, sales_count, last_fetched, recent_sales, method, confidence
      FROM card_price_cache WHERE card_id=$1 FOR UPDATE`, [cardId])).rows[0];
    if (!row || !(Number(row.avg_price) > 0) || row.confidence === "invalidated") {
      await db.query("ROLLBACK");
      return { invalidated: false as const, reason: "no_valid_value" };
    }
    const { rows: [audit] } = await db.query(`INSERT INTO card_price_invalidations(card_id,original_price,original_sales_count,
      original_last_fetched,original_method,original_confidence,original_recent_sales,reason,evidence,invalidated_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [cardId, row.avg_price, row.sales_count, row.last_fetched, row.method, row.confidence, row.recent_sales, reason.trim(), evidence, by]);
    await db.query(`UPDATE card_price_cache SET avg_price=0, confidence='invalidated' WHERE card_id=$1`, [cardId]);
    await db.query(`INSERT INTO card_pricing_state(card_id,next_eligible_at,updated_at) VALUES($1,NULL,now())
      ON CONFLICT(card_id) DO UPDATE SET next_eligible_at=NULL, updated_at=now()`, [cardId]);
    await db.query("COMMIT");
    return { invalidated: true as const, auditId: audit.id as number, originalPrice: Number(row.avg_price) };
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

/** Called after a new valid value is written: closes any open invalidation. */
export async function markInvalidationRestored(q: Q, cardId: number, price: number) {
  const r = await q.query(`UPDATE card_price_invalidations SET restored_at=now(), restored_price=$2
    WHERE card_id=$1 AND restored_at IS NULL`, [cardId, price]).catch((e: any) => {
    if (e?.code === "42P01") return { rowCount: 0 }; // table not created yet
    throw e;
  });
  return (r.rowCount ?? 0) > 0;
}

/** Flag a value for investigation (priority 1) without changing what collectors see. */
export async function flagForReview(pool: Pool, cardId: number, reason: string) {
  await ensurePricingStateSchema(pool);
  await pool.query(`INSERT INTO card_pricing_state(card_id,review_flag,review_flagged_at,next_eligible_at,updated_at)
    VALUES($1,$2,now(),NULL,now()) ON CONFLICT(card_id) DO UPDATE SET review_flag=$2, review_flagged_at=now(),
    next_eligible_at=NULL, updated_at=now()`, [cardId, reason.trim()]);
}

// ---------------------------------------------------------------------------
// Run history + admin status
// ---------------------------------------------------------------------------

export interface RunCounters {
  attempted: number; estimates: number; limited: number; noMatch: number; preserved: number;
  skippedMetadata: number; providerErrors: number; restored: number; apiCalls: number;
  tiers: Partial<Record<Tier, number>>;
}
export const emptyCounters = (): RunCounters => ({
  attempted: 0, estimates: 0, limited: 0, noMatch: 0, preserved: 0, skippedMetadata: 0,
  providerErrors: 0, restored: 0, apiCalls: 0, tiers: {},
});

export async function startRunRecord(q: Q, runId: string) {
  return (await q.query(`INSERT INTO pricing_nightly_runs(run_id,status) VALUES($1,'running') RETURNING id`, [runId])).rows[0].id as number;
}

export async function finishRunRecord(q: Q, id: number, status: string, stopReason: string | null, c: RunCounters) {
  await q.query(`UPDATE pricing_nightly_runs SET finished_at=now(), status=$2, stop_reason=$3, attempted=$4, estimates=$5,
    limited=$6, no_match=$7, preserved=$8, skipped_metadata=$9, provider_errors=$10, restored=$11, api_calls=$12, tiers=$13
    WHERE id=$1`, [id, status, stopReason, c.attempted, c.estimates, c.limited, c.noMatch, c.preserved,
    c.skippedMetadata, c.providerErrors, c.restored, c.apiCalls, JSON.stringify(c.tiers)]);
}

/** Admin-only snapshot. Counts are bounded aggregate queries over owned cards. */
export async function pricingAdminStatus(pool: Pool) {
  await ensurePricingStateSchema(pool);
  const config = nightlyConfig();
  const [runs, coverage, ages, allowance, invalidations, backlog] = await Promise.all([
    pool.query(`SELECT * FROM pricing_nightly_runs ORDER BY started_at DESC LIMIT 7`),
    pool.query(`WITH owned AS (SELECT DISTINCT card_id FROM user_collections WHERE quantity > 0)
      SELECT count(*)::int AS owned,
        count(*) FILTER (WHERE p.avg_price > 0)::int AS priced,
        count(*) FILTER (WHERE p.avg_price > 0 AND p.method IS NULL)::int AS legacy,
        count(*) FILTER (WHERE p.avg_price > 0 AND p.method IS NOT NULL)::int AS current_method,
        count(*) FILTER (WHERE p.confidence = 'invalidated')::int AS invalidated,
        count(*) FILTER (WHERE p.card_id IS NULL OR p.avg_price <= 0)::int AS unpriced
      FROM owned o LEFT JOIN card_price_cache p ON p.card_id = o.card_id`),
    pool.query(`WITH owned AS (SELECT DISTINCT card_id FROM user_collections WHERE quantity > 0)
      SELECT CASE WHEN p.last_fetched > now() - interval '30 days' THEN '0-30 days'
        WHEN p.last_fetched > now() - interval '90 days' THEN '31-90 days'
        WHEN p.last_fetched > now() - interval '365 days' THEN '91-365 days' ELSE 'over 1 year' END AS bucket,
        count(*)::int AS cards
      FROM owned o JOIN card_price_cache p ON p.card_id = o.card_id WHERE p.avg_price > 0 GROUP BY 1`),
    pool.query(`SELECT remaining, reset_at, captured_at FROM ebay_browse_allowance WHERE id=1`).catch(() => ({ rows: [] })),
    pool.query(`SELECT i.*, c.name, c.card_number FROM card_price_invalidations i JOIN cards c ON c.id = i.card_id
      ORDER BY i.invalidated_at DESC LIMIT 50`),
    selectNightlyCandidates(pool, { ...config, cardLimit: 100000, tierShares: { P1: 100, P2: 100, P3: 100, P4: 100, P5: 100, P6: 100 } }),
  ]);
  const byTier: Partial<Record<Tier, number>> = {};
  for (const c of backlog) byTier[c.tier] = (byTier[c.tier] ?? 0) + 1;
  return {
    config: { ...config },
    lastRuns: runs.rows,
    lastSuccessfulRun: runs.rows.find((r: any) => r.status === "completed") ?? null,
    ownedCoverage: coverage.rows[0],
    ownedPriceAge: ages.rows,
    ebayAllowance: allowance.rows[0] ?? null,
    invalidations: invalidations.rows,
    eligibleBacklogByTier: byTier,
    eligibleBacklogCapped: backlog.length >= 100000,
  };
}

// ---------------------------------------------------------------------------
// Identity check (replaces the old image requirement)
// ---------------------------------------------------------------------------

/**
 * The matching rules need a character/card name, a release year and a set
 * name. Returns the first missing field, or null when the card can be searched.
 * A missing card number is allowed (many inserts and promos are unnumbered).
 */
export function missingPricingIdentity(card: { name?: string | null; year?: number | null; parent?: string | null; subset?: string | null }): string | null {
  if (!card.name || card.name.trim().length < 2 || /^(unknown|tbd|n\/a|checklist)$/i.test(card.name.trim())) return "name";
  if (!Number.isInteger(Number(card.year)) || Number(card.year) < 1960 || Number(card.year) > 2100) return "year";
  if (!card.parent?.trim() && !card.subset?.trim()) return "set";
  return null;
}
