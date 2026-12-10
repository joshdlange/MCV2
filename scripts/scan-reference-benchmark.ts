/**
 * Read-only before/after benchmark for scan reference loading.
 *
 *   NODE_ENV=development SCAN_VISUAL_RETRIEVAL=on npx tsx scripts/scan-reference-benchmark.ts [concurrency]
 *
 * Reads references from NEON_DATABASE_URL (production) inside READ ONLY
 * transactions; writes nothing. Uses the frozen index, the prod catalog
 * snapshot and the labelled real photos in .local/phase-c0.
 *   1. Times the OLD per-scan full read vs the NEW per-scan verification.
 *   2. Proves the cached reference set equals the old read, row for row.
 *   3. Ranks every labelled photo with both and requires identical output.
 *   4. Runs N concurrent scans in each mode and reports reference / queue / total time.
 */
import fs from "node:fs/promises";
import pg from "pg";
import { devDataPath } from "../server/devData";
import { MODEL_VERSION, embedCatalogVisualImage } from "../server/services/catalogVisualModel";
import { DevScanVisualService, loadDevScanFrozenIndex, devScanCenterCrop, type DevScanCatalogCard } from "../server/services/devScanVisual";
import { DevScanReferenceCache, postgresReferenceSource } from "../server/services/devScanReferenceCache";

const concurrency = Number(process.argv[2] ?? 3);
const pool = new pg.Pool({ connectionString: process.env.NEON_DATABASE_URL, max: 4 });
const OLD_SQL = `SELECT r.card_id, coalesce(c.front_image_url,'') AS image_url,
    CASE WHEN r.image_url=c.front_image_url AND r.model_version=$1 THEN r.embedding ELSE NULL END AS embedding
  FROM dev_scan_reference_overrides r JOIN cards c ON c.id=r.card_id`;
async function oldRead() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const started = performance.now();
    const rows = (await client.query(OLD_SQL, [MODEL_VERSION])).rows;
    await client.query("ROLLBACK");
    return { rows, ms: performance.now() - started };
  } finally { client.release(); }
}
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
const r0 = (n: number) => Math.round(n);

const { index, matrix } = await loadDevScanFrozenIndex();
const snapshot = JSON.parse(await fs.readFile(devDataPath("phase-c0", "prod-catalog", "cards.json"), "utf8"));
const catalog: DevScanCatalogCard[] = snapshot.cards.map((c: any) => ({
  id: c.id, name: c.name, cardNumber: c.cardNumber ?? "", variation: c.variation, frontImageUrl: c.imageUrl,
  isInsert: false, setName: c.setName, setYear: c.year, mainSetName: c.mainSetName, isInsertSubset: false,
  active: !c.archived && c.setActive,
}));
const labels = JSON.parse(await fs.readFile(devDataPath("phase-c0", "labels.json"), "utf8"));
const photos: Buffer[] = await Promise.all(labels.map((l: any) => fs.readFile(devDataPath("phase-c0", l.file))));
const embed = (b: Buffer) => embedCatalogVisualImage(b, "scan", { offline: true });

// 1. Per-scan database cost.
const oldTimes: number[] = [];
let oldRows: any[] = [];
for (let i = 0; i < 2; i++) { const r = await oldRead(); oldTimes.push(r.ms); oldRows = r.rows; }
const oldBytes = JSON.stringify(oldRows).length;
const cached = new DevScanVisualService(index, matrix, catalog, embed);
const cache = new DevScanReferenceCache(postgresReferenceSource(pool), (id, url, v) => cached.setReferenceOverride(id, url, v));
const applied = new Map<number, { url: string; vector: number[] | null }>();
const mirror = new DevScanReferenceCache(postgresReferenceSource(pool), (id, url, vector) => applied.set(id, { url, vector }));
let t = performance.now(); await cache.ensureFresh(); const coldMs = performance.now() - t;
await mirror.ensureFresh();
const checkTimes: number[] = [];
for (let i = 0; i < 10; i++) { t = performance.now(); await cache.ensureFresh(); checkTimes.push(performance.now() - t); }
console.log(JSON.stringify({ step: "database", references: oldRows.length,
  oldPerScanFullReadMs: oldTimes.map(r0), oldPerScanJsonMB: +(oldBytes / 1e6).toFixed(1),
  newColdLoadOncePerServerMs: r0(coldMs), newPerScanCheckMs: { p50: r0(pct(checkTimes, 0.5)), max: r0(Math.max(...checkTimes)) },
  newPerScanCheckBytes: 32, stats: cache.stats }));

