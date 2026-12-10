import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { MODEL_VERSION, VECTOR_DIMENSIONS } from '../services/catalogVisualModel';
import {
  DevScanVisualService, loadDevScanSupplement,
  type DevScanCatalogCard, type DevScanFrozenIndex, type DevScanSupplement,
} from '../services/devScanVisual';

// Stage 2 supplement precedence, exact image identity and exclusion rules.
const enabled = { NODE_ENV: 'development', SCAN_VISUAL_RETRIEVAL: 'on' };
const vector = (d: number) => Array.from({ length: VECTOR_DIMENSIONS }, (_, i) => i === d ? 1 : 0);
const card = (id: number, url: string | null, extra: Partial<DevScanCatalogCard> = {}): DevScanCatalogCard => ({
  id, name: `Card ${id}`, active: true, cardNumber: String(id), frontImageUrl: url, variation: null, isInsert: false,
  setName: 'Base', mainSetName: 'Test set', setYear: 2026, isInsertSubset: false, ...extra,
});
/** Frozen rows: card 1 → dim 0 (image "old-1"), card 2 → dim 1. Cards 3+ have no frozen vector. */
function world(catalog: DevScanCatalogCard[], entries: { url: string; cardIds: number[]; dim: number }[]) {
  const index: DevScanFrozenIndex = { model: MODEL_VERSION, indexed: 2, manifestCount: 2, missing: 0,
    rows: [{ k: 0, cardIds: [1] }, { k: 1, cardIds: [2] }] };
  const matrix = Float32Array.from([...vector(0), ...vector(1)]);
  const svc = new DevScanVisualService(index, matrix, catalog, undefined, 4, enabled);
  const supplement: DevScanSupplement = { model: MODEL_VERSION, entries: entries.map(({ url, cardIds }) => ({ url, cardIds })),
    matrix: Float32Array.from(entries.flatMap(e => vector(e.dim))) };
  return { svc, info: svc.setSupplement(supplement) };
}
const top = (svc: DevScanVisualService, dim: number) => svc.rankVectors([vector(dim)]);
const offered = (svc: DevScanVisualService, dim: number) => top(svc, dim).matches.map(m => m.cardId);
/** Direct image score of a card for a one-hot query (the tiny fixture offers every card, so use scores). */
const sim = (svc: DevScanVisualService, dim: number, id: number) => top(svc, dim).matches.find(m => m.cardId === id && m.retrievalSource === 'image')?.imageSimilarity;

test('supplement covers a card only while its current image is the entry image, and masks the outdated frozen vector', () => {
  const { svc } = world([card(1, 'new-1'), card(2, 'b'), card(3, 'c')], [{ url: 'new-1', cardIds: [1], dim: 5 }, { url: 'c', cardIds: [3], dim: 6 }]);
  assert.equal(top(svc, 5).rankedCardIds![0], 1, 'updated image recognised');
  assert.equal(top(svc, 6).rankedCardIds![0], 3, 'new card recognised');
  assert.equal(sim(svc, 0, 1), 0, 'outdated frozen vector no longer scores');
  assert.equal(svc.supplementCoverage(), 2);
  // Image changed again after the build: the entry no longer applies.
  svc.updateSupplementCards([{ id: 1, url: 'newer-1', active: true }, { id: 3, url: 'c', active: true }], [1, 3]);
  assert.equal(sim(svc, 5, 1), 0, 'entry no longer applies');
  assert.equal(sim(svc, 0, 1), 1, 'Stage 1 behaviour for an unreferenced changed image is unchanged');
  assert.equal(svc.supplementCoverage(), 1);
});

test('a built entry whose URL never matched the catalog does not apply', () => {
  const { svc } = world([card(1, 'old-1'), card(2, 'b'), card(3, 'c')], [{ url: 'something-else', cardIds: [3], dim: 6 }]);
  assert.ok(!top(svc, 6).rankedCardIds!.includes(3));
  assert.equal(top(svc, 0).rankedCardIds![0], 1, 'frozen index untouched');
});

test('valid per-card references win; outdated references never suppress supplement data', () => {
  const { svc } = world([card(1, 'new-1'), card(2, 'b'), card(3, 'c')], [{ url: 'new-1', cardIds: [1], dim: 5 }, { url: 'c', cardIds: [3], dim: 6 }]);
  // Valid reference (vector present) for card 1 wins over its supplement entry.
  svc.setReferenceOverride(1, 'new-1', vector(7));
  assert.equal(top(svc, 7).rankedCardIds![0], 1);
  assert.equal(sim(svc, 5, 1), 0);
  // Outdated reference for card 3 (null vector, current URL c): supplement still applies.
  svc.setReferenceOverride(3, 'c', null);
  assert.equal(top(svc, 6).rankedCardIds![0], 3);
  // Reference becomes outdated for card 1 while the current image is still new-1: supplement takes over again.
  svc.setReferenceOverride(1, 'new-1', null);
  assert.equal(top(svc, 5).rankedCardIds![0], 1);
  // Outdated reference whose current image differs from the entry: card stays masked (no stale vector served).
  svc.setReferenceOverride(1, 'newest-1', null);
  assert.equal(sim(svc, 5, 1), undefined);
  assert.equal(sim(svc, 0, 1), undefined);
});

