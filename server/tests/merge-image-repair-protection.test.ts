import test from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { db, pool } from '../db';
import { restoreTwinMergeImages } from '../seeds/restoreTwinMergeImages';
import { isProtectedImageUrl, protectedImageSql } from '../seeds/protectedCardImages';

const CDN = 'https://res.cloudinary.com/dgu7hjfvn/image/upload';
const urls = {
  twin: (n: number) => `${CDN}/mcv/sets/Test Set/twin_${n}.jpg`,
  imported: `${CDN}/f_auto,q_auto,c_limit,w_1600/v1/marvel-cards/catalog-standard/card_1_front_abc.jpg`,
  imageAdmin: `${CDN}/v1/marvel-cards/image-admin/card_1_front_1_x.jpg`,
  migrated: (n: number) => `${CDN}/v1/marvel-cards/external-migration/card_${n}_front.jpg`,
  userUpload: `${CDN}/v1/user_uploads/7/1/front.jpg`,
};

test('protected URL patterns agree in JS and SQL', async () => {
  const samples = [urls.imported, urls.imageAdmin, urls.userUpload, urls.twin(1),
    `${CDN}/v1/marvel-cards/card_9_123.jpg`, urls.migrated(1), 'https://img.comc.com/i/x.jpg',
    `${CDN}/v1/marvel-cards/cardX_9.jpg`];
  for (const url of samples) {
    const r: any = await db.execute(sql.raw(`SELECT ${protectedImageSql(`'${url}'`)} AS p`));
    assert.equal(r.rows[0].p, isProtectedImageUrl(url), url);
  }
  assert.equal(isProtectedImageUrl(urls.imported), true);
  assert.equal(isProtectedImageUrl(urls.imageAdmin), true);
  assert.equal(isProtectedImageUrl(urls.migrated(1)), false);
  // "_" must be a literal underscore, not a LIKE wildcard.
  assert.equal(isProtectedImageUrl(`${CDN}/v1/marvel-cards/cardX_9.jpg`), false);
});

