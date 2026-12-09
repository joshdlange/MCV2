import { sql } from 'drizzle-orm';
import { db } from '../db';
import { soldgraphEnabled } from '../pricing/soldgraph-cache';
import { soldgraphDisplayMaxAgeDays } from '../pricing/display-policy';
import { cardNumberNaturalSortKey } from '../cardNumberSort';

/**
 * Vault Intel — factual, personalized dashboard insights about a collector's
 * own vault. Read-only: every query is bounded to one collector, uses cached
 * data only (never a pricing provider) and returns facts, not prose. The
 * client turns facts into copy. Results are cached briefly per collector and
 * keyed on a cheap collection fingerprint so adds/removes show up at once.
 */

type Executor = Pick<typeof db, 'execute'>;

export type IntelCard = {
  id: number; name: string; number: string; image: string | null;
  setId: number; setName: string; mainSetName: string | null;
};
export type IntelSet = { id: number; name: string; slug: string; mainSetName: string | null; mainSetSlug: string | null };

export type PriceBasis = 'sold' | 'asking' | 'asking_limited' | 'asking_legacy';

export type IntelFact =
  | { type: 'set_completion'; key: string; set: IntelSet; owned: number; total: number; missingCount: number; missing: IntelCard[] }
  | { type: 'milestone'; key: string; count: number; threshold: number; badgeName: string }
  | { type: 'valuable_card'; key: string; card: IntelCard; price: number; basis: PriceBasis; priceUpdatedAt: string; rank: number; isTop: boolean }
  | { type: 'rare_owned'; key: string; card: IntelCard; owners: number }
  | { type: 'missing_images'; key: string; card: IntelCard; count: number }
  | { type: 'new_catalog_cards'; key: string; set: IntelSet; newCount: number; newest: IntelCard[] }
  | { type: 'latest_addition'; key: string; card: IntelCard; acquiredAt: string };

export type IntelType = IntelFact['type'];

export const MAX_INSIGHTS = 5;
/** Collection-count badges (keep in sync with BadgeService.checkCollectionCountBadges). */
export const MILESTONES: Array<[string, number]> = [
  ['Round 50', 50], ['Hundred Club', 100], ['Round 250', 250], ['No Longer a Sidekick', 500], ['Vault Guardian', 1000],
];
/** eBay estimates older than this are too stale to headline. */
export const PRICE_MAX_AGE_DAYS = 180;
/** A "standout" card must be worth at least this much. */
export const MIN_STANDOUT_PRICE = 10;
/** Catalog additions stay "new" for this long. */
export const NEW_CARD_WINDOW_DAYS = 30;
/** Cards this new are naturally seldom owned, so they are not "rare". */
export const RARE_MIN_CATALOG_AGE_DAYS = 60;
export const RARE_MAX_OWNERS = 3;
/** Share of a collection that must be priced before calling a card the top one. */
export const TOP_CLAIM_MIN_COVERAGE = 0.9;

const NO_IMAGE = (col: ReturnType<typeof sql>) =>
  sql`(${col} IS NULL OR btrim(${col}) = '' OR ${col} ILIKE '%card-placeholder%')`;
const HAS_IMAGE = (col: ReturnType<typeof sql>) => sql`NOT ${NO_IMAGE(col)}`;
/** Active, non-archived canonical subset inside an active, non-archived master set. */
const LIVE_CANONICAL_SET = sql`cs.is_active AND cs.archived_at IS NULL AND cs.is_canonical
  AND ms.is_active AND ms.archived_at IS NULL`;

const rows = (r: any) => (r?.rows ?? []) as any[];
const card = (r: any, p = ''): IntelCard => ({
  id: Number(r[`${p}id`]), name: r[`${p}name`], number: r[`${p}number`], image: r[`${p}image`] || null,
  setId: Number(r[`${p}set_id`]), setName: r[`${p}set_name`], mainSetName: r[`${p}main_set_name`] ?? null,
});
const iso = (v: any) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

// ── Queries (each bounded to one collector) ─────────────────────────────────

async function fingerprint(userId: number, ex: Executor) {
  const r = rows(await ex.execute(sql`
    SELECT count(*)::int AS n, coalesce(max(id), 0)::int AS max_id, coalesce(sum(quantity), 0)::int AS qty
    FROM user_collections WHERE user_id = ${userId}`))[0];
  return { rowCount: Number(r?.n ?? 0), key: `${r?.n}:${r?.max_id}:${r?.qty}` };
}

