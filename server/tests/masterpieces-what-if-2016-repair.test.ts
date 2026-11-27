import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { sql } from 'drizzle-orm';
import { db, pool, healthPool } from '../db';
import {
  repairMasterpiecesWhatIf2016Tx, MASTERPIECES_WHAT_IF_2016_MARKER as marker,
  masterpiecesWhatIfSlugs as slugs, blackPlateImages,
} from '../seeds/repairMasterpiecesWhatIf2016';

after(async () => { await pool.end(); await healthPool.end(); });
const rollback = new Error('rollback');
const one = async (tx: any, q: any) => (await tx.execute(q)).rows[0] as any;
const prefix = '2016 Upper Deck Marvel Masterpieces - ';
const masterSlug = '2016-upper-deck-marvel-masterpieces';
const names = Array.from({ length: 90 }, (_, i) => `Hero ${i + 1}`);
for (const img of blackPlateImages) names[Number(img.number) - 1] = img.name;

/**
 * Builds an isolated copy of the 2016 What If... family inside the rollback
 * transaction. Real rows (if any) are moved aside by slug so the test behaves
 * the same before and after the repair has been applied to this database.
 */
async function fixture(tx: any, legacyCards: Array<{ v: string; n: number }>) {
  await tx.execute(sql`DELETE FROM startup_migrations WHERE name=${marker}`);
  await tx.execute(sql`UPDATE main_sets SET slug = slug || '-moved-' || id WHERE slug = ${masterSlug}`);
  const childSlugs = [slugs.regularSlug, ...slugs.variants.flatMap(v => [slugs.legacySlug(v), slugs.survivorSlug(v)])];
  await tx.execute(sql`UPDATE card_sets SET slug = slug || '-moved-' || id
    WHERE slug IN (${sql.join(childSlugs.map(s => sql`${s}`), sql`, `)})`);
  const main = await one(tx, sql`INSERT INTO main_sets(name, slug, is_active)
    VALUES ('2016 Upper Deck Marvel Masterpieces', ${masterSlug}, true) RETURNING id`);
  const makeSet = async (slug: string, name: string) => (await one(tx, sql`INSERT INTO card_sets(name, year, slug, main_set_id, is_active)
    VALUES (${name}, 2016, ${slug}, ${main.id}, true) RETURNING id`)).id as number;
  const addCards = async (setId: number, nums: number[], suffix = '') => {
    if (!nums.length) return;
    await tx.execute(sql`INSERT INTO cards(set_id, card_number, name, rarity) VALUES
      ${sql.join(nums.map(n => sql`(${setId}, ${String(n)}, ${names[n - 1] + suffix}, 'Common')`), sql`, `)}`);
  };
  const all = names.map((_, i) => i + 1);
  await addCards(await makeSet(slugs.regularSlug, `${prefix}What If...`), all);
  for (const v of slugs.variants) {
    await addCards(await makeSet(slugs.survivorSlug(v), `${prefix}What If... - ${v}`), all, v === 'Autograph' ? 'AU,' : '');
    await addCards(await makeSet(slugs.legacySlug(v), `${prefix}What If... ${v}`), legacyCards.filter(c => c.v === v).map(c => c.n));
  }
  const cardId = async (slug: string, n: number) =>
    (await one(tx, sql`SELECT c.id FROM cards c JOIN card_sets s ON s.id=c.set_id WHERE s.slug=${slug} AND c.card_number=${String(n)}`)).id as number;
  const user = async (name: string) => (await one(tx, sql`INSERT INTO users(username) VALUES (${name}) RETURNING id`)).id as number;
  return { cardId, user };
}

