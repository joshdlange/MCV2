import { sql } from 'drizzle-orm';
import type { db } from '../db';
import type { cards } from '../../shared/schema';
import { applyCardMergePairs } from './mergeDuplicateLegacySets';
import { readReferences, referenceSignature } from './repairToppsChromeMarvel2025';
import reviewed from './auraReviewedFronts.json';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Card = typeof cards.$inferSelect;
export type AuraPair = { source: Card; target: Card };
const fronts: Record<string, string> = reviewed;

// Reference-only import histories, original images and conflicting price estimates
// remain recoverable on the archived IDs. Never replace an existing active image.
export async function mergeAuraCards(tx: Tx, plan: AuraPair[]) {
  const pairs = plan.map(({ source, target }) => ({ dup: source.id, surv: target.id }));
  const ids = pairs.flatMap((p) => [p.dup, p.surv]);
  if (pairs.length !== 230 || new Set(ids).size !== 460) throw Error('Invalid Aura merge graph');
  await tx.execute(
    sql`CREATE TEMP TABLE aura_links(dup int primary key, surv int unique, front text) ON COMMIT DROP`,
  );
  const values = plan.map(({ source, target }) => {
    const front = fronts[source.name];
    const transfer = front && source.frontImageUrl === front && !target.frontImageUrl ? front : null;
    return sql`(${source.id},${target.id},${transfer})`;
  });
  await tx.execute(sql`INSERT INTO aura_links VALUES ${sql.join(values, sql`, `)}`);
  await tx.execute(sql`LOCK TABLE user_collections, user_wishlists, pc_binder_cards, listings,
    pending_card_images, xp_events, scan_uploads, scan_feedback, feed_events, migration_log_cards,
    card_price_cache, card_pricing_state, soldgraph_price_cache, soldgraph_price_demand,
    dev_scan_reference_overrides IN SHARE ROW EXCLUSIVE MODE`);
  async function snapshot() {
    const refs = await readReferences(tx, ids);
    // Preserve both historical cache values when both identities already have one.
    delete refs.card_price_cache;
    const points = new Map<string, number>();
    for (const row of refs.xp_events) {
      const key = `${row.user_id}:${row.event_type}`;
      points.set(key, (points.get(key) ?? 0) + Number(row.points));
    }
    return JSON.stringify([referenceSignature(refs, pairs), [...points].sort()]);
  }
  const before = await snapshot();
  await tx.execute(
    sql`UPDATE migration_log_cards m SET card_id=p.surv FROM aura_links p WHERE m.card_id=p.dup`,
  );
  // The standard merger folds duplicate XP events. Preserve earned points on
  // the one surviving event without creating any new claimable XP.
  await tx.execute(sql`UPDATE xp_events s SET points=s.points+d.points FROM aura_links p
    JOIN xp_events d ON d.card_id=p.dup WHERE s.card_id=p.surv AND s.user_id=d.user_id AND s.event_type=d.event_type`);
  for (const name of [
    'card_price_cache',
    'card_pricing_state',
    'soldgraph_price_demand',
    'soldgraph_price_cache',
  ]) {
    const table = sql.raw(name);
    await tx.execute(sql`UPDATE ${table} d SET card_id=p.surv FROM aura_links p WHERE d.card_id=p.dup
      AND NOT EXISTS (SELECT 1 FROM ${table} s WHERE s.card_id=p.surv)`);
  }
  // Scan embeddings are tied to specific images. Do not repoint or discard a changed reference.
  if (
    (
      await tx.execute(
        sql`SELECT 1 FROM dev_scan_reference_overrides r JOIN aura_links p ON r.card_id=p.dup LIMIT 1`,
      )
    ).rows.length
  )
    throw Error('Review new Aura scan references');
  await tx.execute(sql`INSERT INTO admin_audit_logs(action_type,entity_type,entity_id,entity_name,notes)
    SELECT 'aura_chrome_front_transfer','card',c.id,c.name,json_build_object('side','front','fromCard',p.dup,'to',p.front)::text
    FROM aura_links p JOIN cards c ON c.id=p.surv WHERE p.front IS NOT NULL`);
  await tx.execute(
    sql`UPDATE cards c SET front_image_url=p.front FROM aura_links p WHERE p.surv=c.id AND p.front IS NOT NULL`,
  );
  await applyCardMergePairs(tx, pairs, 'Owner Aura 2025 reconciliation', {
    preserveCollectionMetadata: true,
    imageTransferMode: 'reviewed-separately',
    retainArchivedPriceCache: true,
  });
  if (before !== (await snapshot())) throw Error('Aura reference or earned XP conservation failed');
  const oldRefs = await readReferences(
    tx,
    pairs.map((p) => p.dup),
  );
  delete oldRefs.card_price_cache;
  if (Object.values(oldRefs).some((rows) => rows.length))
    throw Error('Active references on retired Aura cards');
  if (
    (
      await tx.execute(sql`SELECT 1 FROM listings l JOIN aura_links p ON l.card_id=p.surv
    LEFT JOIN user_collections u ON l.user_collection_id=u.id WHERE u.id IS NULL OR u.card_id<>l.card_id OR u.user_id<>l.seller_id LIMIT 1`)
    ).rows.length
  )
    throw Error('Aura listing linkage changed');
  return values.length;
}
