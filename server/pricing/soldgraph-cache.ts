import type { Pool } from "pg";
import { SoldgraphClient, SoldgraphError } from "./soldgraph-client";
import { analyzeSoldRows, buildSoldQueries } from "./soldgraph-matching";
import { soldgraphDisplayMaxAgeDays } from "./display-policy";

export const soldgraphEnabled = () => process.env.PRICING_PROVIDER === "soldgraph";

/** App-wide limits on real provider searches (primary + fallback). Env overrides allowed. */
export const SOLDGRAPH_DEFAULT_30_DAY_BUDGET = 1500;
export const SOLDGRAPH_DEFAULT_DAILY_BUDGET = 50;
export function soldgraphLimit(name: "SOLDGRAPH_30_DAY_BUDGET" | "SOLDGRAPH_DAILY_BUDGET") {
  const fallback = name === "SOLDGRAPH_30_DAY_BUDGET" ? SOLDGRAPH_DEFAULT_30_DAY_BUDGET : SOLDGRAPH_DEFAULT_DAILY_BUDGET;
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < 1) throw new Error("Invalid pricing budget configuration");
  return n;
}

/**
 * Outcome of a Check Value / refresh request, stored on soldgraph_request_budget.
 * Rows with charged=true are real provider searches and are the only rows that
 * count toward limits. cache_hit / quota_blocked rows (and cooldown refusals)
 * are charged=false bookkeeping rows.
 */
export type SoldgraphOutcome = "sold_comps" | "limited_data" | "no_comps" | "ebay_fallback"
  | "cache_hit" | "quota_blocked" | "provider_failure";
export class SoldgraphQuotaBlocked extends Error {}

export function outcomeForPrice(price: { source?: string }): SoldgraphOutcome {
  switch (price?.source) {
    case "SOLDGRAPH_SOLD_COMPS": return "sold_comps";
    case "SOLDGRAPH_LIMITED_DATA": return "limited_data";
    case "LEGACY_ACTIVE_ESTIMATE":
    case "EBAY_ASKING_ESTIMATE":
    case "EBAY_ASKING_LIMITED": return "ebay_fallback";
    default: return "no_comps";
  }
}
export function publicPrice(result: any, refreshedAt: Date | null, expiresAt: Date | null) {
  const count = result?.usableCount ?? 0;
  return {
    provider: "soldgraph", avgPrice: result?.median ?? null, salesCount: count,
    source: count >= 3 ? "SOLDGRAPH_SOLD_COMPS" : count ? "SOLDGRAPH_LIMITED_DATA" : "SOLDGRAPH_NO_COMPS",
    matchedCount: result?.acceptedCount ?? 0, bestOfferCount: result?.bestOfferCount ?? 0,
    confidence: count >= 3 ? "normal" : count ? "limited" : "unavailable",
    low: result?.low ?? null, high: result?.high ?? null,
    earliestSoldDate: result?.earliestSoldDate ?? null, latestSoldDate: result?.latestSoldDate ?? null,
    lastFetched: refreshedAt, expiresAt, stale: !expiresAt || new Date(expiresAt).getTime() <= Date.now(),
  };
}

/**
 * eBay active-listing cache rows. Rows written before the method marker
 * existed stay labelled as legacy estimates; only rows stamped by the current
 * method are described as asking-price estimates or limited listing data.
 */
export function ebayCacheLabel(legacy: any): { source: string; confidence: "estimate" | "limited"; method: string | null } {
  const method = legacy?.method ?? null;
  if (method && method !== "legacy") {
    const limited = legacy?.confidence === "limited";
    return { source: limited ? "EBAY_ASKING_LIMITED" : "EBAY_ASKING_ESTIMATE", confidence: limited ? "limited" : "estimate", method };
  }
  return { source: "LEGACY_ACTIVE_ESTIMATE", confidence: "estimate", method: null };
}

export function migrationPrice(sold: ReturnType<typeof publicPrice>, legacy: any) {
  const days = soldgraphDisplayMaxAgeDays();
  const preferred = !!sold.lastFetched && Date.now()-new Date(sold.lastFetched).getTime() <= days*86400000;
  if (preferred && sold.avgPrice != null && sold.avgPrice > 0 && sold.salesCount > 0) return sold;
  const price = Number(legacy?.avg_price);
  if (Number.isFinite(price) && price > 0) {
    const label = ebayCacheLabel(legacy);
    return {
      ...sold, provider: "legacy", source: label.source, basis: "asking_price", method: label.method,
      soldgraphSource: "SOLDGRAPH_NO_COMPS", soldgraphAttempted: !!sold.lastFetched,
      avgPrice: price, salesCount: legacy.sales_count ?? 0, confidence: label.confidence,
      lastFetched: legacy.last_fetched, low: null, high: null,
      earliestSoldDate: null, latestSoldDate: null,
    };
  }
  return { ...sold, avgPrice: null, salesCount: 0, confidence: "unavailable",
    source: "SOLDGRAPH_NO_COMPS", historicalSource: sold.source };
}