test('folds legacy What If... buckets, preserves holdings and metadata, assigns plate images, is idempotent', async () => {
  await assert.rejects(db.transaction(async tx => {
    const { cardId, user } = await fixture(tx, [{ v: 'Autograph', n: 87 }, { v: 'Autograph', n: 73 }]);
    const dup = await cardId(slugs.legacySlug('Autograph'), 87);
    const target = await cardId(slugs.survivorSlug('Autograph'), 87);
    const u1 = await user('whatif-fixture-one');
    const u2 = await user('whatif-fixture-two');
    // u1 owns both copies (quantities add; absorbed metadata is audited); u2 owns only the legacy copy.
    await tx.execute(sql`INSERT INTO user_collections(user_id, card_id, quantity, condition, notes) VALUES
      (${u1},${dup},2,'Mint','legacy note'),(${u1},${target},1,'Near Mint','survivor note'),(${u2},${dup},3,'Good','kept note')`);
    await tx.execute(sql`INSERT INTO user_wishlists(user_id, card_id) VALUES (${u2},${dup})`);

    const result = await repairMasterpiecesWhatIf2016Tx(tx);
    assert.equal(result.repaired, true);
    assert.deepEqual((await tx.execute(sql`SELECT user_id, quantity, condition, notes FROM user_collections
      WHERE card_id=${target} ORDER BY user_id`)).rows, [
      { user_id: u1, quantity: 3, condition: 'Near Mint', notes: 'survivor note' },
      { user_id: u2, quantity: 3, condition: 'Good', notes: 'kept note' },
    ]);
    const audit = await one(tx, sql`SELECT notes FROM admin_audit_logs
      WHERE action_type='legacy_powerblast_collection_fold' AND notes::jsonb->>'survivorCardId' = ${String(target)}`);
    assert.equal(JSON.parse(audit.notes).absorbedRow.notes, 'legacy note');
    assert.equal((await one(tx, sql`SELECT count(*)::int n FROM user_wishlists WHERE card_id=${target} AND user_id=${u2}`)).n, 1);
    assert.equal((await one(tx, sql`SELECT count(*)::int n FROM user_collections WHERE card_id=${dup}`)).n, 0);

    for (const v of slugs.variants) {
      const legacy = await one(tx, sql`SELECT is_active, archived_at FROM card_sets WHERE slug=${slugs.legacySlug(v)}`);
      assert.equal(legacy.is_active, false); assert.ok(legacy.archived_at);
      const s = await one(tx, sql`SELECT s.name, s.total_cards, count(c.id)::int n, count(*) FILTER (WHERE c.name LIKE '%AU,')::int au
        FROM card_sets s JOIN cards c ON c.set_id=s.id AND c.archived_at IS NULL WHERE s.slug=${slugs.survivorSlug(v)} GROUP BY s.id`);
      assert.deepEqual([s.name, s.total_cards, s.n, s.au], [`${prefix}What If... ${v}`, 90, 90, 0]);
    }
    // Plate cards keep What If... numbering but stay a separate parallel; regular cards get no plate image.
    for (const img of blackPlateImages) {
      const plate = await one(tx, sql`SELECT front_image_url FROM cards WHERE id=${await cardId(slugs.survivorSlug('Printing Plates Black'), Number(img.number))}`);
      assert.equal(plate.front_image_url, img.url);
      const reg = await one(tx, sql`SELECT front_image_url FROM cards WHERE id=${await cardId(slugs.regularSlug, Number(img.number))}`);
      assert.equal(reg.front_image_url, null);
    }
    assert.deepEqual(await repairMasterpiecesWhatIf2016Tx(tx), { repaired: false });
    throw rollback;
  }), e => e === rollback);
});

test('rolls back on an unexpected card in a legacy bucket', async () => {
  await assert.rejects(db.transaction(async tx => {
    await fixture(tx, []);
    const legacy = await one(tx, sql`SELECT id FROM card_sets WHERE slug=${slugs.legacySlug('Printing Plates Cyan')}`);
    await tx.execute(sql`INSERT INTO cards(set_id, card_number, name, rarity) VALUES (${legacy.id}, '7', 'Not Hero', 'Common')`);
    await repairMasterpiecesWhatIf2016Tx(tx);
  }), /not a checklist duplicate/);
});