export async function nearCompleteSets(userId: number, ex: Executor): Promise<IntelFact[]> {
  const sets = rows(await ex.execute(sql`
    WITH owned AS (
      SELECT c.set_id, count(DISTINCT c.id)::int AS owned
      FROM user_collections uc JOIN cards c ON c.id = uc.card_id
      WHERE uc.user_id = ${userId} AND uc.quantity > 0 AND c.archived_at IS NULL
      GROUP BY c.set_id
    ), sized AS (
      SELECT o.set_id, o.owned, cs.name, cs.slug, ms.name AS main_name, ms.slug AS main_slug,
        (SELECT count(*)::int FROM cards c2 WHERE c2.set_id = o.set_id AND c2.archived_at IS NULL) AS total
      FROM owned o
      JOIN card_sets cs ON cs.id = o.set_id
      JOIN main_sets ms ON ms.id = cs.main_set_id
      WHERE ${LIVE_CANONICAL_SET}
    )
    SELECT * FROM sized
    WHERE total >= 5 AND owned * 2 >= total
      AND total - owned BETWEEN 1 AND LEAST(10, GREATEST(3, floor(total * 0.1)))
    ORDER BY total - owned ASC, owned::float / total DESC, set_id ASC
    LIMIT 3`));
  if (!sets.length) return [];
  const ids = sets.map((s) => Number(s.set_id));
  const missing = rows(await ex.execute(sql`
    SELECT m.* FROM unnest(ARRAY[${sql.join(ids.map((id) => sql`${id}::int`), sql`, `)}]) AS s(set_id)
    CROSS JOIN LATERAL (
      SELECT c.id, c.name, c.card_number AS number, c.front_image_url AS image, c.set_id
      FROM cards c
      WHERE c.set_id = s.set_id AND c.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = ${userId} AND uc.card_id = c.id AND uc.quantity > 0)
      ORDER BY ${cardNumberNaturalSortKey(sql`c.card_number`)}, lower(c.card_number), c.id
      LIMIT 3
    ) m`));
  return sets.map((s) => {
    const set: IntelSet = { id: Number(s.set_id), name: s.name, slug: s.slug, mainSetName: s.main_name, mainSetSlug: s.main_slug };
    const list = missing.filter((m) => Number(m.set_id) === set.id)
      .map((m) => card({ ...m, set_name: s.name, main_set_name: s.main_name }));
    return {
      type: 'set_completion' as const, key: `set_completion:${set.id}`, set,
      owned: Number(s.owned), total: Number(s.total), missingCount: Number(s.total) - Number(s.owned), missing: list,
    };
  });
}

export async function approachingMilestone(userId: number, rowCount: number, ex: Executor): Promise<IntelFact[]> {
  // Same count the collection-count badges use: one row per distinct card.
  const next = MILESTONES.find(([, t]) => t > rowCount);
  if (!next) return [];
  const [badgeName, threshold] = next;
  const remaining = threshold - rowCount;
  if (remaining > Math.max(5, Math.ceil(threshold * 0.1))) return [];
  const earned = rows(await ex.execute(sql`
    SELECT 1 FROM user_badges ub JOIN badges b ON b.id = ub.badge_id
    WHERE ub.user_id = ${userId} AND b.name = ${badgeName} LIMIT 1`));
  if (earned.length) return [];
  return [{ type: 'milestone', key: `milestone:${threshold}`, count: rowCount, threshold, badgeName }];
}

