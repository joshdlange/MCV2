import test from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { db, pool } from '../db';
import { restoreOverwrittenApprovedImages } from '../seeds/restoreOverwrittenApprovedImages';
import { restoreTwinMergeImages } from '../seeds/restoreTwinMergeImages';
import { saveAutomaticImage, MISSING_FRONT_IMAGE_VALUES } from '../services/automaticImagePolicy';

const CDN = 'https://res.cloudinary.com/dgu7hjfvn/image/upload';
const imported = (n: number) => `${CDN}/f_auto,q_auto,c_limit,w_1600/v1/marvel-cards/catalog-standard/card_${n}_front_abc.webp`;
const imageAdmin = (n: number) => `${CDN}/v1/marvel-cards/image-admin/card_${n}_front_1_x.jpg`;
const wrong = (n: number) => `${CDN}/mcv/sets/Test What If/twin_${n}.jpg`;

test('approved restore puts back ledgered imported / Image Admin images once, audited, and restarts keep them', async () => {
  const rollback = new Error('intentional test rollback');
  await assert.rejects(db.transaction(async (tx) => {
    const database = { transaction: async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx) };
    const setId = Number(((await tx.execute(sql`SELECT id FROM card_sets ORDER BY id LIMIT 1`)) as any).rows[0].id);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS merge_image_repairs (card_id integer NOT NULL, side text NOT NULL,
      old_url text, new_url text NOT NULL, rule text NOT NULL, created_at timestamp NOT NULL DEFAULT now(), PRIMARY KEY (card_id, side))`);
    const make = async (name: string, front: string, archivedTwinOf?: number) => Number(((await tx.execute(sql`
      INSERT INTO cards (set_id, card_number, name, rarity, front_image_url, archived_at, archive_reason)
      VALUES (${setId}, 'R1', ${'restore-test ' + name}, 'Common', ${front},
        ${archivedTwinOf ? sql`now() - interval '30 days'` : sql`NULL`},
        ${archivedTwinOf ? 'Legacy duplicate set merged (test) (merged into card ' + archivedTwinOf + ')' : null})
      RETURNING id`)) as any).rows[0].id);
    const ledger = (id: number, oldUrl: string) => tx.execute(sql`INSERT INTO merge_image_repairs (card_id, side, old_url, new_url, rule)
      VALUES (${id}, 'front', ${oldUrl}, ${wrong(id)}, 'curated_dup_over_noncurated_surv')`);
    const front = async (id: number) => ((await tx.execute(sql`SELECT front_image_url FROM cards WHERE id = ${id}`)) as any).rows[0].front_image_url;

    const imp = await make('imported', 'x'); await tx.execute(sql`UPDATE cards SET front_image_url = ${wrong(imp)} WHERE id = ${imp}`);
    await make('twin', wrong(imp), imp); await ledger(imp, imported(imp));
    const adm = await make('image-admin', 'x'); await tx.execute(sql`UPDATE cards SET front_image_url = ${wrong(adm)} WHERE id = ${adm}`);
    await make('twin', wrong(adm), adm); await ledger(adm, imageAdmin(adm));
    // Changed by hand since the bad repair: must be left alone.
    const changed = await make('changed-since', `${CDN}/v1/user_uploads/9/9/front.jpg`); await ledger(changed, imageAdmin(changed));
    // Legitimate repair (old image was an auto-migrated one): not part of the restore.
    const legit = await make('legit', wrong(0)); await tx.execute(sql`UPDATE cards SET front_image_url = ${wrong(legit)} WHERE id = ${legit}`);
    await ledger(legit, `${CDN}/v1/marvel-cards/external-migration/card_${legit}_front.jpg`);
    // Ledgered and wrong, but NOT on the approved list.
    const unlisted = await make('unlisted', 'x'); await tx.execute(sql`UPDATE cards SET front_image_url = ${wrong(unlisted)} WHERE id = ${unlisted}`);
    await ledger(unlisted, imageAdmin(unlisted));

    const allowed = [imp, adm, changed, legit];
    assert.equal(await restoreOverwrittenApprovedImages(database as any, allowed), 2);
    for (let i = 0; i < 3; i++) {
      assert.equal(await restoreOverwrittenApprovedImages(database as any, allowed), 0);
      await restoreTwinMergeImages(database as any); // the repair must not undo the restore
    }
    assert.equal(await front(imp), imported(imp));
    assert.equal(await front(adm), imageAdmin(adm));
    assert.equal(await front(changed), `${CDN}/v1/user_uploads/9/9/front.jpg`);
    assert.equal(await front(legit), wrong(legit));
    assert.equal(await front(unlisted), wrong(unlisted));
    const audits: any = await tx.execute(sql`SELECT entity_id, notes FROM admin_audit_logs
      WHERE action_type = 'merge_image_restore' AND entity_id IN (${imp}, ${adm}) ORDER BY entity_id`);
    assert.equal(audits.rows.length, 2);
    assert.deepEqual(JSON.parse(audits.rows[0].notes).from, wrong(imp));
    assert.deepEqual(JSON.parse(audits.rows[0].notes).to, imported(imp));
    throw rollback;
  }), (error) => error === rollback);
});

test('missing-image job save never overwrites an image set while the job was searching', async () => {
  const setId = Number(((await db.execute(sql`SELECT s.id FROM card_sets s WHERE s.slug NOT LIKE '%spectrum%' ORDER BY s.id LIMIT 1`)) as any).rows[0].id);
  const ids: number[] = [];
  try {
    const make = async (front: string | null) => {
      const id = Number(((await db.execute(sql`INSERT INTO cards (set_id, card_number, name, rarity, front_image_url)
        VALUES (${setId}, 'G1', 'missing-guard test', 'Common', ${front}) RETURNING id`)) as any).rows[0].id);
      ids.push(id); return id;
    };
    const front = async (id: number) => ((await db.execute(sql`SELECT front_image_url FROM cards WHERE id = ${id}`)) as any).rows[0].front_image_url;
    const found = `${CDN}/v1/marvel-cards/card_1_ebay.jpg`;

    // Qualifying cards (no image / each placeholder) still receive the found image.
    for (const value of [null, ...MISSING_FRONT_IMAGE_VALUES]) {
      const id = await make(value);
      assert.equal(await saveAutomaticImage(id, found, { onlyIfMissing: true }), true, String(value));
      assert.equal(await front(id), found);
    }
    // Race: qualified while missing, then approved/imported before the save.
    for (const approved of [imported(1), imageAdmin(1), `${CDN}/v1/user_uploads/1/1/front.jpg`]) {
      const id = await make(null);
      await db.execute(sql`UPDATE cards SET front_image_url = ${approved} WHERE id = ${id}`);
      assert.equal(await saveAutomaticImage(id, found, { onlyIfMissing: true }), false);
      assert.equal(await front(id), approved);
    }
    // Truly concurrent: an approval transaction holding the row commits first; the save then sees it and does nothing.
    const id = await make(null);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE cards SET front_image_url = $1 WHERE id = $2', [imported(2), id]);
      const pending = saveAutomaticImage(id, found, { onlyIfMissing: true });
      await new Promise((r) => setTimeout(r, 300));
      await client.query('COMMIT');
      assert.equal(await pending, false);
    } finally { client.release(); }
    assert.equal(await front(id), imported(2));
    // Admin "find image" callers (no option) keep their existing behaviour.
    assert.equal(await saveAutomaticImage(id, found), true);
  } finally {
    if (ids.length) await db.execute(sql`DELETE FROM cards WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  }
});

test.after(async () => { await pool.end(); });
