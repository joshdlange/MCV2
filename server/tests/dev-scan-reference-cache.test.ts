import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { MODEL_VERSION, VECTOR_DIMENSIONS } from '../services/catalogVisualModel';
import {
  DevScanReferenceCache, MAX_REFERENCE_ROWS, type ReferenceSource, type ReferenceMeta,
} from '../services/devScanReferenceCache';
import { DevScanVisualService, type DevScanCatalogCard, type DevScanFrozenIndex } from '../services/devScanVisual';

const png = () => sharp({ create: { width: 20, height: 30, channels: 3, background: '#888888' } }).png().toBuffer();
const enabled = { NODE_ENV: 'development', SCAN_VISUAL_RETRIEVAL: 'on' };
const unit = (seed: number) => {
  const v = Array.from({ length: VECTOR_DIMENSIONS }, (_, i) => Math.sin(seed * 7.13 + i * 0.37));
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map(x => x / n);
};

/** Mirrors dev_scan_reference_overrides JOIN cards, including the OLD per-scan read. */
class FakeTable {
  cards = new Map<number, string | null>();
  refs = new Map<number, { image_url: string; model: string; embedding: number[]; updated: number }>();
  clock = 1;
  calls = { snapshots: 0, fingerprints: 0, lists: 0, embeddingIds: 0 };
  failNext: string | null = null;
  gate: Promise<void> | null = null;
  upsert(id: number, url: string, embedding: number[], model = MODEL_VERSION) {
    this.refs.set(id, { image_url: url, model, embedding, updated: this.clock++ });
  }
  private meta(): ReferenceMeta[] {
    return [...this.refs].filter(([id]) => this.cards.has(id)).map(([id, r]) => {
      const current = this.cards.get(id) ?? null;
      return { card_id: id, image_url: current ?? '', stamp: String(r.updated), valid: current !== null && r.image_url === current && r.model === MODEL_VERSION };
    });
  }
  /** Exact semantics of the removed readDevScanReferences(). */
  oldRead() {
    return this.meta().map(m => ({ card_id: m.card_id, image_url: m.image_url, embedding: m.valid ? this.refs.get(m.card_id)!.embedding : null }));
  }
  private hash() { return createHash('md5').update(JSON.stringify(this.meta())).digest('hex'); }
  source(): ReferenceSource {
    return {
      fingerprint: async () => {
        this.calls.fingerprints++;
        if (this.failNext) { const m = this.failNext; this.failNext = null; throw new Error(m); }
        return this.hash();
      },
      snapshot: async fn => {
        this.calls.snapshots++;
        // The snapshot is taken when the transaction starts, before any delay.
        const frozen = this.meta();
        const embeddings = new Map([...this.refs].map(([id, r]) => [id, r.embedding]));
        if (this.gate) await this.gate;
        if (this.failNext) { const m = this.failNext; this.failNext = null; throw new Error(m); }
        return fn({
          fingerprint: async () => createHash('md5').update(JSON.stringify(frozen)).digest('hex'),
          list: async () => { this.calls.lists++; return frozen.map(m => ({ ...m })); },
          embeddings: async ids => {
            this.calls.embeddingIds += ids.length;
            return new Map(ids.filter(id => frozen.find(m => m.card_id === id)?.valid).map(id => [id, embeddings.get(id)!]));
          },
        });
      },
    };
  }
}

function world(n = 12) {
  const index: DevScanFrozenIndex = {
    model: MODEL_VERSION, indexed: n, manifestCount: n, missing: 0,
    rows: Array.from({ length: n }, (_, k) => ({ k, cardIds: [k + 1] })),
  };
  const matrix = Float32Array.from(Array.from({ length: n }, (_, i) => unit(i)).flat());
  const catalog: DevScanCatalogCard[] = Array.from({ length: n + 3 }, (_, i) => ({
    id: i + 1, name: `Hero ${i % 5}`, active: true, cardNumber: String(i + 1), frontImageUrl: `u${i + 1}-orig`,
    variation: null, isInsert: false, setName: `Set ${i % 3}`, mainSetName: 'Main', setYear: 2026, isInsertSubset: false,
  }));
  return { index, matrix, catalog };
}
const service = (w: ReturnType<typeof world>, embed?: (b: Buffer) => Promise<number[]>) =>
  new DevScanVisualService(w.index, w.matrix, w.catalog, embed, 4, enabled);
