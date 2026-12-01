import { CronJob } from "cron";
import type { Pool } from "pg";
import { pool as defaultPool } from "./db";
import { runExclusiveJob, describeDbError } from "./jobs/exclusiveJob";
import { ebayBrowseApi, MARKET_SAMPLE_METHODOLOGY, type MarvelTrendData } from "./ebay-browse-api";

/**
 * Daily Market Trends snapshot: one stored observation per Central-time day
 * of the newest ~200 active USD Marvel trading card listings on eBay.
 *
 * What it is: a sampled ASKING-price statistic (median, quartiles, mean,
 * listing count). The listings differ every day, so day-to-day differences
 * partly reflect which cards happened to be listed — it is not a market
 * index and never a record of sales.
 *
 * Scheduling: 6 AM America/Chicago (DST handled by the cron library), plus
 * a catch-up when a request or restart finds today's snapshot missing after
 * 6 AM (Autoscale instances may be asleep at 6 AM). runExclusiveJob prevents
 * overlapping runs across instances; the UNIQUE(date) column plus
 * ON CONFLICT DO NOTHING prevents duplicates even if two runs race.
 *
 * Quota: at most one Browse call per day, reserved through
 * reserveBrowseRequest, so it respects the 4,000/day app budget and the
 * 1,000-call interactive reserve. A recent (≤15 min) live Market Trends
 * sample is reused instead of calling eBay again. If the budget refuses the
 * call, the day is skipped — nothing is estimated or back-filled.
 */

export const SNAPSHOT_HOUR_CT = 6;
export const SNAPSHOT_MIN_LISTINGS = 100;
const TZ = "America/Chicago";
const LOCK_KEY = "market-trends-snapshot";

export type SnapshotTrigger = "scheduled" | "catch_up" | "manual";
export type SnapshotResult =
  | { status: "recorded"; date: string; apiCalls: number; observations: number }
  | { status: "skipped"; date: string; reason: string; apiCalls: number }
  | { status: "failed"; date: string; reason: string; apiCalls: number };

const parts = (now: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
}).formatToParts(now).map(p => [p.type, p.value]));

/** Calendar date in Central time (YYYY-MM-DD). */
export function centralDate(now = new Date()) {
  const p = parts(now);
  return `${p.year}-${p.month}-${p.day}`;
}
export function centralHour(now = new Date()) {
  return Number(parts(now).hour);
}

/** Live snapshots run in production; development needs an explicit opt-in so the workspace doesn't spend shared eBay quota. */
export function snapshotsEnabled(env = process.env) {
  return env.NODE_ENV === "production" || env.MARKET_TRENDS_SNAPSHOTS_IN_DEV === "true";
}

// ---------------------------------------------------------------------------
// Schema (also declared in shared/schema.ts)
// ---------------------------------------------------------------------------