export async function valuableCards(userId: number, ex: Executor): Promise<IntelFact[]> {
  // Same price precedence as collection value (fresh sold comps, else the
  // latest eBay row), but stricter: no invalidated, flagged or stale values.
  const useSold = soldgraphEnabled();
  const soldJoin = useSold ? sql`
    LEFT JOIN soldgraph_price_cache sg ON sg.card_id = c.id
    LEFT JOIN LATERAL (
      SELECT CASE WHEN jsonb_typeof(sg.result->'median') = 'number' THEN (sg.result->>'median')::numeric END AS median,
        CASE WHEN jsonb_typeof(sg.result->'usableCount') = 'number' THEN (sg.result->>'usableCount')::numeric END AS usable_count
    ) sold ON true` : sql``;
  const preferSold = useSold ? sql`(sg.refreshed_at >= now() - ${soldgraphDisplayMaxAgeDays()} * interval '1 day'
    AND sold.median > 0 AND sold.usable_count > 0)` : sql`false`;
  const r = rows(await ex.execute(sql`
    WITH mine AS MATERIALIZED (
      SELECT c.id, c.name, c.card_number AS number, c.front_image_url AS image, c.set_id,
        cs.name AS set_name, ms.name AS main_set_name,
        CASE WHEN ${preferSold} THEN sold.median ELSE p.avg_price END AS price,
        CASE WHEN ${preferSold} THEN sg.refreshed_at ELSE p.last_fetched END AS updated_at,
        CASE WHEN ${preferSold} THEN 'sold'
          WHEN p.method IS NULL THEN 'asking_legacy'
          WHEN p.confidence = 'limited' THEN 'asking_limited'
          WHEN p.confidence = 'estimate' THEN 'asking'
          ELSE NULL END AS basis,
        st.review_flag
      FROM user_collections uc
      JOIN cards c ON c.id = uc.card_id
      JOIN card_sets cs ON cs.id = c.set_id
      LEFT JOIN main_sets ms ON ms.id = cs.main_set_id
      LEFT JOIN LATERAL (
        SELECT avg_price, last_fetched, method, confidence FROM card_price_cache
        WHERE card_id = c.id ORDER BY last_fetched DESC, id DESC LIMIT 1
      ) p ON true
      LEFT JOIN card_pricing_state st ON st.card_id = c.id
      ${soldJoin}
      WHERE uc.user_id = ${userId} AND uc.quantity > 0
        AND c.archived_at IS NULL AND cs.archived_at IS NULL AND cs.is_active = true
    ), usable AS (
      SELECT * FROM mine
      WHERE price > 0 AND price::text NOT IN ('NaN', 'Infinity', '-Infinity')
        AND basis IS NOT NULL AND review_flag IS NULL
        AND (basis = 'sold' OR updated_at >= now() - ${PRICE_MAX_AGE_DAYS} * interval '1 day')
    )
    SELECT u.*, (SELECT count(*) FROM mine)::int AS owned, (SELECT count(*) FROM usable)::int AS priced,
      (SELECT max(price) FROM mine WHERE price > 0 AND basis IS NOT NULL)::float AS top_any
    FROM usable u
    WHERE u.price >= ${MIN_STANDOUT_PRICE}
    ORDER BY u.price DESC, u.id ASC
    LIMIT 5`));
  return r.map((x, i) => {
    const price = Number(x.price);
    const coverage = Number(x.owned) > 0 ? Number(x.priced) / Number(x.owned) : 0;
    // Only claim "highest-valued" when coverage and evidence support it and no
    // excluded (stale/flagged) value is higher.
    const isTop = i === 0 && coverage >= TOP_CLAIM_MIN_COVERAGE && (x.basis === 'sold' || x.basis === 'asking')
      && !(Number(x.top_any) > price);
    return {
      type: 'valuable_card' as const, key: `valuable_card:${x.id}`, card: card(x), price,
      basis: x.basis as PriceBasis, priceUpdatedAt: iso(x.updated_at), rank: i + 1, isTop,
    };
  });
}

export async function rarelyOwned(userId: number, ex: Executor): Promise<IntelFact[]> {
  const r = rows(await ex.execute(sql`
    WITH mine AS MATERIALIZED (
      SELECT c.id, c.name, c.card_number AS number, c.front_image_url AS image, c.set_id, c.is_insert,
        cs.name AS set_name, ms.name AS main_set_name
      FROM user_collections uc
      JOIN cards c ON c.id = uc.card_id
      JOIN card_sets cs ON cs.id = c.set_id
      JOIN main_sets ms ON ms.id = cs.main_set_id
      WHERE uc.user_id = ${userId} AND uc.quantity > 0 AND c.archived_at IS NULL
        AND ${LIVE_CANONICAL_SET}
        AND c.created_at < now() - ${RARE_MIN_CATALOG_AGE_DAYS} * interval '1 day'
        AND ${HAS_IMAGE(sql`c.front_image_url`)}
    )
    SELECT m.*, o.owners FROM mine m
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS owners FROM user_collections x WHERE x.card_id = m.id AND x.quantity > 0
    ) o
    WHERE o.owners <= ${RARE_MAX_OWNERS}
    ORDER BY o.owners ASC, m.is_insert DESC, m.id ASC
    LIMIT 10`));
  return r.map((x) => ({ type: 'rare_owned' as const, key: `rare_owned:${x.id}`, card: card(x), owners: Number(x.owners) }));
}

