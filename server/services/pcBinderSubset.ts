import { sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { cardNumberNaturalSortKey } from "../cardNumberSort";

/**
 * Bulk "add a whole subset to a PC Binder". Shared by the Browse Cards and
 * in-binder entry points (one endpoint each for preview and add).
 *
 * Integrity rules:
 * - Only writes pc_binder_cards. Never touches user_collections, wishlists,
 *   trade block, XP events or badges — binder membership is not ownership.
 * - Membership comes from the canonical subset (cards.set_id), never names.
 * - Eligible = active, non-archived subset; non-archived cards (the same
 *   rules as the existing search "Add All").
 * - Ownership = the collector has a My Collection row for the card (the same
 *   rule the binder page uses for owned/missing).
 * - Adds lock the binder row, so concurrent requests for the same binder run
 *   one after another; the unique (binder_id, card_id) index plus ON CONFLICT
 *   DO NOTHING makes retries no-ops. The 500-card binder cap is respected.
 */

export const SUBSET_ADD_MODES = ["all", "owned", "missing"] as const;
export type SubsetAddMode = (typeof SUBSET_ADD_MODES)[number];
export const MAX_CARDS_PER_PC_BINDER = 500;

type Db = NodePgDatabase<any>;

export interface SubsetInfo {
  id: number;
  name: string;
  year: number | null;
  mainSetId: number | null;
  mainSetName: string | null;
}

export interface ModeCounts {
  eligible: number;
  alreadyInBinder: number;
  toAdd: number;
  /** How many will actually be added once the 500-card cap is applied. */
  willAdd: number;
  /** New cards that won't fit because the binder is near its cap. */
  overCapacity: number;
}

export interface SubsetPreview {
  subset: SubsetInfo;
  eligible: number;
  owned: number;
  missing: number;
  binder: null | {
    id: number;
    name: string;
    currentCount: number;
    remaining: number;
    modes: Record<SubsetAddMode, ModeCounts>;
  };
}

export interface SubsetAddResult {
  binderId: number;
  binderName: string;
  mode: SubsetAddMode;
  eligible: number;
  added: number;
  skipped: number;
  overCapacity: number;
}

export class SubsetAddError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function parseSubsetAddMode(value: unknown): SubsetAddMode | null {
  return typeof value === "string" && (SUBSET_ADD_MODES as readonly string[]).includes(value)
    ? (value as SubsetAddMode)
    : null;
}

export function parsePositiveId(value: unknown): number | null {
  const s = typeof value === "number" ? String(value) : value;
  if (typeof s !== "string" || !/^[1-9]\d{0,9}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n <= 2147483647 ? n : null;
}

const rowsOf = (result: any): any[] => result?.rows ?? result ?? [];

async function loadSubset(db: Db, setId: number): Promise<SubsetInfo> {
  const [row] = rowsOf(await db.execute(sql`
    SELECT cs.id, cs.name, cs.year, cs.main_set_id AS "mainSetId", ms.name AS "mainSetName"
    FROM card_sets cs
    LEFT JOIN main_sets ms ON ms.id = cs.main_set_id
    WHERE cs.id = ${setId} AND cs.is_active = true AND cs.archived_at IS NULL`));
  if (!row) throw new SubsetAddError(404, "SUBSET_NOT_FOUND", "That subset could not be found");
  return {
    id: Number(row.id), name: row.name, year: row.year == null ? null : Number(row.year),
    mainSetId: row.mainSetId == null ? null : Number(row.mainSetId), mainSetName: row.mainSetName ?? null,
  };
}

const ownedSql = (userId: number) =>
  sql`EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = ${userId} AND uc.card_id = c.id)`;

function modeFilter(mode: SubsetAddMode, userId: number): SQL {
  if (mode === "owned") return sql` AND ${ownedSql(userId)}`;
  if (mode === "missing") return sql` AND NOT ${ownedSql(userId)}`;
  return sql``;
}

export async function previewSubsetAdd(
  db: Db,
  { userId, setId, binderId }: { userId: number; setId: number; binderId?: number | null },
): Promise<SubsetPreview> {
  let binder: { id: number; name: string } | null = null;
  if (binderId != null) {
    const [row] = rowsOf(await db.execute(sql`
      SELECT id, name FROM pc_binders WHERE id = ${binderId} AND user_id = ${userId}`));
    if (!row) throw new SubsetAddError(404, "BINDER_NOT_FOUND", "PC binder not found");
    binder = { id: Number(row.id), name: row.name };
  }
  const subset = await loadSubset(db, setId);
  const inBinder = binder
    ? sql`EXISTS (SELECT 1 FROM pc_binder_cards pbc WHERE pbc.binder_id = ${binder.id} AND pbc.card_id = c.id)`
    : sql`false`;
  // One pass over the subset: ownership and binder membership per card.
  const [counts] = rowsOf(await db.execute(sql`
    WITH s AS (
      SELECT ${ownedSql(userId)} AS owned, ${inBinder} AS in_binder
      FROM cards c WHERE c.set_id = ${setId} AND c.archived_at IS NULL
    )
    SELECT count(*)::int AS eligible,
      count(*) FILTER (WHERE owned)::int AS owned,
      count(*) FILTER (WHERE in_binder)::int AS in_all,
      count(*) FILTER (WHERE owned AND in_binder)::int AS in_owned,
      count(*) FILTER (WHERE NOT owned AND in_binder)::int AS in_missing,
      ${binder ? sql`(SELECT count(*)::int FROM pc_binder_cards WHERE binder_id = ${binder.id})` : sql`0`} AS current_count
    FROM s`));
  const eligible = Number(counts.eligible);
  const owned = Number(counts.owned);
  const missing = eligible - owned;
  if (!binder) return { subset, eligible, owned, missing, binder: null };

  const currentCount = Number(counts.current_count);
  const remaining = Math.max(0, MAX_CARDS_PER_PC_BINDER - currentCount);
  const mk = (total: number, already: number): ModeCounts => {
    const toAdd = total - already;
    const willAdd = Math.min(toAdd, remaining);
    return { eligible: total, alreadyInBinder: already, toAdd, willAdd, overCapacity: toAdd - willAdd };
  };
  return {
    subset, eligible, owned, missing,
    binder: {
      ...binder, currentCount, remaining,
      modes: {
        all: mk(eligible, Number(counts.in_all)),
        owned: mk(owned, Number(counts.in_owned)),
        missing: mk(missing, Number(counts.in_missing)),
      },
    },
  };
}

export async function addSubsetToBinder(
  db: Db,
  { userId, binderId, setId, mode }: { userId: number; binderId: number; setId: number; mode: SubsetAddMode },
): Promise<SubsetAddResult> {
  return db.transaction(async (tx) => {
    // Ownership check and per-binder serialization in one statement.
    const [binder] = rowsOf(await tx.execute(sql`
      SELECT id, name FROM pc_binders WHERE id = ${binderId} AND user_id = ${userId} FOR UPDATE`));
    if (!binder) throw new SubsetAddError(404, "BINDER_NOT_FOUND", "PC binder not found");
    await loadSubset(tx as unknown as Db, setId);

    const filter = modeFilter(mode, userId);
    const [counts] = rowsOf(await tx.execute(sql`
      SELECT count(*)::int AS eligible,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM pc_binder_cards pbc WHERE pbc.binder_id = ${binderId} AND pbc.card_id = c.id))::int AS already,
        (SELECT count(*)::int FROM pc_binder_cards WHERE binder_id = ${binderId}) AS current_count
      FROM cards c WHERE c.set_id = ${setId} AND c.archived_at IS NULL${filter}`));
    const eligible = Number(counts.eligible);
    const skipped = Number(counts.already);
    const toAdd = eligible - skipped;
    const remaining = Math.max(0, MAX_CARDS_PER_PC_BINDER - Number(counts.current_count));
    const limit = Math.min(toAdd, remaining);

    let added = 0;
    if (limit > 0) {
      // Single INSERT ... SELECT in checklist order so the new cards appear in
      // the binder (ordered by added_at, id) the same way the subset is ordered.
      const inserted = await tx.execute(sql`
        INSERT INTO pc_binder_cards (binder_id, card_id)
        SELECT ${binderId}, c.id FROM cards c
        WHERE c.set_id = ${setId} AND c.archived_at IS NULL${filter}
          AND NOT EXISTS (SELECT 1 FROM pc_binder_cards pbc WHERE pbc.binder_id = ${binderId} AND pbc.card_id = c.id)
        ORDER BY ${cardNumberNaturalSortKey(sql`c.card_number`)}, c.id
        LIMIT ${limit}
        ON CONFLICT DO NOTHING`);
      added = (inserted as any).rowCount ?? 0;
    }
    return {
      binderId, binderName: binder.name, mode, eligible, added, skipped,
      overCapacity: toAdd - added,
    };
  });
}