const ready = new WeakMap<object, Promise<void>>();
export function ensureMarketTrendsSchema(pool: Pool): Promise<void> {
  let p = ready.get(pool);
  if (!p) {
    p = (async () => {
      const { rows: [found] } = await pool.query(`SELECT
        to_regclass('market_trend_snapshot_runs') IS NOT NULL AS runs,
        (SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema()
           AND table_name = 'market_trends'
           AND column_name IN ('median_price','p25_price','p75_price','methodology','observed_at'))::int AS cols`);
      if (found.runs && found.cols === 5) return;
      const db = await pool.connect();
      try {
        await db.query("BEGIN");
        await db.query("SELECT pg_advisory_xact_lock(78442,0)");
        await db.query(`ALTER TABLE market_trends
          ADD COLUMN IF NOT EXISTS median_price numeric(10,2),
          ADD COLUMN IF NOT EXISTS p25_price numeric(10,2),
          ADD COLUMN IF NOT EXISTS p75_price numeric(10,2),
          ADD COLUMN IF NOT EXISTS methodology text,
          ADD COLUMN IF NOT EXISTS observed_at timestamptz`);
        await db.query(`CREATE TABLE IF NOT EXISTS market_trend_snapshot_runs (
          id serial PRIMARY KEY, snapshot_date text NOT NULL, trigger text NOT NULL, status text NOT NULL,
          reason text, api_calls integer NOT NULL DEFAULT 0, observations integer NOT NULL DEFAULT 0,
          started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz)`);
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
// Snapshot run
// ---------------------------------------------------------------------------

/** A sample the live Market Trends page fetched recently, reused to avoid a second call. */
export type RecentSample = () => { data: MarvelTrendData; fetchedAt: number } | null;
const REUSE_MS = 15 * 60 * 1000;

let lastRecordedDate: string | null = null;

export async function runMarketTrendsSnapshot(opts: {
  trigger: SnapshotTrigger;
  pool?: Pool;
  now?: Date;
  fetchSample?: () => Promise<MarvelTrendData>;
  recentSample?: RecentSample;
} = { trigger: "scheduled" }): Promise<SnapshotResult> {
  const pool = opts.pool ?? defaultPool;
  const now = opts.now ?? new Date();
  const date = centralDate(now);
  const fetchSample = opts.fetchSample ?? (() => ebayBrowseApi.fetchMarvelListingSample());

  if (opts.trigger !== "manual" && centralHour(now) < SNAPSHOT_HOUR_CT) {
    return { status: "skipped", date, reason: "before_schedule", apiCalls: 0 };
  }

  let result: SnapshotResult = { status: "failed", date, reason: "not_started", apiCalls: 0 };
  let runId: number | null = null;
  const outcome = await runExclusiveJob("market-trends-snapshot", async (_lock, ctx) => {
    await ensureMarketTrendsSchema(pool);
    const exists = (await pool.query(`SELECT 1 FROM market_trends WHERE left(date, 10) = $1 LIMIT 1`, [date])).rowCount;
    if (exists) {
      lastRecordedDate = date;
      result = { status: "skipped", date, reason: "already_recorded", apiCalls: 0 };
      if (opts.trigger !== "catch_up") await recordRun(pool, opts.trigger, result);
      return;
    }
    runId = (await pool.query(`INSERT INTO market_trend_snapshot_runs(snapshot_date, trigger, status)
      VALUES($1,$2,'running') RETURNING id`, [date, opts.trigger])).rows[0].id as number;

    let sample: MarvelTrendData;
    let apiCalls = 0;
    const recent = opts.recentSample?.();
    if (recent && Date.now() - recent.fetchedAt <= REUSE_MS && recent.data.totalSold > 0) {
      sample = recent.data;
    } else {
      try {
        apiCalls = 1;
        sample = await fetchSample();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const quota = /budget exhausted|quota/i.test(message);
        result = quota
          ? { status: "skipped", date, reason: "ebay_quota_reserve", apiCalls: 0 }
          : { status: "failed", date, reason: `provider_error: ${message.slice(0, 160)}`, apiCalls };
        await finishRun(pool, runId!, result);
        return;
      }
    }
    if (sample.totalSold < SNAPSHOT_MIN_LISTINGS) {
      result = { status: "skipped", date, reason: `insufficient_sample (${sample.totalSold} listings)`, apiCalls };
      await finishRun(pool, runId!, result);
      return;
    }
    if (ctx.signal.aborted) {
      result = { status: "failed", date, reason: "lock_lost", apiCalls };
      await finishRun(pool, runId!, result).catch(() => {});
      return;
    }

    const db = await pool.connect();
    let inserted = false;
    try {
      await db.query("BEGIN");
      const row = (await db.query(`INSERT INTO market_trends(date, average_price, total_sold, highest_sale, lowest_sale,
          percent_change, median_price, p25_price, p75_price, methodology, observed_at, created_at)
        VALUES($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,$10,($10::timestamptz AT TIME ZONE 'UTC'))
        ON CONFLICT (date) DO NOTHING RETURNING id`,
        [date, sample.averagePrice.toFixed(2), sample.totalSold, sample.highestSale.toFixed(2), sample.lowestSale.toFixed(2),
          sample.medianPrice.toFixed(2), sample.p25Price.toFixed(2), sample.p75Price.toFixed(2),
          MARKET_SAMPLE_METHODOLOGY, now])).rows[0];
      if (row) {
        inserted = true;
        for (const item of sample.items.slice(0, 20)) {
          await db.query(`INSERT INTO market_trend_items(trend_id, title, price, currency, image_url, item_web_url, category)
            VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [row.id, item.title, item.price.toFixed(2), item.currency, item.imageUrl ?? null, item.itemWebUrl, item.category]);
        }
      }
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      db.release();
    }
    lastRecordedDate = date;
    result = inserted
      ? { status: "recorded", date, apiCalls, observations: sample.totalSold }
      : { status: "skipped", date, reason: "already_recorded", apiCalls };
    await finishRun(pool, runId!, result);
    if (inserted) {
      console.log(`[MarketTrends] Snapshot ${date}: median asking $${sample.medianPrice.toFixed(2)} from ${sample.totalSold} listings (${apiCalls} eBay call${apiCalls === 1 ? "" : "s"})`);
    }
  }, { pool, lockKey: LOCK_KEY, staleAfterMs: 30 * 60 * 1000 });

  if (outcome.status === "skipped") return { status: "skipped", date, reason: outcome.reason, apiCalls: 0 };
  if (outcome.status === "failed") {
    result = { status: "failed", date, reason: `${outcome.stage}: ${describeDbError(outcome.error).message}`, apiCalls: result.apiCalls };
    await (runId != null ? finishRun(pool, runId, result) : recordRun(pool, opts.trigger, result)).catch(() => {});
  }
  if (result.status !== "recorded" && !(result.status === "skipped" && result.reason === "already_recorded")) {
    console.warn(`[MarketTrends] Snapshot ${date} ${result.status}: ${"reason" in result ? result.reason : ""}`);
  }
  return result;
}

async function recordRun(pool: Pool, trigger: SnapshotTrigger, r: SnapshotResult) {
  await pool.query(`INSERT INTO market_trend_snapshot_runs(snapshot_date, trigger, status, reason, api_calls, observations, finished_at)
    VALUES($1,$2,$3,$4,$5,$6,now())`,
    [r.date, trigger, r.status, "reason" in r ? r.reason : null, r.apiCalls, r.status === "recorded" ? r.observations : 0]);
}
async function finishRun(pool: Pool, id: number, r: SnapshotResult) {
  await pool.query(`UPDATE market_trend_snapshot_runs SET status=$2, reason=$3, api_calls=$4, observations=$5, finished_at=now() WHERE id=$1`,
    [id, r.status, "reason" in r ? r.reason : null, r.apiCalls, r.status === "recorded" ? r.observations : 0]);
}

// ---------------------------------------------------------------------------
// History (real stored observations only)
// ---------------------------------------------------------------------------

export interface SnapshotObservation {
  date: string;
  medianAskingPrice: number | null;
  averageAskingPrice: number;
  p25AskingPrice: number | null;
  p75AskingPrice: number | null;
  listingsSampled: number;
  methodology: string | null;
}

/**
 * Stored snapshots, with rows whose origin can't be established excluded:
 * - bulk_inserted: several "daily" rows written in the same second (the
 *   2025 rows were all inserted together on Aug 22, 2025 — not daily observations);
 * - recorded_after_date: written on a different day than the date it claims.
 * Excluded rows are not deleted or changed; they are just not charted.
 */
export async function loadSnapshotHistory(q: Pick<Pool, "query">, days: number, now = new Date()) {
  const from = centralDate(new Date(now.getTime() - days * 86400000));
  const { rows } = await q.query(`
    WITH t AS (
      SELECT left(date, 10) AS d, average_price::float AS avg, median_price::float AS med,
        p25_price::float AS p25, p75_price::float AS p75, total_sold AS n, methodology,
        count(*) OVER (PARTITION BY date_trunc('second', created_at)) AS batch,
        to_char(created_at, 'YYYY-MM-DD') AS created_utc,
        to_char((created_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS created_ct
      FROM market_trends)
    SELECT *, CASE
        WHEN batch > 1 THEN 'bulk_inserted'
        WHEN d <> created_utc AND d <> created_ct THEN 'recorded_after_date'
        WHEN NOT (avg > 0) THEN 'no_price'
      END AS excluded
    FROM t ORDER BY d`);
  const valid = rows.filter((r: any) => !r.excluded);
  const toObs = (r: any): SnapshotObservation => ({
    date: r.d, medianAskingPrice: r.med > 0 ? r.med : null, averageAskingPrice: r.avg,
    p25AskingPrice: r.p25 > 0 ? r.p25 : null, p75AskingPrice: r.p75 > 0 ? r.p75 : null,
    listingsSampled: Number(r.n), methodology: r.methodology ?? null,
  });
  const excluded: Record<string, number> = {};
  for (const r of rows) if (r.excluded) excluded[r.excluded] = (excluded[r.excluded] ?? 0) + 1;
  return {
    observations: valid.filter((r: any) => r.d >= from).map(toObs),
    allValid: valid.length,
    validRange: valid.length ? { from: valid[0].d as string, to: valid[valid.length - 1].d as string } : null,
    legacyMeanOnly: valid.filter((r: any) => !(r.med > 0)).length,
    excluded,
  };
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

let cron: CronJob | null = null;
let lastCatchUpCheck = 0;
let recentSampleSource: RecentSample | undefined;

export function startMarketTrendsSnapshotCron(recentSample?: RecentSample) {
  if (cron) return;
  recentSampleSource = recentSample;
  const enabled = snapshotsEnabled();
  cron = new CronJob(`0 ${SNAPSHOT_HOUR_CT} * * *`, () => {
    if (!snapshotsEnabled()) return;
    runMarketTrendsSnapshot({ trigger: "scheduled", recentSample: recentSampleSource })
      .catch(error => console.error("[MarketTrends] Scheduled snapshot error:", describeDbError(error)));
  }, null, false, TZ);
  cron.start();
  console.log(`[MarketTrends] Snapshot scheduler started: daily ${SNAPSHOT_HOUR_CT} AM CT${enabled ? "" : " (development: live snapshots off; set MARKET_TRENDS_SNAPSHOTS_IN_DEV=true to enable)"}`);
  // A restart (or an instance waking after 6 AM) catches up once.
  if (enabled) setTimeout(() => maybeCatchUpSnapshot(), 3 * 60 * 1000).unref?.();
}

/** Cheap, throttled check called from page requests; starts a snapshot in the background if today's is missing. */
export function maybeCatchUpSnapshot(now = new Date()) {
  if (!snapshotsEnabled()) return;
  const date = centralDate(now);
  if (lastRecordedDate === date || centralHour(now) < SNAPSHOT_HOUR_CT) return;
  if (Date.now() - lastCatchUpCheck < 10 * 60 * 1000) return;
  lastCatchUpCheck = Date.now();
  runMarketTrendsSnapshot({ trigger: "catch_up", now, recentSample: recentSampleSource })
    .catch(error => console.error("[MarketTrends] Catch-up snapshot error:", describeDbError(error)));
}

export function nextScheduledSnapshot(): string | null {
  try { return cron ? cron.nextDate().toISO() : null; } catch { return null; }
}

/** Admin-only status for the existing admin tools. */
export async function marketTrendsSnapshotStatus(pool: Pool = defaultPool) {
  await ensureMarketTrendsSchema(pool);
  const [runs, history] = await Promise.all([
    pool.query(`SELECT * FROM market_trend_snapshot_runs ORDER BY started_at DESC LIMIT 10`),
    loadSnapshotHistory(pool, 3650),
  ]);
  const lastSuccess = (await pool.query(`SELECT * FROM market_trend_snapshot_runs WHERE status='recorded' ORDER BY started_at DESC LIMIT 1`)).rows[0] ?? null;
  const calls30 = (await pool.query(`SELECT coalesce(sum(api_calls),0)::int AS n FROM market_trend_snapshot_runs WHERE started_at > now() - interval '30 days'`)).rows[0].n;
  return {
    enabled: snapshotsEnabled(),
    schedule: `Daily ${SNAPSHOT_HOUR_CT}:00 AM Central (catch-up on first request or restart after that)`,
    nextScheduled: nextScheduledSnapshot(),
    lastAttempt: runs.rows[0] ?? null,
    lastSuccess,
    recentRuns: runs.rows,
    apiCallsLast30Days: calls30,
    validObservations: history.allValid,
    historyRange: history.validRange,
    legacyMeanOnly: history.legacyMeanOnly,
    excludedObservations: history.excluded,
  };
}
