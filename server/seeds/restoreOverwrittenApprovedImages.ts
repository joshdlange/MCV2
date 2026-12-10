import { db } from '../db';
import { sql } from 'drizzle-orm';

/**
 * One-time, owner-approved (Dec 10 2026) restore of the 27 approved card images
 * that the merge image repair overwrote before its protection fix:
 *  - Cosmic Ghost Rider (48146): its verified catalog import (batch-4).
 *  - 26 2023 What If…? 1990 Marvel Universe cards: their earlier Image Admin images.
 *
 * Source of truth is the repair's own ledger (merge_image_repairs.old_url). A card
 * is restored only when it is on the approved list, its ledger entry shows an
 * imported / Image Admin image was replaced, and it STILL shows the exact image
 * the repair put there — anything changed since (by hand or otherwise) is left
 * alone. Each restore is recorded in admin_audit_logs as 'merge_image_restore'
 * with the before/after URLs. Idempotent: restored cards no longer match.
 */
const LOG = '[Approved Image Restore]';
export const APPROVED_RESTORE_CARD_IDS = [
  48146,
  54704, 54705, 54707, 54708, 54709, 54712, 54715, 54717, 54719, 54720, 54721, 54724, 54726,
  54727, 54728, 54729, 54730, 54731, 54735, 54737, 54738, 54744, 54745, 54749, 54750, 54752,
] as const;

export async function restoreOverwrittenApprovedImages(
  database: Pick<typeof db, 'transaction'> = db,
  cardIds: readonly number[] = APPROVED_RESTORE_CARD_IDS,
): Promise<number> {
  const ids = sql.join(cardIds.map((id) => sql`${id}`), sql`, `);
  const restored = await database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('restore_overwritten_approved_images'))`);
    const ledger: any = await tx.execute(sql`SELECT to_regclass('public.merge_image_repairs') IS NOT NULL AS ok`);
    if (ledger.rows?.[0]?.ok !== true) return [];
    const result: any = await tx.execute(sql`
      WITH cand AS (
        SELECT r.card_id, r.new_url AS wrong_url, r.old_url AS approved_url
        FROM merge_image_repairs r
        WHERE r.side = 'front' AND r.card_id IN (${ids})
          AND (r.old_url LIKE '%/marvel-cards/catalog-standard/%' OR r.old_url LIKE '%/marvel-cards/image-admin/%')
      ),
      upd AS (
        UPDATE cards c SET front_image_url = cand.approved_url
        FROM cand
        WHERE c.id = cand.card_id AND c.front_image_url = cand.wrong_url
        RETURNING c.id, c.name, cand.wrong_url, cand.approved_url
      ),
      audit AS (
        INSERT INTO admin_audit_logs (action_type, entity_type, entity_id, entity_name, notes)
        SELECT 'merge_image_restore', 'card', upd.id, upd.name,
               json_build_object('side', 'front', 'from', upd.wrong_url, 'to', upd.approved_url,
                                 'reason', 'owner-approved restore of image overwritten by merge image repair')::text
        FROM upd
        RETURNING entity_id
      )
      SELECT entity_id AS id FROM audit`);
    return (result.rows ?? []).map((r: any) => Number(r.id));
  });
  console.log(`${LOG} restored ${restored.length} approved image(s)${restored.length ? `: ${restored.join(', ')}` : ''}`);
  return restored.length;
}