export async function missingImages(userId: number, ex: Executor): Promise<IntelFact[]> {
  const r = rows(await ex.execute(sql`
    WITH bare AS MATERIALIZED (
      SELECT c.id, c.name, c.card_number AS number, c.front_image_url AS image, c.set_id,
        cs.name AS set_name, ms.name AS main_set_name
      FROM user_collections uc
      JOIN cards c ON c.id = uc.card_id
      JOIN card_sets cs ON cs.id = c.set_id
      LEFT JOIN main_sets ms ON ms.id = cs.main_set_id
      WHERE uc.user_id = ${userId} AND uc.quantity > 0 AND c.archived_at IS NULL
        AND cs.archived_at IS NULL AND cs.is_active = true
        AND ${NO_IMAGE(sql`c.front_image_url`)}
        -- Don't ask again while this collector's own photo awaits review.
        AND NOT EXISTS (SELECT 1 FROM pending_card_images pi
          WHERE pi.card_id = c.id AND pi.user_id = ${userId} AND pi.status = 'pending')
    )
    SELECT b.*, (SELECT count(*) FROM bare)::int AS total FROM bare b ORDER BY b.id ASC LIMIT 10`));
  return r.map((x) => ({ type: 'missing_images' as const, key: `missing_images:${x.id}`, card: card(x), count: Number(x.total) }));
}

export async function newCatalogCards(userId: number, ex: Executor): Promise<IntelFact[]> {
  // Cards added to a subset's checklist after this collector started it, in
  // the last 30 days, that they don't own. Whole new releases don't count.
  const r = rows(await ex.execute(sql`
    WITH started AS (
      SELECT c.set_id, min(uc.acquired_date) AS first_add
      FROM user_collections uc JOIN cards c ON c.id = uc.card_id
      WHERE uc.user_id = ${userId} AND uc.quantity > 0
      GROUP BY c.set_id
    ), fresh AS (
      SELECT n.id, n.name, n.card_number AS number, n.front_image_url AS image, n.set_id, n.created_at
      FROM started s
      JOIN cards n ON n.set_id = s.set_id
      WHERE n.archived_at IS NULL AND n.created_at > s.first_add
        AND n.created_at >= now() - ${NEW_CARD_WINDOW_DAYS} * interval '1 day'
        AND NOT EXISTS (SELECT 1 FROM user_collections u2 WHERE u2.user_id = ${userId} AND u2.card_id = n.id)
    ), grouped AS (
      SELECT f.set_id, count(*)::int AS new_count, max(f.created_at) AS newest_at,
        (array_agg(json_build_object('id', f.id, 'name', f.name, 'number', f.number, 'image', f.image)
          ORDER BY (${HAS_IMAGE(sql`f.image`)}) DESC, f.created_at DESC, f.id DESC))[1:3] AS newest
      FROM fresh f GROUP BY f.set_id
    )
    SELECT g.*, cs.name, cs.slug, ms.name AS main_name, ms.slug AS main_slug
    FROM grouped g
    JOIN card_sets cs ON cs.id = g.set_id
    JOIN main_sets ms ON ms.id = cs.main_set_id
    WHERE ${LIVE_CANONICAL_SET}
    ORDER BY g.newest_at DESC, g.set_id ASC
    LIMIT 3`));
  return r.map((x) => {
    const set: IntelSet = { id: Number(x.set_id), name: x.name, slug: x.slug, mainSetName: x.main_name, mainSetSlug: x.main_slug };
    return {
      type: 'new_catalog_cards' as const, key: `new_catalog_cards:${set.id}`, set, newCount: Number(x.new_count),
      newest: (x.newest ?? []).map((n: any) => card({ ...n, set_id: set.id, set_name: set.name, main_set_name: set.mainSetName })),
    };
  });
}

export async function latestAddition(userId: number, ex: Executor): Promise<IntelFact[]> {
  const r = rows(await ex.execute(sql`
    SELECT c.id, c.name, c.card_number AS number, c.front_image_url AS image, c.set_id,
      cs.name AS set_name, ms.name AS main_set_name, uc.acquired_date
    FROM user_collections uc
    JOIN cards c ON c.id = uc.card_id
    JOIN card_sets cs ON cs.id = c.set_id
    LEFT JOIN main_sets ms ON ms.id = cs.main_set_id
    WHERE uc.user_id = ${userId} AND uc.quantity > 0 AND c.archived_at IS NULL
      AND cs.archived_at IS NULL AND cs.is_active = true
    ORDER BY uc.acquired_date DESC, uc.id DESC
    LIMIT 1`));
  return r.map((x) => ({ type: 'latest_addition' as const, key: `latest_addition:${x.id}`, card: card(x), acquiredAt: iso(x.acquired_date) }));
}