test('merge image repair never overwrites imported or approved images, still repairs, and is restart-stable', async () => {
  const rollback = new Error('intentional test rollback');
  await assert.rejects(db.transaction(async (tx) => {
    const database = { transaction: async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx) };
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS catalog_image_imports (
      id serial PRIMARY KEY, batch_id text NOT NULL, card_id integer NOT NULL, master_set_id integer,
      subset_id integer NOT NULL, card_number text NOT NULL, action text NOT NULL, source_file text NOT NULL,
      source_sha256 text NOT NULL, previous_front_url text, previous_public_id text, new_front_url text,
      new_public_id text, status text NOT NULL, error text, had_scan_reference boolean,
      scan_reference_written boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      applied_at timestamptz, rolled_back_at timestamptz)`);
    const setRow: any = await tx.execute(sql`SELECT id FROM card_sets ORDER BY id LIMIT 1`);
    const userRow: any = await tx.execute(sql`SELECT id FROM users ORDER BY id LIMIT 1`);
    const setId = Number(setRow.rows[0].id);
    const userId = Number(userRow.rows[0].id);

    const makeCard = async (name: string, front: string | null): Promise<number> => {
      const r: any = await tx.execute(sql`INSERT INTO cards (set_id, card_number, name, rarity, front_image_url)
        VALUES (${setId}, 'T1', ${'merge-protect ' + name}, 'Common', ${front}) RETURNING id`);
      return Number(r.rows[0].id);
    };
    const makeTwin = async (survivorId: number, front: string) => {
      await tx.execute(sql`INSERT INTO cards (set_id, card_number, name, rarity, front_image_url, archived_at, archive_reason)
        VALUES (${setId}, 'T1', 'merge-protect twin', 'Common', ${front}, now() - interval '30 days',
          ${'Legacy duplicate set merged (test) (merged into card ' + survivorId + ')'})`);
    };
    const front = async (id: number) =>
      ((await tx.execute(sql`SELECT front_image_url FROM cards WHERE id = ${id}`)) as any).rows[0].front_image_url;
    const ledger = async (id: number) =>
      ((await tx.execute(sql`SELECT old_url, new_url, rule FROM merge_image_repairs WHERE card_id = ${id} AND side = 'front'`)) as any).rows;

    // 1. Imported image (catalog-standard URL + applied journal row): the Cosmic Ghost Rider case.
    const imported = await makeCard('imported', urls.imported);
    await makeTwin(imported, urls.twin(1));
    await tx.execute(sql`INSERT INTO catalog_image_imports (batch_id, card_id, subset_id, card_number, action,
      source_file, source_sha256, new_front_url, status, applied_at)
      VALUES ('test', ${imported}, ${setId}, 'T1', 'REPLACE', 'x.jpg', ${'sha-' + imported}, ${urls.imported}, 'applied', now())`);
    // 2. Image Admin replacement (URL only — the 26 What If cards case).
    const imageAdmin = await makeCard('image-admin', urls.imageAdmin);
    await makeTwin(imageAdmin, urls.twin(2));
    // 3. Recorded approval with a URL that does NOT look curated: the audit event alone protects it.
    const audited = await makeCard('audited', urls.migrated(3));
    await makeTwin(audited, urls.twin(3));
    await tx.execute(sql`INSERT INTO admin_audit_logs (action_type, entity_type, entity_id, notes)
      VALUES ('card_image_update', 'card', ${audited}, '{"source":"test"}')`);
    // 4. Imported journal row but URL not under catalog-standard: journal alone protects it.
    const journalOnly = await makeCard('journal-only', urls.migrated(4));
    await makeTwin(journalOnly, urls.twin(4));
    await tx.execute(sql`INSERT INTO catalog_image_imports (batch_id, card_id, subset_id, card_number, action,
      source_file, source_sha256, new_front_url, status, applied_at)
      VALUES ('test', ${journalOnly}, ${setId}, 'T1', 'REPLACE', 'x.jpg', ${'sha-' + journalOnly}, ${urls.migrated(4)}, 'applied', now())`);
    // 5. Legitimate repair: auto-migrated survivor image, curated twin, no approvals.
    const legit = await makeCard('legit', urls.migrated(5));
    await makeTwin(legit, urls.twin(5));
    // 6. Legitimate repair: survivor has no image at all.
    const empty = await makeCard('empty', null);
    await makeTwin(empty, urls.twin(6));
    // 7. Rule 1: approved collector photo wins over auto-migrated image.
    const rule1 = await makeCard('rule1', urls.migrated(7));
    await makeTwin(rule1, `${CDN}/v1/marvel-cards/external-migration/twin_7.jpg`);
    await tx.execute(sql`INSERT INTO pending_card_images (user_id, card_id, front_image_url, status, reviewed_at)
      VALUES (${userId}, ${rule1}, ${urls.userUpload}, 'approved', now() - interval '10 days')`);
    // 8. Rule 1 blocked: approved photo, but a later Image Admin audit event replaced it.
    const rule1Later = await makeCard('rule1-later', urls.migrated(8));
    await makeTwin(rule1Later, `${CDN}/v1/marvel-cards/external-migration/twin_8.jpg`);
    await tx.execute(sql`INSERT INTO pending_card_images (user_id, card_id, front_image_url, status, reviewed_at)
      VALUES (${userId}, ${rule1Later}, ${urls.userUpload}, 'approved', now() - interval '10 days')`);
    await tx.execute(sql`INSERT INTO admin_audit_logs (action_type, entity_type, entity_id, notes, created_at)
      VALUES ('card_image_update', 'card', ${rule1Later}, '{"source":"image_admin"}', now() - interval '2 days')`);

    // Several restarts in a row.
    for (let i = 0; i < 3; i++) await restoreTwinMergeImages(database as Pick<typeof db, 'transaction'>);

    assert.equal(await front(imported), urls.imported);
    assert.equal(await front(imageAdmin), urls.imageAdmin);
    assert.equal(await front(audited), urls.migrated(3));
    assert.equal(await front(journalOnly), urls.migrated(4));
    assert.equal(await front(rule1Later), urls.migrated(8));
    for (const id of [imported, imageAdmin, audited, journalOnly, rule1Later]) assert.deepEqual(await ledger(id), []);

    assert.equal(await front(legit), urls.twin(5));
    assert.deepEqual(await ledger(legit), [{ old_url: urls.migrated(5), new_url: urls.twin(5), rule: 'curated_dup_over_noncurated_surv' }]);
    assert.equal(await front(empty), urls.twin(6));
    assert.deepEqual(await ledger(empty), [{ old_url: null, new_url: urls.twin(6), rule: 'curated_dup_over_noncurated_surv' }]);
    assert.equal(await front(rule1), urls.userUpload);
    assert.equal((await ledger(rule1))[0].rule, 'approved_upload_wins');

    // A later manual change to a repaired card survives further restarts.
    const manual = urls.migrated(55);
    await tx.execute(sql`UPDATE cards SET front_image_url = ${manual} WHERE id = ${legit}`);
    for (let i = 0; i < 2; i++) await restoreTwinMergeImages(database as Pick<typeof db, 'transaction'>);
    assert.equal(await front(legit), manual);
    assert.equal((await ledger(legit)).length, 1);

    throw rollback;
  }), (error) => error === rollback);
});

test.after(async () => { await pool.end(); });