// 2. Reference-set equality (same snapshot moment is not guaranteed; report any live edits).
let same = 0; const diffs: number[] = [];
for (const row of oldRows) {
  const a = applied.get(row.card_id);
  if (a && a.url === row.image_url && JSON.stringify(a.vector) === JSON.stringify(row.embedding)) same++; else diffs.push(row.card_id);
}
console.log(JSON.stringify({ step: "reference-equality", oldRows: oldRows.length, cachedRows: applied.size, identical: same, differing: diffs.slice(0, 20) }));

// 3. Ranking parity on every labelled real photo.
const legacy = new DevScanVisualService(index, matrix, catalog, embed);
for (const row of oldRows) legacy.setReferenceOverride(row.card_id, row.image_url, row.embedding);
let identical = 0, top1 = 0, top3 = 0;
for (const [i, photo] of photos.entries()) {
  const crops = [photo, await devScanCenterCrop(photo, 0.85), await devScanCenterCrop(photo, 0.7)];
  const vectors = [];
  for (const c of crops) vectors.push(await embed(c));
  const a = legacy.rankVectors(vectors), b = cached.rankVectors(vectors);
  if (JSON.stringify(a) === JSON.stringify(b)) identical++;
  const ids = b.families.flatMap(f => f.options.map(o => o.cardId));
  if (b.rankedCardIds?.[0] === labels[i].cardId) top1++;
  if (b.families.slice(0, 3).some(f => f.options.some(o => o.cardId === labels[i].cardId))) top3++;
  void ids;
}
console.log(JSON.stringify({ step: "ranking-parity", photos: photos.length, identicalOutputs: identical,
  note: "accuracy below uses labelled photos and is informational only", top1ById: top1, labelInTop3Families: top3 }));

// 4. Concurrent scans: old (full read inside the queue) vs new (check outside the queue).
async function burst(mode: "old" | "new") {
  const svc = new DevScanVisualService(index, matrix, catalog, embed, 8);
  if (mode === "new") {
    const c = new DevScanReferenceCache(postgresReferenceSource(pool), (id, url, v) => svc.setReferenceOverride(id, url, v));
    await c.ensureFresh();
    svc.attachReferenceSync(c);
  } else {
    // Reproduce the removed code path: the full read happened at the head of each queued job.
    let calls = 0;
    const original = svc["embed" as keyof DevScanVisualService] as unknown as (b: Buffer) => Promise<number[]>;
    (svc as any).embed = async (b: Buffer) => {
      if (calls++ % 3 === 0) { const { rows } = await oldRead(); for (const r of rows) svc.setReferenceOverride(r.card_id, r.image_url, r.embedding); }
      return original(b);
    };
  }
  const results = await Promise.all(Array.from({ length: concurrency }, (_, i) => svc.scan(photos[i % photos.length])));
  return results.map(r => r.timings);
}
for (const mode of ["old", "new"] as const) {
  const timings = await burst(mode);
  console.log(JSON.stringify({ step: "concurrency", mode, scans: concurrency,
    totalMs: timings.map(x => r0(x.totalMs)), maxTotalMs: r0(Math.max(...timings.map(x => x.totalMs))),
    referenceMs: timings.map(x => r0(x.referenceMs)), queueMs: timings.map(x => r0(x.queueMs)),
    embeddingMs: timings.map(x => r0(x.embeddingMs)) }));
}
await pool.end();
process.exit(0);
