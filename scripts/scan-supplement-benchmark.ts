/**
 * Read-only Stage 1 vs Stage 2 (supplement) comparison for Scan to Add.
 *
 *   NODE_ENV=development SCAN_VISUAL_RETRIEVAL=on npx tsx scripts/scan-supplement-benchmark.ts <supplement dir> [sample]
 *
 * Uses the CURRENT production catalog and per-card references (READ ONLY transactions; writes nothing to any
 * database), the packaged frozen index, and the given supplement. Reports:
 *   1. the fixed 34 labelled phone-photo benchmark: exact card (top-ranked card) and label within the top three
 *      candidate groups, per photo, Stage 1 vs Stage 2;
 *   2. newly recognisable and updated-image cards: their imported source image, tilted/darkened/recompressed,
 *      as the query (shows coverage, NOT independent accuracy — it is the same picture as the reference);
 *   3. reproducibility: importer vector (uploaded bytes) vs vector of the delivered Cloudinary copy — cosine and
 *      the effect on ranks;
 *   4. memory and load time of the supplement, and concurrent scans with Stage 1 + Stage 2 enabled.
 */
import fs from "node:fs/promises";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import sharp from "sharp";
import { embedCatalogVisualImage, VECTOR_DIMENSIONS } from "../server/services/catalogVisualModel";
import { downloadCatalogReference } from "../server/services/catalogVisualFetch";
import {
  DevScanVisualService, loadDevScanFrozenIndex, loadDevScanSupplement, devScanCenterCrop, type DevScanCatalogCard, type DevScanSupplement,
} from "../server/services/devScanVisual";
import { DevScanReferenceCache, postgresReferenceSource } from "../server/services/devScanReferenceCache";
import { readDevScanBadImages } from "../server/services/devScanBadImages";

process.env.CATALOG_VISUAL_OFFLINE = "true";
const dir = process.argv[2];
const SAMPLE = Number(process.argv[3] ?? 40);
if (!dir) throw new Error("usage: scan-supplement-benchmark.ts <supplement dir> [sample]");
const pool = new pg.Pool({ connectionString: process.env.NEON_DATABASE_URL, max: 4, options: "-c default_transaction_read_only=on" });
const embed = (b: Buffer) => embedCatalogVisualImage(b, "scan", { offline: true });
const log = (x: unknown) => console.log(JSON.stringify(x));
const mem = () => { (global as any).gc?.(); const m = process.memoryUsage(); return { rssMB: Math.round(m.rss / 1e6), heapMB: Math.round(m.heapUsed / 1e6), externalMB: Math.round((m.external + m.arrayBuffers) / 1e6) }; };

const { index, matrix } = await loadDevScanFrozenIndex();
const catalog: DevScanCatalogCard[] = (await pool.query(`SELECT c.id, c.name, c.card_number AS "cardNumber", c.set_id AS "setId",
    s.main_set_id AS "mainSetId", c.front_image_url AS "frontImageUrl", c.variation, c.is_insert AS "isInsert", s.name AS "setName",
    s.year AS "setYear", m.name AS "mainSetName", s.is_insert_subset AS "isInsertSubset",
    (c.archived_at IS NULL AND s.archived_at IS NULL AND s.is_active AND (m.id IS NULL OR (m.archived_at IS NULL AND m.is_active))) AS active
  FROM cards c JOIN card_sets s ON s.id=c.set_id LEFT JOIN main_sets m ON m.id=s.main_set_id`)).rows;
const before = mem();
let t = performance.now();
const supplement = (await loadDevScanSupplement(path.resolve(dir)))!;
const loadMs = performance.now() - t;

async function service(supp: DevScanSupplement | null) {
  const svc = new DevScanVisualService(index, matrix, catalog, embed, 8);
  svc.setBadImages(readDevScanBadImages());
  t = performance.now();
  const info = svc.setSupplement(supp);
  const setMs = performance.now() - t;
  const cache = new DevScanReferenceCache(postgresReferenceSource(pool), (id, url, v) => svc.setReferenceOverride(id, url, v));
  await cache.ensureFresh();
  svc.attachReferenceSync(cache);
  return { svc, info, setMs };
}
const stage1 = await service(null);
const stage2 = await service(supplement);
const after = mem();
log({ step: "load", supplementImages: supplement.entries.length, supplementCards: stage2.info.cards, currentNow: stage2.svc.supplementCoverage(),
  ignoredNoLongerInCatalog: stage2.info.ignoredMissing, fileLoadMs: Math.round(loadMs), applyMs: Math.round(stage2.setMs),
  supplementMatrixMB: +(supplement.matrix.byteLength / 1e6).toFixed(1), memoryBefore: before, memoryAfterBothServices: after });