/** Separate shared cache. Old cache and scheduled active-pricing jobs are untouched. */
export class SoldgraphCache {
  private ready?: Promise<void>;
  constructor(private pool: Pool, private client = new SoldgraphClient()) {}
  async init() {
    return this.ready ??= (async () => {
      const db = await this.pool.connect();
      try {
        await db.query("BEGIN");
        await db.query("SELECT pg_advisory_xact_lock(78435,0)");
        await db.query(`CREATE TABLE IF NOT EXISTS soldgraph_price_cache (
          card_id integer PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
          provider text NOT NULL DEFAULT 'soldgraph', query text NOT NULL,
          result jsonb, refreshed_at timestamptz, expires_at timestamptz,
          retry_after timestamptz, last_error text)`);
        await db.query(`CREATE TABLE IF NOT EXISTS soldgraph_request_budget (
          id bigserial PRIMARY KEY, card_id integer NOT NULL, requested_at timestamptz NOT NULL DEFAULT now())`);
        // Index/ALTER statements take table locks even when they are no-ops, which
        // can deadlock with in-flight Check Value transactions. Only run them when
        // something is actually missing.
        const { rows: [found] } = await db.query(`SELECT
          to_regclass('soldgraph_budget_time') IS NOT NULL AS has_index,
          (SELECT count(*)::int FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'soldgraph_request_budget'
              AND column_name IN ('charged','outcome','user_id')) AS new_columns`);
        const present = found ?? { has_index: false, new_columns: 0 };
        if (!present.has_index) {
          await db.query("CREATE INDEX IF NOT EXISTS soldgraph_budget_time ON soldgraph_request_budget(requested_at)");
        }
        if (present.new_columns < 3) {
          // Additive only: existing rows were real searches, so they default to charged.
          await db.query(`ALTER TABLE soldgraph_request_budget
            ADD COLUMN IF NOT EXISTS charged boolean NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS outcome text,
            ADD COLUMN IF NOT EXISTS user_id integer`);
        }
        await db.query(`CREATE TABLE IF NOT EXISTS market_refresh_usage (
          user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          consumed integer NOT NULL DEFAULT 0 CHECK(consumed>=0))`);
        await db.query(`CREATE TABLE IF NOT EXISTS soldgraph_price_demand (
          card_id integer PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
          requested_at timestamptz NOT NULL DEFAULT now())`);
        await db.query(`CREATE TABLE IF NOT EXISTS soldgraph_quota_snapshot (
          id integer PRIMARY KEY CHECK(id=1), remaining integer NOT NULL,
          reserve integer NOT NULL, baseline bigint NOT NULL, captured_at timestamptz NOT NULL DEFAULT now())`);
        await db.query("COMMIT");
      } catch (e) { await db.query("ROLLBACK"); throw e; }
      finally { db.release(); }
    })().catch(e => { this.ready = undefined; throw e; });
  }
  async read(cardId: number, connection: Pick<Pool,"query"> = this.pool) {
    await this.init();
    const { rows } = await connection.query("SELECT * FROM soldgraph_price_cache WHERE card_id=$1", [cardId]);
    const row = rows[0];
    const sold = publicPrice(row?.result, row?.refreshed_at ?? null, row?.expires_at ?? null);
    const legacy = await connection.query(`SELECT avg_price,sales_count,last_fetched,to_jsonb(p)->>'method' AS method,to_jsonb(p)->>'confidence' AS confidence FROM card_price_cache p
      WHERE card_id=$1 ORDER BY last_fetched DESC,id DESC LIMIT 1`, [cardId]);
    return migrationPrice(sold, legacy.rows[0]);
  }
  async recordDemand(cardId: number) {
    await this.init();
    await this.pool.query(`INSERT INTO soldgraph_price_demand(card_id)
      SELECT id FROM cards WHERE id=$1 ON CONFLICT(card_id) DO UPDATE SET requested_at=now()`, [cardId]);
  }
  /** Shared by Check Value and targeted diagnostics. Never discards either cache. */
  async refreshWithFallback(cardId: number, userId?: number) {
    try {
      return await this.refresh(cardId, userId);
    } catch {
      return { ...await this.read(cardId), refreshStatus: "unavailable",
        message: "Refresh unavailable; best eligible cached price retained." };
    }
  }
  /** Bookkeeping row that never counts toward limits. Never breaks pricing. */
  private async recordUncharged(conn: Pick<Pool,"query">, cardId: number, userId: number | undefined, outcome: SoldgraphOutcome) {
    try {
      await conn.query(`INSERT INTO soldgraph_request_budget(card_id,user_id,charged,outcome)
        VALUES($1,$2,false,$3)`, [cardId, userId ?? null, outcome]);
    } catch {
      console.warn("[SoldGraph] Outcome recording unavailable");
    }
  }
  private async stampOutcome(conn: Pick<Pool,"query">, ids: number[], outcome: SoldgraphOutcome) {
    const valid = ids.filter(id => id != null);
    if (!valid.length) return;
    try {
      await conn.query("UPDATE soldgraph_request_budget SET outcome=$2 WHERE id = ANY($1::bigint[])", [valid, outcome]);
    } catch {
      console.warn("[SoldGraph] Outcome recording unavailable");
    }
  }
  async refresh(cardId: number, userId?: number) {
    await this.init();
    const db = await this.pool.connect();
    let locked = false;
    let chargedUser: number | undefined;
    const searchRowIds: number[] = [];
    try {
      locked = (await db.query("SELECT pg_try_advisory_lock(78436,$1) AS locked", [cardId])).rows[0].locked;
      if (!locked) return { ...await this.read(cardId,db), refreshing: true };
      const cached = (await db.query("SELECT * FROM soldgraph_price_cache WHERE card_id=$1", [cardId])).rows[0];
      if (cached?.expires_at && new Date(cached.expires_at).getTime() > Date.now()) {
        await this.recordUncharged(db, cardId, userId, "cache_hit");
        return await this.read(cardId,db);
      }
      if (cached?.retry_after && new Date(cached.retry_after).getTime() > Date.now()) {
        // Cooldown after a recent search/failure: no provider call is made.
        await this.recordUncharged(db, cardId, userId, "provider_failure");
        throw new Error("Pricing refresh temporarily unavailable; try later");
      }
      const { rows } = await db.query(`SELECT c.id,c.name,c.card_number AS "cardNumber",s.year,
        m.name AS parent,s.name AS subset,c.variation,
        ARRAY(SELECT DISTINCT s2.name FROM cards c2 JOIN card_sets s2 ON s2.id=c2.set_id
          WHERE s2.main_set_id=s.main_set_id AND c2.name=c.name AND c2.card_number=c.card_number
          AND c2.id<>c.id AND c2.archived_at IS NULL) AS siblings
        FROM cards c JOIN card_sets s ON s.id=c.set_id JOIN main_sets m ON m.id=s.main_set_id
        WHERE c.id=$1 AND c.archived_at IS NULL`, [cardId]);
      if (!rows[0]) throw new Error("Card identity unavailable");
      const card = rows[0], queries = buildSoldQueries(card), query = queries[0];
      const reserveSearch = async (chargeEntitlement: boolean) => {
      // Reserve credits durably before outbound calls, serializing budget checks across instances.
      // Count failed/ambiguous calls conservatively; no automatic retry that can double-charge.
      await db.query("BEGIN");
      try {
        await db.query("SELECT pg_advisory_xact_lock(78437,0)");
        let quota = (await db.query(`SELECT q.*,
          (SELECT count(*)::int FROM soldgraph_request_budget WHERE id>q.baseline AND charged) AS spent
          FROM soldgraph_quota_snapshot q WHERE id=1`)).rows[0];
        if (!quota || new Date(quota.captured_at).getTime() < Date.now() - 5 * 60_000) {
          // Account-wide quota is required, not just this database's local budget.
          // Capture the baseline before the lookup and conservatively retain recent
          // reservations that the upstream usage endpoint may not yet include.
          const recent = (await db.query(`SELECT coalesce(max(id),0) AS baseline,
            count(*) FILTER(WHERE requested_at>now()-interval '5 minutes' AND charged)::int AS pending
            FROM soldgraph_request_budget`)).rows[0];
          const live: any = await this.client.usage();
          const reserve = Number(process.env.SOLDGRAPH_SAFETY_RESERVE ?? quota?.reserve ?? 100);
          if (!live || !["one_time", "rolling_30_days"].includes(live.window) ||
              ![live.remaining, live.limit, live.used].every(n => Number.isSafeInteger(n) && n >= 0) ||
              !Number.isSafeInteger(reserve) || reserve < 0) {
            throw new SoldgraphQuotaBlocked("Pricing account quota unavailable");
          }
          quota = { remaining: Math.max(0, live.remaining - recent.pending), reserve, spent: 0 };
          await db.query(`INSERT INTO soldgraph_quota_snapshot(id,remaining,reserve,baseline,captured_at)
            VALUES(1,$1,$2,$3,now()) ON CONFLICT(id) DO UPDATE SET remaining=excluded.remaining,
            reserve=excluded.reserve,baseline=excluded.baseline,captured_at=now()`,
            [quota.remaining, reserve, recent.baseline]);
        }
        if (quota && quota.remaining - quota.spent <= quota.reserve) throw new SoldgraphQuotaBlocked("SoldGraph safety reserve reached");
        const usage = (await db.query(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE requested_at>now()-interval '24 hours')::int AS daily
          FROM soldgraph_request_budget WHERE charged AND requested_at>now()-interval '30 days'`)).rows[0];
        if (usage.total >= soldgraphLimit("SOLDGRAPH_30_DAY_BUDGET") ||
            usage.daily >= soldgraphLimit("SOLDGRAPH_DAILY_BUDGET")) throw new SoldgraphQuotaBlocked("Pricing refresh budget reached");
        if (chargeEntitlement && userId != null) {
          const user = (await db.query("SELECT plan,is_admin FROM users WHERE id=$1 FOR UPDATE",[userId])).rows[0];
          if (!user) throw new Error("Account unavailable");
          if (user.plan !== "SUPER_HERO" && !user.is_admin) {
            await db.query("INSERT INTO market_refresh_usage(user_id) VALUES($1) ON CONFLICT DO NOTHING",[userId]);
            const reserved = await db.query(`UPDATE market_refresh_usage SET consumed=consumed+1
              WHERE user_id=$1 AND consumed<20 RETURNING user_id`,[userId]);
            if (!reserved.rowCount) {
              await db.query("ROLLBACK");
              return false;
            }
            chargedUser=userId;
          }
        }
        const inserted = await db.query(`INSERT INTO soldgraph_request_budget(card_id,user_id)
          VALUES($1,$2) RETURNING id`, [cardId, userId ?? null]);
        if (inserted.rows?.[0]?.id != null) searchRowIds.push(Number(inserted.rows[0].id));
        // Crash-safe cooldown also prevents immediate reissues after an ambiguous timeout/restart.
        await db.query(`INSERT INTO soldgraph_price_cache(card_id,query,retry_after)
          VALUES($1,$2,now()+interval '15 minutes') ON CONFLICT(card_id)
          DO UPDATE SET retry_after=excluded.retry_after`, [cardId, query]);
        await db.query("COMMIT");
      } catch (e) { await db.query("ROLLBACK"); throw e; }
      return true;
      };
      let reservedPrimary: boolean;
      try {
        reservedPrimary = await reserveSearch(true);
      } catch (error) {
        if (error instanceof SoldgraphQuotaBlocked) await this.recordUncharged(db, cardId, userId, "quota_blocked");
        throw error;
      }
      if (!reservedPrimary) {
        // The user's lifetime refresh allowance is used up; no provider call made.
        await this.recordUncharged(db, cardId, userId, "quota_blocked");
        return {...await this.read(cardId,db),upgradeRequired:true};
      }
      try {
        const page = await this.client.search(query);
        let result = analyzeSoldRows(card, page.data);
        const attemptedQueries = [query];
        let fallbackError: string | null = null;
        // One broader query only; separately reserve its credit, not another user refresh.
        if (result.acceptedCount === 0 && queries[1]) {
          try {
            await reserveSearch(false);
            attemptedQueries.push(queries[1]);
            const fallback = await this.client.search(queries[1]);
            const merged = [...new Map([...page.data, ...fallback.data].map(r => [r.id, r])).values()];
            result = analyzeSoldRows(card, merged);
          } catch {
            fallbackError = "fallback_unavailable";
          }
        }
        await db.query(`UPDATE soldgraph_price_cache SET query=$2,result=$3::jsonb,
          refreshed_at=now(),expires_at=now()+interval '24 hours',retry_after=NULL,last_error=NULL
          WHERE card_id=$1`, [cardId, query, JSON.stringify({...result, attemptedQueries, fallbackError})]);
      } catch (error) {
        // Definite pre-credit rejection/failed job: refund. Ambiguous transport outcomes
        // retain the reservation conservatively because a provider job may still run.
        if (chargedUser != null && error instanceof SoldgraphError &&
            ["invalid_key","missing_key","invalid_query","quota_or_rate_limit","job_failed","http_400","http_422"].includes(error.code)) {
          await db.query("UPDATE market_refresh_usage SET consumed=greatest(0,consumed-1) WHERE user_id=$1",[chargedUser]);
        }
        await db.query("UPDATE soldgraph_price_cache SET last_error='provider_failure' WHERE card_id=$1", [cardId]);
        await this.stampOutcome(db, searchRowIds, "provider_failure");
        throw new Error("Sold pricing provider unavailable; cached value preserved");
      }
      const price = await this.read(cardId,db);
      await this.stampOutcome(db, searchRowIds, outcomeForPrice(price));
      return price;
    } finally {
      try {
        if (locked) await db.query("SELECT pg_advisory_unlock(78436,$1)", [cardId]);
        db.release();
      } catch (error) {
        db.release(true); // Never return a connection with a possible held session lock.
        throw error;
      }
    }
  }
}