const queries = [[unit(0)], [unit(3), unit(4)], [unit(13)], [unit(14)], [unit(100)], [unit(7)]];
const rankAll = (s: DevScanVisualService) => queries.map(q => s.rankVectors(q));

test('cached references produce byte-identical rankings to the old full per-scan read across every change type', async () => {
  const w = world();
  const table = new FakeTable();
  for (const c of w.catalog) table.cards.set(c.id, c.frontImageUrl);
  const legacy = service(w), cached = service(w);
  const cache = new DevScanReferenceCache(table.source(), (id, url, v) => cached.setReferenceOverride(id, url, v));
  const step = async (label: string, mutate: () => void) => {
    mutate();
    for (const row of table.oldRead()) legacy.setReferenceOverride(row.card_id, row.image_url, row.embedding);
    await cache.ensureFresh();
    assert.deepEqual(rankAll(cached), rankAll(legacy), label);
  };
  await step('empty table', () => {});
  await step('first images and replacements', () => {
    table.cards.set(13, 'u13-new'); table.upsert(13, 'u13-new', unit(50));
    table.cards.set(2, 'u2-new'); table.upsert(2, 'u2-new', unit(51));
    table.cards.set(4, 'u4-new'); table.upsert(4, 'u4-new', unit(3));
  });
  await step('embedding re-saved for same URL', () => table.upsert(2, 'u2-new', unit(52)));
  await step('card image changed without a new reference (stale → masked)', () => table.cards.set(13, 'u13-other'));
  await step('card image reverted (reference valid again)', () => table.cards.set(13, 'u13-new'));
  await step('model version mismatch masks', () => table.upsert(4, 'u4-new', unit(3), 'old-model'));
  await step('card image cleared', () => table.cards.set(2, null));
  // Only divergence: when a card is DELETED after startup, the old read kept
  // serving its last reference forever; the cache masks it instead.
  table.refs.delete(13); table.cards.delete(13);
  await cache.ensureFresh();
  assert.ok(!cached.rankVectors([unit(50)]).rankedCardIds!.includes(13), 'deleted card is masked');
  legacy.setReferenceOverride(13, '', null);
  assert.deepEqual(rankAll(cached), rankAll(legacy), 'otherwise identical after deletion');
  await step('bulk admin edit', () => { for (let id = 5; id <= 11; id++) { table.cards.set(id, `u${id}-bulk`); table.upsert(id, `u${id}-bulk`, unit(id + 200)); } });
});

test('unchanged table costs one fingerprint query and fetches no embeddings', async () => {
  const w = world(); const table = new FakeTable();
  for (const c of w.catalog) table.cards.set(c.id, c.frontImageUrl);
  table.upsert(1, 'u1-orig', unit(9));
  const s = service(w);
  const cache = new DevScanReferenceCache(table.source(), (id, url, v) => s.setReferenceOverride(id, url, v));
  await cache.ensureFresh();
  const before = { ...table.calls };
  for (let i = 0; i < 5; i++) await cache.ensureFresh();
  assert.equal(table.calls.fingerprints - before.fingerprints, 5);
  assert.equal(table.calls.snapshots, before.snapshots, 'no transaction opened when unchanged');
  assert.equal(table.calls.lists, before.lists);
  assert.equal(table.calls.embeddingIds, before.embeddingIds);
  assert.equal(cache.stats.unchanged, 5);
  table.upsert(1, 'u1-orig', unit(10));
  await cache.ensureFresh();
  assert.equal(table.calls.embeddingIds - before.embeddingIds, 1, 'only the changed row is fetched');
});