const queryVectors = async (photo: Buffer) => {
  const crops = [photo, await devScanCenterCrop(photo, 0.85), await devScanCenterCrop(photo, 0.7)];
  const v: number[][] = [];
  for (const c of crops) v.push(await embed(c));
  return v;
};
const grade = (svc: DevScanVisualService, vectors: number[][], cardId: number) => {
  const r = svc.rankVectors(vectors);
  const rank = r.rankedCardIds!.indexOf(cardId);
  return { exact: r.rankedCardIds![0] === cardId, top3: r.families.slice(0, 3).some(f => f.options.some(o => o.cardId === cardId)),
    rank: rank < 0 ? null : rank + 1, offered: r.families.flatMap(f => f.options).some(o => o.cardId === cardId) };
};

// 1. Fixed benchmark: the 34 labelled phone photos (never altered).
const labels = JSON.parse(await fs.readFile(".local/phase-c0/labels.json", "utf8"));
const bench: any[] = [];
for (const l of labels) {
  const v = await queryVectors(await fs.readFile(path.join(".local/phase-c0", l.file)));
  bench.push({ cardId: l.cardId, kind: l.kind, s1: grade(stage1.svc, v, l.cardId), s2: grade(stage2.svc, v, l.cardId), v });
}
const sum = (k: "s1" | "s2") => ({ exactCard: bench.filter(b => b[k].exact).length, top3: bench.filter(b => b[k].top3).length, photos: bench.length });
const suppIds = new Set(supplement.entries.flatMap(e => e.cardIds));
log({ step: "benchmark-34", stage1: sum("s1"), stage2: sum("s2"),
  changed: bench.filter(b => JSON.stringify(b.s1) !== JSON.stringify(b.s2)).map(b => ({ cardId: b.cardId, inSupplement: suppIds.has(b.cardId), stage1: b.s1, stage2: b.s2 })) });

// 2. Newly recognisable / updated cards, queried with their own imported source photo (perturbed).
const files = new Map<number, string>();
for (const b of ["pilot", "batch2", "batch3", "batch4", "batch5", "batch6"]) {
  const walk = (d: string) => { if (!existsSync(d)) return; for (const f of readdirSync(d)) { const p = path.join(d, f);
    if (statSync(p).isDirectory()) walk(p); else { const m = f.match(/__(\d+)\.\w+$/); if (m) files.set(Number(m[1]), p); } } };
  walk(path.join("generated-artifacts/catalog-images", b, "images"));
}
const frozenIds = new Set(index.rows.flatMap(r => r.cardIds));
const entryOf = new Map<number, number>();
supplement.entries.forEach((e, i) => e.cardIds.forEach(id => entryOf.set(id, i)));
const pick = (pred: (id: number) => boolean) => [...entryOf.keys()].filter(id => files.has(id) && pred(id) && catalog.find(c => c.id === id)?.active)
  .sort((a, b) => (a * 2654435761 % 1000) - (b * 2654435761 % 1000)).slice(0, SAMPLE / 2);