test('shared image = one piece of evidence: every card on it is offered with the same score', () => {
  const cat = [card(1, 'old-1'), card(2, 'b'),
    card(3, 'shared', { name: 'Hero', variation: null }), card(4, 'shared', { name: 'Hero', variation: 'Gold' }),
    card(5, 'shared', { name: 'Hero (catalog name differs)', setName: 'Parallel' })];
  const { svc } = world(cat, [{ url: 'shared', cardIds: [3, 4, 5], dim: 6 }]);
  const r = top(svc, 6);
  const scores = r.matches.filter(m => [3, 4, 5].includes(m.cardId)).map(m => m.imageSimilarity);
  assert.deepEqual(new Set(r.matches.map(m => m.cardId)), new Set([3, 4, 5, ...r.matches.map(m => m.cardId).filter(id => id < 3)]));
  assert.equal(scores.length, 3, 'all plausible parallels kept, including a differently named one');
  assert.ok(scores.every(s => s === 1));
  assert.equal(r.families[0].options.length >= 2, true);
});

test('archived and deleted cards never appear, at startup or after a background status change', () => {
  const cat = [card(1, 'old-1'), card(2, 'b'), card(3, 'c'), card(4, 'c', { active: false }), card(6, 'f')];
  const { svc, info } = world(cat, [{ url: 'c', cardIds: [3, 4, 99], dim: 6 }, { url: 'f', cardIds: [6], dim: 8 }]);
  assert.equal(info.ignoredMissing, 1, 'card 99 is not in the catalog (deleted)');
  assert.ok(offered(svc, 6).includes(3));
  assert.ok(!offered(svc, 6).some(id => id === 4 || id === 99));
  // Card 3 archived while running; card 6 deleted (missing from the status rows).
  svc.updateSupplementCards([{ id: 3, url: 'c', active: false }, { id: 4, url: 'c', active: false }], [3, 4, 6]);
  assert.ok(!offered(svc, 6).includes(3));
  assert.ok(!offered(svc, 8).includes(6));
  // Deleted card signalled by the reference cache ("" URL) is dropped from frozen ranking and alternatives too.
  svc.setReferenceOverride(2, '', null);
  assert.ok(!offered(svc, 1).includes(2));
});

test('a flagged bad image is lifted only by a supplement vector of a different image', () => {
  const { svc } = world([card(1, 'new-1'), card(2, 'b'), card(3, 'bad-3')], [{ url: 'new-1', cardIds: [1], dim: 5 }, { url: 'bad-3', cardIds: [3], dim: 6 }]);
  svc.setBadImages(new Map([[1, 'old-1'], [3, 'bad-3']]));
  assert.equal(top(svc, 5).rankedCardIds![0], 1);
  assert.ok(!offered(svc, 6).includes(3));
});

test('loader: optional, kill switch, checksums, duplicate card IDs and model are enforced', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scan-supplement-'));
  const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const write = async (meta: object, vectors: number[][]) => {
    const json = Buffer.from(JSON.stringify(meta)), f32 = Buffer.from(Float32Array.from(vectors.flat()).buffer);
    await fs.writeFile(path.join(dir, 'supplement.json'), json);
    await fs.writeFile(path.join(dir, 'supplement.f32'), f32);
    await fs.writeFile(path.join(dir, 'verify.json'), JSON.stringify({ rows: vectors.length, f32Sha256: hash(f32), jsonSha256: hash(json), badNorm: 0 }));
  };
  try {
    assert.equal(await loadDevScanSupplement(dir), null, 'no supplement installed');
    await write({ model: MODEL_VERSION, entries: [{ url: 'a', cardIds: [1, 2] }] }, [vector(0)]);
    assert.equal((await loadDevScanSupplement(dir))!.entries.length, 1);
    assert.equal(await loadDevScanSupplement(dir, { SCAN_INDEX_SUPPLEMENT: 'off' }), null);
    await write({ model: MODEL_VERSION, entries: [{ url: 'a', cardIds: [1] }, { url: 'b', cardIds: [1] }] }, [vector(0), vector(1)]);
    await assert.rejects(loadDevScanSupplement(dir), /duplicate/);
    await write({ model: 'other', entries: [{ url: 'a', cardIds: [1] }] }, [vector(0)]);
    await assert.rejects(loadDevScanSupplement(dir), /model/);
    await write({ model: MODEL_VERSION, entries: [{ url: 'a', cardIds: [1] }] }, [vector(0).map(v => v * 2)]);
    await assert.rejects(loadDevScanSupplement(dir), /norm/);
    await write({ model: MODEL_VERSION, entries: [{ url: 'a', cardIds: [1] }] }, [vector(0)]);
    await fs.appendFile(path.join(dir, 'supplement.f32'), Buffer.alloc(4));
    await assert.rejects(loadDevScanSupplement(dir), /checksum/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