test('a failed refresh rejects the scan, keeps the last applied state, never blocks the queue, and retries next time', async () => {
  const w = world(); const table = new FakeTable();
  for (const c of w.catalog) table.cards.set(c.id, c.frontImageUrl);
  let embeds = 0;
  const s = service(w, async () => { embeds++; return unit(0); });
  const cache = new DevScanReferenceCache(table.source(), (id, url, v) => s.setReferenceOverride(id, url, v));
  s.attachReferenceSync(cache);
  const img = Buffer.from([1, 2, 3]);
  table.failNext = 'connection terminated';
  await assert.rejects(s.scan(img), /connection terminated/);
  assert.equal(embeds, 0, 'no ranking happened against unverified references');
  assert.equal(cache.stats.failures, 1);
  // The next scan re-checks, applies the change and completes; the queue was never blocked.
  table.cards.set(1, 'u1-new'); table.upsert(1, 'u1-new', unit(0));
  const ok = await s.scan(await png());
  assert.equal(embeds, 3);
  assert.equal(ok.rankedCardIds![0], 1);
  // A burst of five scans all complete after a transient failure on an earlier check.
  table.failNext = 'boom';
  await assert.rejects(cache.ensureFresh(), /boom/);
  const burst = await Promise.allSettled([1, 2, 3, 4, 5].map(async () => s.scan(await png())));
  assert.ok(burst.every(r => r.status === 'fulfilled'));
});

test('invalid embeddings abort the whole refresh atomically', async () => {
  const w = world(); const table = new FakeTable();
  for (const c of w.catalog) table.cards.set(c.id, c.frontImageUrl);
  const s = service(w);
  const cache = new DevScanReferenceCache(table.source(), (id, url, v) => s.setReferenceOverride(id, url, v));
  await cache.ensureFresh();
  table.cards.set(1, 'u1-new'); table.upsert(1, 'u1-new', unit(70));
  table.cards.set(2, 'u2-new'); table.upsert(2, 'u2-new', [1, 2, 3]);
  const before = rankAll(s);
  await assert.rejects(cache.ensureFresh(), /Invalid replacement visual vector for card 2/);
  assert.deepEqual(rankAll(s), before, 'no partial apply');
  table.upsert(2, 'u2-new', unit(71));
  await cache.ensureFresh();
  assert.equal(s.rankVectors([unit(70)]).rankedCardIds![0], 1);
});

test('concurrent scans share checks; a caller arriving mid-check gets a snapshot taken after it arrived', async () => {
  const w = world(); const table = new FakeTable();
  for (const c of w.catalog) table.cards.set(c.id, c.frontImageUrl);
  const s = service(w);
  const cache = new DevScanReferenceCache(table.source(), (id, url, v) => s.setReferenceOverride(id, url, v));
  let release!: () => void;
  table.gate = new Promise(r => { release = r; });
  const first = cache.ensureFresh();
  await new Promise(r => setImmediate(r));
  // Change lands while the first check is in flight; ten later callers must see it.
  table.cards.set(3, 'u3-new'); table.upsert(3, 'u3-new', unit(80));
  const later = Array.from({ length: 10 }, () => cache.ensureFresh());
  table.gate = null; release();
  await first; await Promise.all(later);
  assert.equal(table.calls.snapshots, 2, 'eleven callers → two snapshots');
  assert.equal(s.rankVectors([unit(80)]).rankedCardIds![0], 3);
});

test('reference count above the memory ceiling fails explicitly', async () => {
  const w = world();
  const huge: ReferenceSource = { fingerprint: async () => 'x', snapshot: async fn => fn({
    fingerprint: async () => 'x',
    list: async () => Array.from({ length: MAX_REFERENCE_ROWS + 1 }, (_, i) => ({ card_id: i + 1, image_url: '', stamp: '1', valid: false })),
    embeddings: async () => new Map(),
  }) };
  const s = service(w);
  const cache = new DevScanReferenceCache(huge, (id, url, v) => s.setReferenceOverride(id, url, v));
  await assert.rejects(cache.ensureFresh(), /ceiling/);
});

test('scan timings separate the reference check from queue wait', async () => {
  const w = world(); const table = new FakeTable();
  for (const c of w.catalog) table.cards.set(c.id, c.frontImageUrl);
  const s = service(w, async () => unit(1));
  s.attachReferenceSync(new DevScanReferenceCache(table.source(), (id, url, v) => s.setReferenceOverride(id, url, v)));
  const r = await s.scan(await png());
  for (const k of ['referenceMs', 'queueMs', 'cropMs', 'embeddingMs', 'searchMs', 'totalMs'] as const) {
    assert.ok(Number.isFinite(r.timings[k]) && r.timings[k] >= 0, k);
  }
  assert.equal(r.rankedCardIds![0], 2);
});
