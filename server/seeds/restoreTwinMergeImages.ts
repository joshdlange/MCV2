import { db } from '../db';
import { sql } from 'drizzle-orm';
import { protectedImageSql } from './protectedCardImages';

/**
 * One-time idempotent repair: restore curated card images that the Aug 4 2026
 * legacy duplicate-set merge left on the archived side of a merge pair.
 *
 * Background: the merge folded twin cards into a survivor and only carried a
 * dup's image over when the survivor had NONE. When both twins had an image,
 * the survivor kept its own — even when the curated image (user upload, Drive
 * import, admin upload) lived on the twin that got archived. Result: binder /
 * set views reverted to old images.
 *
 * The exact merge pairs are recoverable from the archive notes: every merged
 * dup was archived with reason "... (merged into card <survivorId>)".
 *
 * Decision rules (front and back independently):
 *  1. An approved user upload for the survivor always wins (the merge already
 *     remapped pending_card_images rows onto survivors).
 *  2. Otherwise the archived dup's image wins when it matches a CURATED path
 *     pattern (see protectedCardImages.ts) and the survivor's current image
 *     does not. Non-curated vs non-curated, curated
 *     vs curated, and legacy local "/uploads/" paths are left untouched —
 *     too ambiguous to auto-repair.
 *
 * Idempotency / safety:
 *  - Runs under an advisory lock.
 *  - Every applied change is recorded in merge_image_repairs; a card+side
 *    already in the ledger is never touched again, so later manual edits are
 *    never clobbered by a re-run.
 *  - Only survivors whose current image is still non-curated are repaired, so
 *    anything an admin has since fixed by hand is skipped automatically.
 *  - Dec 2026 hardening: catalog imports and Image Admin URLs count as
 *    curated, and any survivor whose image was set by a recorded approval
 *    (audit event, applied import, approved photo) is skipped regardless of
 *    URL. The final UPDATE also requires the card to still hold the exact
 *    image the ledger row recorded as old_url.
 */

const LOG = '[Merge Image Repair]';

// SQL boolean: does a URL come from a curated / approved source? Shared with the
// merge seeds so imports and Image Admin replacements count as curated too
// (Dec 2026: the old pattern missed both, so a restart overwrote them).
const CURATED = protectedImageSql;

/**
 * SQL boolean: the survivor card's image was set by a recorded, approved
 * action (Image Admin / photo approval audit event, owner-authorised bulk
 * import, or approved collector photo). Such cards are never auto-repaired,
 * whatever their URL looks like. `since` limits the check to actions after a
 * given moment (used by rule 1 so the approval being applied doesn't block
 * itself); omit it to consider every recorded action.
 */
export function recordedApprovalSql(
  cardExpr: string,
  side: 'front' | 'back',
  opts: { since?: string; hasImportJournal: boolean; includePendingApprovals: boolean },
): string {
  const after = (col: string) => (opts.since ? ` AND ${col} > ${opts.since}` : '');
  const checks = [
    `EXISTS (SELECT 1 FROM admin_audit_logs aud
       WHERE aud.entity_type = 'card' AND aud.entity_id = ${cardExpr}
         AND aud.action_type IN ('card_image_update', 'image_admin_assignment')${after('aud.created_at')})`,
  ];
  // The bulk importer only replaces fronts.
  if (opts.hasImportJournal && side === 'front') {
    checks.push(`EXISTS (SELECT 1 FROM catalog_image_imports cii
       WHERE cii.card_id = ${cardExpr} AND cii.status = 'applied' AND cii.rolled_back_at IS NULL${after('cii.applied_at')})`);
  }
  if (opts.includePendingApprovals) {
    checks.push(`EXISTS (SELECT 1 FROM pending_card_images ap
       WHERE ap.card_id = ${cardExpr} AND ap.status = 'approved' AND ap.${side}_image_url IS NOT NULL${after('ap.reviewed_at')})`);
  }
  return `(${checks.join(' OR ')})`;
}