const groups = { newCards: pick(id => !frozenIds.has(id)), updatedImages: pick(id => frozenIds.has(id)) };
const perturb = async (p: string) => sharp(await fs.readFile(p)).rotate(4, { background: "#888" }).modulate({ brightness: 0.85 }).jpeg({ quality: 70 }).toBuffer();
const coverage: any = {};
const queries = new Map<number, number[][]>();
for (const [name, ids] of Object.entries(groups)) {
  const rows = [];
  for (const id of ids) { const v = await queryVectors(await perturb(files.get(id)!)); queries.set(id, v); rows.push({ id, s1: grade(stage1.svc, v, id), s2: grade(stage2.svc, v, id) }); }
  coverage[name] = { cards: rows.length,
    stage1: { exact: rows.filter(r => r.s1.exact).length, top3: rows.filter(r => r.s1.top3).length, inTop100: rows.filter(r => r.s1.rank).length },
    stage2: { exact: rows.filter(r => r.s2.exact).length, top3: rows.filter(r => r.s2.top3).length, inTop100: rows.filter(r => r.s2.rank).length },
    stage2Misses: rows.filter(r => !r.s2.exact).map(r => ({ id: r.id, rank: r.s2.rank, top3: r.s2.top3 })) };
}
log({ step: "coverage-own-image-queries", note: "same picture as the reference: proves the card is now findable, not real-world accuracy", ...coverage });

// 3. Reproducibility: importer vector (upload bytes) vs the delivered copy collectors' browsers receive.
const swapIds = [...new Set([...groups.newCards.slice(0, 10), ...groups.updatedImages.slice(0, 10), ...bench.filter(b => entryOf.has(b.cardId)).map(b => b.cardId)])];
const swapped = { ...supplement, matrix: supplement.matrix.slice() };
const cos: { id: number; cosine: number; bytes: number }[] = [];
let swapBytes = 0;
for (const id of swapIds) {
  const e = entryOf.get(id)!, url = supplement.entries[e].url;
  if (supplement.entries[e].source !== "importer") continue;
  const bytes = await downloadCatalogReference(url, /\/f_auto[,/]/.test(url) ? { accept: "image/jpeg" } : {});
  swapBytes += bytes.length;
  const v = await embedCatalogVisualImage(bytes, "background", { offline: true });
  let d = 0; for (let i = 0; i < VECTOR_DIMENSIONS; i++) d += v[i] * supplement.matrix[e * VECTOR_DIMENSIONS + i];
  cos.push({ id, cosine: +d.toFixed(4), bytes: bytes.length });
  swapped.matrix.set(v, e * VECTOR_DIMENSIONS);
}
const stage2b = await service(swapped);
const shifts: any[] = [];
for (const id of swapIds) {
  const v = queries.get(id) ?? bench.find(b => b.cardId === id)?.v;
  if (!v) continue;
  const a = grade(stage2.svc, v, id), b = grade(stage2b.svc, v, id);
  shifts.push({ id, query: queries.has(id) ? "own-image" : "phone-photo", importerRank: a.rank, deliveredRank: b.rank, exactSame: a.exact === b.exact, top3Same: a.top3 === b.top3 });
}
const cs = cos.map(c => c.cosine).sort((a, b) => a - b);
log({ step: "reproducibility", metric: "cosine similarity = dot product of unit-length 384-d DINO vectors (1 = identical direction)",
  compared: cos.length, cosine: { min: cs[0], median: cs[Math.floor(cs.length / 2)], max: cs[cs.length - 1] }, downloadMB: +(swapBytes / 1e6).toFixed(1),
  rankChanges: shifts.filter(s => s.importerRank !== s.deliveredRank).length, exactChanges: shifts.filter(s => !s.exactSame).length,
  top3Changes: shifts.filter(s => !s.top3Same).length, shifts });

// 4. Concurrent scans with Stage 1 (reference cache) and Stage 2 (supplement) enabled.
const photos = await Promise.all(labels.slice(0, 6).map((l: any) => fs.readFile(path.join(".local/phase-c0", l.file))));
for (const n of [1, 4]) {
  const r = await Promise.all(photos.slice(0, n).map(p => stage2.svc.scan(p)));
  log({ step: "concurrency", scans: n, totalMs: r.map(x => Math.round(x.timings.totalMs)), referenceMs: r.map(x => Math.round(x.timings.referenceMs)),
    queueMs: r.map(x => Math.round(x.timings.queueMs)), searchMs: r.map(x => Math.round(x.timings.searchMs)) });
}
const s1 = await Promise.all(photos.slice(0, 4).map(p => stage1.svc.scan(p)));
log({ step: "concurrency-stage1-only", scans: 4, totalMs: s1.map(x => Math.round(x.timings.totalMs)), searchMs: s1.map(x => Math.round(x.timings.searchMs)) });
await pool.end();
process.exit(0);