// ── Selection & rotation ────────────────────────────────────────────────────

/** Most timely/actionable first. The featured category rotates daily. */
export const PRIORITY: IntelType[] = ['set_completion', 'milestone', 'new_catalog_cards', 'valuable_card', 'rare_owned', 'missing_images'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Central-time calendar day, e.g. "2026-12-09". */
export function chicagoDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

const cardIdsOf = (f: IntelFact): number[] => {
  switch (f.type) {
    case 'set_completion': return f.missing.map((c) => c.id);
    case 'new_catalog_cards': return f.newest.map((c) => c.id);
    case 'milestone': return [];
    default: return [f.card.id];
  }
};
const setIdOf = (f: IntelFact): number | null =>
  f.type === 'set_completion' || f.type === 'new_catalog_cards' ? f.set.id : null;

/**
 * Pick at most one subject per category (rotating daily among that
 * category's candidates), never repeating a card or set across insights.
 * Today's featured category is first; the rest follow in priority order.
 */
export function selectInsights(userId: number, day: string, candidates: Partial<Record<IntelType, IntelFact[]>>): IntelFact[] {
  const d = dayNumber(day);
  const usedCards = new Set<number>();
  const usedSets = new Set<number>();
  const chosen: IntelFact[] = [];
  for (const type of PRIORITY) {
    const list = candidates[type] ?? [];
    if (!list.length) continue;
    const start = (d + hash(`${userId}:${type}`)) % list.length;
    for (let i = 0; i < list.length; i++) {
      const f = list[(start + i) % list.length];
      const cardIds = cardIdsOf(f);
      const setId = setIdOf(f);
      if (cardIds.some((id) => usedCards.has(id)) || (setId !== null && usedSets.has(setId))) continue;
      cardIds.forEach((id) => usedCards.add(id));
      if (setId !== null) usedSets.add(setId);
      chosen.push(f);
      break;
    }
  }
  if (!chosen.length) return (candidates.latest_addition ?? []).slice(0, 1);
  const featured = (d + hash(`${userId}:featured`)) % chosen.length;
  return [chosen[featured], ...chosen.filter((_, i) => i !== featured)].slice(0, MAX_INSIGHTS);
}

// ── Cache & entry point ─────────────────────────────────────────────────────

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 2000;
const cache = new Map<number, { key: string; at: number; value: VaultIntelResult }>();
const inflight = new Map<number, Promise<VaultIntelResult>>();

export type VaultIntelResult = { day: string; insights: IntelFact[] };

function remember(userId: number, key: string, value: VaultIntelResult) {
  cache.delete(userId);
  if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value as number); // oldest first
  cache.set(userId, { key, at: Date.now(), value });
}

export async function computeVaultIntel(userId: number, ex: Executor = db, now = new Date(),
  known?: { rowCount: number }): Promise<VaultIntelResult> {
  const day = chicagoDay(now);
  const fp = known ?? await fingerprint(userId, ex);
  if (fp.rowCount === 0) return { day, insights: [] };
  // Sequential on purpose: a few short queries on one pooled connection at a
  // time keeps the dashboard's own requests unaffected.
  const candidates: Partial<Record<IntelType, IntelFact[]>> = {
    set_completion: await nearCompleteSets(userId, ex),
    milestone: await approachingMilestone(userId, fp.rowCount, ex),
    new_catalog_cards: await newCatalogCards(userId, ex),
    valuable_card: await valuableCards(userId, ex),
    rare_owned: await rarelyOwned(userId, ex),
    missing_images: await missingImages(userId, ex),
  };
  if (!Object.values(candidates).some((l) => l?.length)) candidates.latest_addition = await latestAddition(userId, ex);
  return { day, insights: selectInsights(userId, day, candidates) };
}

export async function getVaultIntel(userId: number): Promise<VaultIntelResult> {
  const day = chicagoDay();
  const fp = await fingerprint(userId, db);
  const key = `${day}:${fp.key}`;
  const hit = cache.get(userId);
  if (hit && hit.key === key && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const running = inflight.get(userId);
  if (running) return running;
  const job = computeVaultIntel(userId, db, new Date(), fp).then((value) => { remember(userId, key, value); return value; })
    .finally(() => inflight.delete(userId));
  inflight.set(userId, job);
  return job;
}

/** Test hook. */
export function clearVaultIntelCache() { cache.clear(); }