export async function restoreTwinMergeImages(
  database: Pick<typeof db, 'transaction'> = db,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('restore_twin_merge_images'))`);

    await tx.execute(sql`CREATE TABLE IF NOT EXISTS merge_image_repairs (
      card_id integer NOT NULL,
      side text NOT NULL,
      old_url text,
      new_url text NOT NULL,
      rule text NOT NULL,
      created_at timestamp NOT NULL DEFAULT now(),
      PRIMARY KEY (card_id, side)
    )`);

    const journal: any = await tx.execute(sql`SELECT to_regclass('public.catalog_image_imports') IS NOT NULL AS ok`);
    const hasImportJournal = journal.rows?.[0]?.ok === true;

    for (const side of ['front', 'back'] as const) {
      const col = `${side}_image_url`;

      // Rule 1: latest approved user upload for the survivor wins over a
      // non-curated image — unless a later recorded approval/import replaced it.
      const rule1Cand = `
        approved AS (
          SELECT DISTINCT ON (p.card_id) p.card_id, p.${col} AS new_url, p.reviewed_at
          FROM pending_card_images p
          WHERE p.status = 'approved' AND p.${col} IS NOT NULL
            AND EXISTS (SELECT 1 FROM cards d
                        WHERE d.archive_reason LIKE 'Legacy duplicate set merged%'
                          AND (regexp_match(d.archive_reason, 'merged into card (\\d+)'))[1]::int = p.card_id)
          ORDER BY p.card_id, p.reviewed_at DESC NULLS LAST, p.id DESC
        ),
        cand AS (
          SELECT a.card_id, s.${col} AS old_url, a.new_url,
                 ${recordedApprovalSql('a.card_id', side, {
                   since: "COALESCE(a.reviewed_at, 'epoch'::timestamp) + interval '1 minute'",
                   hasImportJournal, includePendingApprovals: false,
                 })} AS is_protected
          FROM approved a
          JOIN cards s ON s.id = a.card_id
          WHERE s.${col} IS DISTINCT FROM a.new_url
            AND (s.${col} IS NULL OR NOT ${CURATED(`s.${col}`)})
            AND NOT EXISTS (SELECT 1 FROM merge_image_repairs r
                            WHERE r.card_id = a.card_id AND r.side = '${side}')
        )`;
      const r1: any = await tx.execute(sql.raw(`
        WITH ${rule1Cand},
        ins AS (
          INSERT INTO merge_image_repairs (card_id, side, old_url, new_url, rule)
          SELECT card_id, '${side}', old_url, new_url, 'approved_upload_wins' FROM cand
          WHERE NOT is_protected
          ON CONFLICT DO NOTHING
          RETURNING card_id, new_url, old_url
        )
        UPDATE cards c SET ${col} = ins.new_url
        FROM ins WHERE c.id = ins.card_id AND c.${col} IS NOT DISTINCT FROM ins.old_url
      `));
      const s1: any = await tx.execute(sql.raw(`WITH ${rule1Cand} SELECT count(*)::int AS n FROM cand WHERE is_protected`));
      console.log(`${LOG} ${side}: applied ${r1.rowCount ?? 0} approved upload(s) to merge survivors; ` +
        `skipped ${s1.rows?.[0]?.n ?? 0} protected`);

      // Rule 2: curated image on the archived dup, non-curated on the survivor,
      // and no recorded approval/import ever set the survivor's image.
      const rule2Cand = `
        pairs AS (
          SELECT d.id AS dup_id,
                 (regexp_match(d.archive_reason, 'merged into card (\\d+)'))[1]::int AS surv_id,
                 d.${col} AS dup_url
          FROM cards d
          WHERE d.archive_reason LIKE 'Legacy duplicate set merged%'
            AND d.archived_at IS NOT NULL
        ),
        cand AS (
          SELECT p.surv_id, s.${col} AS old_url,
                 -- if several dups map to one survivor, pick one deterministically
                 (array_agg(p.dup_url ORDER BY p.dup_id DESC))[1] AS new_url,
                 ${recordedApprovalSql('p.surv_id', side, { hasImportJournal, includePendingApprovals: true })} AS is_protected
          FROM pairs p
          JOIN cards s ON s.id = p.surv_id
          WHERE p.dup_url IS NOT NULL
            AND ${CURATED('p.dup_url')}
            AND (s.${col} IS NULL OR NOT ${CURATED(`s.${col}`)})
            AND s.${col} IS DISTINCT FROM p.dup_url
            AND NOT EXISTS (SELECT 1 FROM merge_image_repairs r
                            WHERE r.card_id = p.surv_id AND r.side = '${side}')
          GROUP BY p.surv_id, s.${col}
        )`;
      const r2: any = await tx.execute(sql.raw(`
        WITH ${rule2Cand},
        ins AS (
          INSERT INTO merge_image_repairs (card_id, side, old_url, new_url, rule)
          SELECT surv_id, '${side}', old_url, new_url, 'curated_dup_over_noncurated_surv' FROM cand
          WHERE NOT is_protected
          ON CONFLICT DO NOTHING
          RETURNING card_id, new_url, old_url
        )
        UPDATE cards c SET ${col} = ins.new_url
        FROM ins WHERE c.id = ins.card_id AND c.${col} IS NOT DISTINCT FROM ins.old_url
      `));
      const s2: any = await tx.execute(sql.raw(`WITH ${rule2Cand} SELECT count(*)::int AS n FROM cand WHERE is_protected`));
      console.log(`${LOG} ${side}: restored ${r2.rowCount ?? 0} curated image(s) from archived merge twins; ` +
        `skipped ${s2.rows?.[0]?.n ?? 0} protected`);
    }
  });

  console.log(`${LOG} Complete`);
}
