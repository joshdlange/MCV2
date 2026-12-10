// Controlled refresh of Scan to Add's main (packaged) recognition index after catalog image imports.
//
//   npx tsx scripts/catalog-images/scan-index.ts <command> [options]
//
// Commands
//   build    [--prod] [--out DIR] [--concurrency N]
//              Snapshot the catalog (read-only) and write a refreshed index to DIR. Vectors are reused by image URL
//              from earlier indexes, the importer's local vector files and existing per-card references; only images
//              with no known vector are downloaded and embedded. Writes files only — no database or app changes.
//   evaluate --index DIR [--against DIR] [--extra CSV]
//              Labeled phone photos (and optional extra "file,card_id" rows): where the right card ranks in each
//              index, plus search time. Default --against is the currently packaged index.
//   check    [--prod] --index DIR
//              Pre-publish guard: every indexed card still exists; reports per-card references the new index makes
//              redundant (they could later be removed, with approval, to speed up scans).
//   install  --index DIR    back up runtime/scanner/index, then copy DIR in (goes live only when published)
//   restore  --backup DIR   put a backed-up index back
//   supplement [--prod] [--out DIR] [--concurrency N] [--max-gb 1.56] [--max-minutes 75]
//              Stage 2: build a small supplemental index for cards whose current image has no current vector, without
//              touching the packaged index. Downloads are checkpointed (rerun resumes) and pause when the projection
//              exceeds the limits.
//   supplement-install --supplement DIR   copy a built supplement into runtime/scanner/index/supplement
//   supplement-remove                     rollback: move the installed supplement aside (frozen index alone)
//
// The live server is never touched: the packaged index only changes when the app is published.
import fs from "node:fs/promises";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import pg from "pg";
import { MODEL_VERSION, VECTOR_DIMENSIONS, embedCatalogVisualImage } from "../../server/services/catalogVisualModel";
import { downloadCatalogReference } from "../../server/services/catalogVisualFetch";
import { CATALOG, ELIGIBLE } from "../../server/services/catalogVisual";
import { loadDevScanFrozenIndex, loadDevScanSupplement, scoreDevScanRows, devScanCenterCrop } from "../../server/services/devScanVisual";
import { pool as runPool, withRetry, errorText } from "./lib";

process.env.CATALOG_VISUAL_OFFLINE = "true";
const argv = process.argv.slice(2);
const command = argv[0];
const opt = (name: string) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined; };
const flag = (name: string) => argv.includes(`--${name}`);
const PROD = flag("prod");
const DIM = VECTOR_DIMENSIONS, BYTES = DIM * 4;
const RUNTIME = path.resolve("runtime/scanner/index");
const ROOT = path.resolve("generated-artifacts/catalog-images/scan-index");
const LEGACY_MANIFEST = path.resolve(".local/phase-c0/prod-catalog/manifest.json");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
type Entry = { url: string; cardIds: number[] };

async function readOnlyClient() {
  const url = PROD ? process.env.NEON_DATABASE_URL : process.env.DATABASE_URL;
  if (!url) throw new Error("database URL missing");
  const client = new pg.Client({ connectionString: url, options: "-c default_transaction_read_only=on" });
  await client.connect();
  return client;
}

/** Every stored manifest by hash, so any index directory can be mapped back to the URL of each row. */
function manifestsByHash(): Map<string, Entry[]> {
  const out = new Map<string, Entry[]>();
  const files = [LEGACY_MANIFEST];
  if (existsSync(ROOT)) for (const d of readdirSync(ROOT)) files.push(path.join(ROOT, d, "manifest.json"));
  for (const f of files) {
    if (!existsSync(f)) continue;
    const m = JSON.parse(readFileSync(f, "utf8"));
    out.set(m.hash ?? sha(JSON.stringify(m.entries)), m.entries);
  }
  return out;
}

/** URL → vector from every known index (packaged index, earlier builds, backups). Skips URLs a build marked stale. */
async function indexedVectors(wanted: Set<string>, into: Map<string, { v: Float32Array; source: string }>) {
  const manifests = manifestsByHash();
  const dirs = [RUNTIME, ...(existsSync(ROOT) ? readdirSync(ROOT).map((d) => path.join(ROOT, d)) : [])];
  for (const dir of dirs) {
    if (!existsSync(path.join(dir, "index.json")) || !existsSync(path.join(dir, "current.f32"))) continue;
    const index = JSON.parse(readFileSync(path.join(dir, "index.json"), "utf8"));
    if (index.model !== MODEL_VERSION) continue;
    const entries = manifests.get(index.manifestHash);
    if (!entries) { console.log(`  (no URL manifest for ${path.relative(".", dir)}; its vectors are not reused)`); continue; }
    const stale = new Set<string>(existsSync(path.join(dir, "stale-urls.json")) ? JSON.parse(readFileSync(path.join(dir, "stale-urls.json"), "utf8")) : []);
    const matrix = await fs.readFile(path.join(dir, "current.f32"));
    index.rows.forEach((row: { k: number }, i: number) => {
      const url = entries[row.k]?.url;
      if (!url || stale.has(url) || into.has(url) || !wanted.has(url)) return;
      into.set(url, { v: new Float32Array(matrix.buffer.slice(matrix.byteOffset + i * BYTES, matrix.byteOffset + (i + 1) * BYTES)), source: "index" });
    });
  }
}

function importerVectors(wanted: Set<string>, into: Map<string, { v: Float32Array; source: string }>) {
  const dir = path.resolve("generated-artifacts/catalog-images/vectors", PROD ? "production" : "development");
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
    for (const line of readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!line) continue;
      const r = JSON.parse(line);
      if (r.model !== MODEL_VERSION || !wanted.has(r.url)) continue;
      const b = Buffer.from(r.v, "base64");
      into.set(r.url, { v: new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), source: "importer" });
    }
  }
}

let embedChain: Promise<unknown> = Promise.resolve();
function embedQueued(bytes: Buffer, mode: "background" | "scan"): Promise<number[]> {
  const job = embedChain.then(() => embedCatalogVisualImage(bytes, mode, { offline: true }));
  embedChain = job.catch(() => undefined);
  return job;
}
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < DIM; i++) s += a[i] * b[i]; return s; };

// ---------------------------------------------------------------- build
async function build() {
  const out = path.resolve(opt("out") ?? path.join(ROOT, `build-${new Date().toISOString().replace(/[:.]/g, "-")}`));
  if (existsSync(path.join(out, "index.json"))) throw new Error(`${out} already holds an index`);
  await fs.mkdir(out, { recursive: true });
  const started = Date.now();
  const db = await readOnlyClient();
  const { rows } = await db.query(`SELECT c.front_image_url AS url, array_agg(c.id ORDER BY c.id) AS "cardIds"
    ${CATALOG} WHERE ${ELIGIBLE} GROUP BY c.front_image_url ORDER BY min(c.id)`);
  const entries: Entry[] = rows;
  const wanted = new Set(entries.map((e) => e.url));
  console.log(`Catalog (${PROD ? "production" : "development"}, read-only): ${entries.length} images for ${entries.reduce((s, e) => s + e.cardIds.length, 0)} cards`);

  const vectors = new Map<string, { v: Float32Array; source: string }>();
  importerVectors(wanted, vectors);
  await indexedVectors(wanted, vectors);
  // Per-card references whose image is still the card's current image.
  const refs = await db.query(`SELECT r.image_url, r.embedding FROM dev_scan_reference_overrides r JOIN cards c ON c.id=r.card_id
    WHERE r.image_url=c.front_image_url AND r.model_version=$1`, [MODEL_VERSION]).catch(() => ({ rows: [] as any[] }));
  for (const r of refs.rows) if (wanted.has(r.image_url) && !vectors.has(r.image_url) && Array.isArray(r.embedding))
    vectors.set(r.image_url, { v: Float32Array.from(r.embedding), source: "reference" });
  await db.end();

  // Previous vector per card (fallback when a new image cannot be downloaded: same card, older photo).
  const current = await loadDevScanFrozenIndex(RUNTIME);
  const previousRow = new Map<number, number>();
  current.index.rows.forEach((row, i) => row.cardIds.forEach((id) => previousRow.set(id, i)));

  const todo = entries.filter((e) => !vectors.has(e.url));
  console.log(`Reused ${vectors.size} vectors; embedding ${todo.length} new images`);
  const stale: string[] = [], failures: { url: string; error: string }[] = [];
  let n = 0;
  await runPool(todo, Math.min(8, Math.max(1, Number(opt("concurrency") ?? 4))), async (e) => {
    try {
      const bytes = await withRetry(() => downloadCatalogReference(e.url), 4);
      vectors.set(e.url, { v: Float32Array.from(await embedQueued(bytes, "background")), source: "embedded" });
    } catch (error) {
      failures.push({ url: e.url, error: errorText(error).replace(/https?:\/\/\S+/g, "[url]") });
      const row = e.cardIds.map((id) => previousRow.get(id)).find((r) => r !== undefined);
      if (row !== undefined) {
        vectors.set(e.url, { v: current.matrix.slice(row * DIM, (row + 1) * DIM), source: "kept-previous" });
        stale.push(e.url);
      }
    }
    if (++n % 200 === 0) console.log(`  ${n}/${todo.length}`);
  });

  // Assemble in manifest order; rows without any vector are counted as missing (as in the original build).
  const manifestHash = sha(JSON.stringify(entries));
  const indexRows: { k: number; cardIds: number[] }[] = [];
  const matrix = Buffer.alloc(entries.length * BYTES);
  const sources: Record<string, number> = {};
  entries.forEach((e, k) => {
    const hit = vectors.get(e.url);
    if (!hit) return;
    Buffer.from(hit.v.buffer, hit.v.byteOffset, BYTES).copy(matrix, indexRows.length * BYTES);
    indexRows.push({ k, cardIds: e.cardIds });
    sources[hit.source] = (sources[hit.source] ?? 0) + 1;
  });
  const f32 = matrix.subarray(0, indexRows.length * BYTES);
  const indexJson = Buffer.from(JSON.stringify({ model: MODEL_VERSION, manifestHash, manifestCount: entries.length,
    indexed: indexRows.length, missing: entries.length - indexRows.length, rows: indexRows }));
  let badNorm = 0;
  for (let r = 0; r < indexRows.length; r++) {
    const v = new Float32Array(f32.buffer, f32.byteOffset + r * BYTES, DIM);
    if (!v.every(Number.isFinite) || Math.abs(Math.sqrt(dot(v, v)) - 1) > 1e-3) badNorm++;
  }
  // Reuse parity: re-download and re-embed a random sample of reused images; vectors must be identical.
  const reused = indexRows.filter((r) => ["index", "importer", "reference"].includes(vectors.get(entries[r.k].url)!.source));
  const sample = reused.sort(() => Math.random() - 0.5).slice(0, 20);
  let parityChecked = 0, parityMax = 0;
  for (const r of sample) {
    try {
      const fresh = await embedQueued(await downloadCatalogReference(entries[r.k].url), "background");
      const old = vectors.get(entries[r.k].url)!.v;
      parityChecked++;
      for (let i = 0; i < DIM; i++) parityMax = Math.max(parityMax, Math.abs(fresh[i] - old[i]));
    } catch { /* unreachable sample image: skipped */ }
  }
  await fs.writeFile(path.join(out, "current.f32"), f32);
  await fs.writeFile(path.join(out, "index.json"), indexJson);
  await fs.writeFile(path.join(out, "manifest.json"), JSON.stringify({ createdAt: new Date().toISOString(), model: MODEL_VERSION,
    source: PROD ? "production catalog (read-only)" : "development catalog", count: entries.length, hash: manifestHash, entries }));
  await fs.writeFile(path.join(out, "stale-urls.json"), JSON.stringify(stale));
  const verify = { rows: indexRows.length, manifestCount: entries.length, missing: entries.length - indexRows.length, badNorm,
    currentSha256: sha(f32), indexJsonSha256: sha(indexJson), sources, keptPrevious: stale.length, failures: failures.length,
    reuseParity: { checked: parityChecked, maxAbsDiff: parityMax } };
  await fs.writeFile(path.join(out, "verify.json"), JSON.stringify(verify, null, 2));
  await fs.writeFile(path.join(out, "failures.json"), JSON.stringify(failures, null, 2));
  await loadDevScanFrozenIndex(out); // same validation the server runs at startup
  console.log(JSON.stringify({ out: path.relative(".", out), ...verify, minutes: +((Date.now() - started) / 60000).toFixed(1) }, null, 1));
  if (badNorm || (parityChecked && parityMax > 1e-5)) { console.error("Build failed verification — do not install."); process.exitCode = 1; }
}

// ---------------------------------------------------------------- supplement (Stage 2)
// A small extra index for cards whose CURRENT image has no current vector in the packaged (frozen) index:
// new cards, cards whose image changed since the frozen build, and cards whose per-card reference is outdated.
// The frozen index is read, never rewritten. Each distinct image is embedded once; every entry carries the image URL
// (source image identity) and every live card ID currently showing that image. The server applies an entry to a card
// only while the card's current image URL equals the entry URL.
const SUPP_ROOT = path.resolve("generated-artifacts/scan-supplement");
const SUPP_RUNTIME = path.join(RUNTIME, "supplement");
const SUPP_FILES = ["supplement.json", "supplement.f32", "verify.json"];
const CHECKPOINT = path.join(SUPP_ROOT, "vectors.jsonl");
// Investigated Dec 2026: every image under this Cloudinary folder is missing (no assets exist; all URLs 404).
const REDERIVE = "c_limit,w_1600,f_jpg,q_90";
const KNOWN_MISSING = /\/image\/upload\/mcv\/sets\/2023 Upper Deck Marvel What If…\?\//;

async function supplement() {
  const out = path.resolve(opt("out") ?? path.join(SUPP_ROOT, `build-${new Date().toISOString().replace(/[:.]/g, "-")}`));
  if (existsSync(path.join(out, "supplement.json"))) throw new Error(`${out} already holds a supplement`);
  await fs.mkdir(out, { recursive: true });
  const maxGB = Number(opt("max-gb") ?? 1.56), maxMinutes = Number(opt("max-minutes") ?? 75);
  const started = Date.now();

  // Frozen index: card → URL of the image its vector was built from.
  const frozenDir = RUNTIME;
  const frozen = await loadDevScanFrozenIndex(frozenDir);
  const frozenIndexJson = readFileSync(path.join(frozenDir, "index.json"));
  const manifest = manifestsByHash().get(JSON.parse(frozenIndexJson.toString("utf8")).manifestHash);
  if (!manifest) throw new Error("No URL manifest for the packaged index");
  const frozenUrl = new Map<number, string>();
  frozen.index.rows.forEach((r) => r.cardIds.forEach((id) => frozenUrl.set(id, manifest[r.k].url)));

  const db = await readOnlyClient();
  const snapshotAt = new Date().toISOString();
  const live = (await db.query(`SELECT c.id, c.front_image_url AS url ${CATALOG} WHERE ${ELIGIBLE} ORDER BY c.id`)).rows as { id: number; url: string }[];
  const refs = (await db.query(`SELECT r.card_id, r.image_url, (r.image_url=c.front_image_url AND r.model_version=$1) AS valid,
      CASE WHEN r.image_url=c.front_image_url AND r.model_version=$1 THEN r.embedding END AS embedding
    FROM dev_scan_reference_overrides r JOIN cards c ON c.id=r.card_id`, [MODEL_VERSION])).rows;
  await db.end();
  const validRef = new Set<number>(refs.filter((r) => r.valid).map((r) => r.card_id));
  const staleRef = new Set<number>(refs.filter((r) => !r.valid).map((r) => r.card_id));

  // Cards needing work: no valid per-card reference and no frozen vector of their current image.
  const reason = new Map<number, string>();
  for (const c of live) {
    if (validRef.has(c.id) || frozenUrl.get(c.id) === c.url) continue;
    reason.set(c.id, staleRef.has(c.id) ? "outdated-reference" : frozenUrl.has(c.id) ? "image-changed" : "no-vector");
  }
  // One entry per distinct image; it lists every live card showing that image (exact image identity),
  // so shared artwork stays one piece of evidence for all its parallels.
  const cardsByUrl = new Map<string, number[]>();
  for (const c of live) { const a = cardsByUrl.get(c.url) ?? []; a.push(c.id); cardsByUrl.set(c.url, a); }
  const urlOf = new Map(live.map((c) => [c.id, c.url] as const));
  const wanted = new Set<string>([...reason.keys()].map((id) => urlOf.get(id)!));
  console.log(`Catalog (${PROD ? "production" : "development"}, read-only ${snapshotAt}): ${live.length} live cards; `
    + `${reason.size} need new recognition data across ${wanted.size} distinct images`);

  // Vector sources, cheapest first: importer upload bytes, packaged/earlier indexes, valid per-card references,
  // then this tool's own checkpoint (earlier interrupted runs). Only the rest is downloaded.
  const vectors = new Map<string, { v: Float32Array; source: string; bytes?: number; sha256?: string }>();
  importerVectors(wanted, vectors);
  await indexedVectors(wanted, vectors);
  for (const r of refs) if (r.valid && wanted.has(r.image_url) && !vectors.has(r.image_url) && Array.isArray(r.embedding))
    vectors.set(r.image_url, { v: Float32Array.from(r.embedding), source: "reference" });
  const reusedBySource: Record<string, number> = {};
  for (const hit of vectors.values()) reusedBySource[hit.source] = (reusedBySource[hit.source] ?? 0) + 1;
  await fs.mkdir(SUPP_ROOT, { recursive: true });
  const priorFailures = new Map<string, string>();
  if (existsSync(CHECKPOINT)) for (const line of readFileSync(CHECKPOINT, "utf8").split("\n")) {
    if (!line) continue;
    const r = JSON.parse(line);
    if (!wanted.has(r.url) || vectors.has(r.url) || r.model !== MODEL_VERSION) continue;
    if (r.error) { priorFailures.set(r.url, r.error); continue; }
    const b = Buffer.from(r.v, "base64");
    vectors.set(r.url, { v: new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), source: r.source ?? "downloaded", bytes: r.bytes, sha256: r.sha256 });
    reusedBySource.checkpoint = (reusedBySource.checkpoint ?? 0) + 1;
  }

  const skipped: { url: string; reason: string; cardIds: number[] }[] = [];
  const todo: string[] = [];
  for (const url of wanted) {
    if (vectors.has(url)) continue;
    if (KNOWN_MISSING.test(url)) skipped.push({ url, reason: "missing-asset: 2023 What If…? images do not exist in Cloudinary", cardIds: cardsByUrl.get(url)! });
    else if (priorFailures.has(url) && /HTTP 4\d\d/.test(priorFailures.get(url)!)) skipped.push({ url, reason: priorFailures.get(url)!, cardIds: cardsByUrl.get(url)! });
    else todo.push(url);
  }
  console.log(`Reused ${JSON.stringify(reusedBySource)}; pre-skipped ${skipped.length}; downloading ${todo.length}`);

  // Deterministic delivery: automatic-format URLs are requested as JPEG explicitly, so the bytes do not depend on
  // which formats the requesting client advertises. Other URLs are stored assets delivered as-is.
  let downloadedBytes = 0, downloaded = 0, processed = 0, paused: string | null = null;
  const dlStart = Date.now();
  await runPool(todo, Math.min(8, Math.max(1, Number(opt("concurrency") ?? 4))), async (url) => {
    if (paused) return;
    const fetchEmbed = async (from: string) => {
      const bytes = await withRetry(() => downloadCatalogReference(from, /\/f_auto[,/]/.test(from) ? { accept: "image/jpeg" } : {}), 4);
      downloadedBytes += bytes.length; downloaded++;
      return { bytes, v: Float32Array.from(await embedQueued(bytes, "background")) };
    };
    try {
      let source = "downloaded", got;
      try { got = await fetchEmbed(url); }
      catch (error) {
        // A stored original the image decoder rejects (e.g. corrupt JPEG markers): use Cloudinary's re-encoded
        // ≤1600px JPEG of the SAME asset, a fixed (deterministic) transformation.
        if (!/Vips|corrupt/i.test(errorText(error)) || !url.includes("res.cloudinary.com/") || !url.includes("/image/upload/v")) throw error;
        got = await fetchEmbed(url.replace("/image/upload/", `/image/upload/${REDERIVE}/`));
        source = "rederived";
      }
      const rec = { url, model: MODEL_VERSION, source, bytes: got.bytes.length, sha256: sha(got.bytes), v: Buffer.from(got.v.buffer).toString("base64") };
      await fs.appendFile(CHECKPOINT, JSON.stringify(rec) + "\n");
      vectors.set(url, { v: got.v, source, bytes: got.bytes.length, sha256: rec.sha256 });
    } catch (error) {
      const msg = errorText(error).replace(/https?:\/\/\S+/g, "[url]");
      await fs.appendFile(CHECKPOINT, JSON.stringify({ url, model: MODEL_VERSION, error: msg }) + "\n");
      skipped.push({ url, reason: msg, cardIds: cardsByUrl.get(url)! });
    }
    processed++;
    if (processed % 100 === 0 || processed === todo.length) {
      const minutes = (Date.now() - dlStart) / 60000;
      const projGB = (downloadedBytes / Math.max(1, downloaded)) * todo.length / 1e9;
      const projMin = minutes / processed * todo.length;
      console.log(`  ${processed}/${todo.length}  ${(downloadedBytes / 1e6).toFixed(0)} MB  ${minutes.toFixed(1)} min  projected ${projGB.toFixed(2)} GB / ${projMin.toFixed(0)} min`);
      if (processed >= 200 && !paused && (projGB > maxGB || projMin > maxMinutes))
        paused = `projected ${projGB.toFixed(2)} GB / ${projMin.toFixed(0)} min exceeds limit ${maxGB} GB / ${maxMinutes} min`;
    }
  });
  if (paused) {
    console.error(`PAUSED: ${paused}. Progress is checkpointed in ${path.relative(".", CHECKPOINT)}; rerun to resume.`);
    process.exitCode = 2;
    return;
  }

  // Assemble: one row per distinct image with a vector, rows in URL-first-card order.
  const entries: { url: string; cardIds: number[]; source: string; imageSha256?: string }[] = [];
  const parts: Buffer[] = [];
  const ordered = [...wanted].sort((a, b) => cardsByUrl.get(a)![0] - cardsByUrl.get(b)![0]);
  let badNorm = 0;
  for (const url of ordered) {
    const hit = vectors.get(url);
    if (!hit) continue;
    if (!hit.v.every(Number.isFinite) || Math.abs(Math.sqrt(dot(hit.v, hit.v)) - 1) > 1e-3) { badNorm++; continue; }
    entries.push({ url, cardIds: cardsByUrl.get(url)!, source: hit.source, ...(hit.sha256 ? { imageSha256: hit.sha256 } : {}) });
    parts.push(Buffer.from(hit.v.buffer, hit.v.byteOffset, BYTES));
  }
  const f32 = Buffer.concat(parts);
  const json = Buffer.from(JSON.stringify({ model: MODEL_VERSION, dimensions: DIM, createdAt: new Date().toISOString(),
    catalogSnapshotAt: snapshotAt, source: PROD ? "production catalog (read-only)" : "development catalog",
    baseIndex: { indexJsonSha256: sha(frozenIndexJson), rows: frozen.index.rows.length }, entries }));
  const verify = { rows: entries.length, f32Sha256: sha(f32), jsonSha256: sha(json), badNorm };
  await fs.writeFile(path.join(out, "supplement.f32"), f32);
  await fs.writeFile(path.join(out, "supplement.json"), json);
  await fs.writeFile(path.join(out, "verify.json"), JSON.stringify(verify, null, 2));
  await loadDevScanSupplement(out); // same validation the server runs at startup

  const covered = new Set(entries.flatMap((e) => e.cardIds));
  const needCovered = [...reason.keys()].filter((id) => covered.has(id));
  const byReason = (ids: number[]) => ids.reduce((m: Record<string, number>, id) => (m[reason.get(id)!] = (m[reason.get(id)!] ?? 0) + 1, m), {});
  const sources: Record<string, number> = {};
  for (const e of entries) sources[e.source] = (sources[e.source] ?? 0) + 1;
  const report = {
    out: path.relative(".", out), catalogSnapshotAt: snapshotAt, liveCards: live.length,
    cardsNeedingWork: reason.size, needByReason: byReason([...reason.keys()]), distinctImagesNeeded: wanted.size,
    imagesInSupplement: entries.length, vectorSources: sources, cardsInSupplement: covered.size,
    needingWorkCovered: needCovered.length, needingWorkCoveredByReason: byReason(needCovered),
    skippedImages: skipped.length, skippedCards: skipped.reduce((n, s) => n + s.cardIds.length, 0),
    downloads: { images: downloaded, bytes: downloadedBytes, MB: +(downloadedBytes / 1e6).toFixed(1), minutes: +((Date.now() - dlStart) / 60000).toFixed(1) },
    output: { supplementF32Bytes: f32.length, supplementJsonBytes: json.length }, badNorm,
    minutes: +((Date.now() - started) / 60000).toFixed(1),
  };
  await fs.writeFile(path.join(out, "skipped.json"), JSON.stringify(skipped, null, 1));
  await fs.writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 1));
  if (badNorm) { console.error("Supplement failed verification — do not install."); process.exitCode = 1; }
}

async function supplementInstall() {
  const from = path.resolve(opt("supplement") ?? "");
  if (!opt("supplement")) throw new Error("supplement-install needs --supplement DIR");
  await loadDevScanSupplement(from);
  if (existsSync(path.join(SUPP_RUNTIME, "supplement.json"))) await supplementRemove();
  await fs.mkdir(SUPP_RUNTIME, { recursive: true });
  for (const f of SUPP_FILES) await fs.copyFile(path.join(from, f), path.join(SUPP_RUNTIME, f));
  const s = await loadDevScanSupplement(SUPP_RUNTIME);
  console.log(`Installed supplement (${s.entries.length} images) into ${path.relative(".", SUPP_RUNTIME)}. Goes live only when published; restart the app to use it in development.`);
}
/** Rollback: moves the installed supplement aside. The packaged frozen index is untouched. */
async function supplementRemove() {
  if (!existsSync(path.join(SUPP_RUNTIME, "supplement.json"))) { console.log("No supplement installed."); return; }
  const backup = path.join(SUPP_ROOT, `removed-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  await fs.mkdir(backup, { recursive: true });
  for (const f of SUPP_FILES) await fs.rename(path.join(SUPP_RUNTIME, f), path.join(backup, f));
  await fs.rmdir(SUPP_RUNTIME).catch(() => undefined);
  console.log(`Supplement removed (moved to ${path.relative(".", backup)}). Restart the app; scans use the frozen index alone.`);
}

// ---------------------------------------------------------------- evaluate
async function evaluate() {
  const dirs = [path.resolve(opt("against") ?? RUNTIME), path.resolve(opt("index") ?? "")];
  if (!opt("index")) throw new Error("evaluate needs --index");
  const tests: { file: string; cardId: number; label: string; perturb: boolean }[] = [];
  const labelsFile = path.resolve(".local/phase-c0/labels.json");
  if (existsSync(labelsFile)) for (const l of JSON.parse(readFileSync(labelsFile, "utf8")))
    if (l.kind === "single" && l.cardId && existsSync(path.resolve(".local/phase-c0", l.file)))
      tests.push({ file: path.resolve(".local/phase-c0", l.file), cardId: l.cardId, label: "phone photo", perturb: false });
  if (opt("extra")) for (const line of readFileSync(opt("extra")!, "utf8").split("\n").slice(1)) {
    const [file, id] = line.split(",");
    if (file && Number(id)) tests.push({ file: path.resolve(file), cardId: Number(id), label: "imported scan", perturb: true });
  }
  const queries: number[][][] = [];
  for (const t of tests) {
    let buf = readFileSync(t.file);
    // Imported scans are queried as a tilted, cropped, darker copy so the test is not an exact-image lookup.
    if (t.perturb) buf = await (await import("sharp")).default(buf).rotate(4, { background: "#888" }).modulate({ brightness: 0.85 }).jpeg({ quality: 70 }).toBuffer();
    const crops = [buf, await devScanCenterCrop(buf, 0.85), await devScanCenterCrop(buf, 0.7)];
    const q: number[][] = [];
    for (const c of crops) q.push(await embedQueued(c, "scan"));
    queries.push(q);
  }
  const report: any[] = [];
  for (const dir of dirs) {
    const { index, matrix } = await loadDevScanFrozenIndex(dir);
    const rowOf = new Map<number, number>();
    index.rows.forEach((r, i) => r.cardIds.forEach((id) => rowOf.set(id, i)));
    const ranks: (number | null)[] = [];
    let searchMs = 0;
    for (const q of queries) {
      const t0 = performance.now();
      const scores = scoreDevScanRows(q, matrix, index.rows.length);
      searchMs += performance.now() - t0;
      const t = tests[ranks.length], row = rowOf.get(t.cardId);
      if (row === undefined) { ranks.push(null); continue; }
      let better = 0; for (let i = 0; i < scores.length; i++) if (scores[i] > scores[row]) better++;
      ranks.push(better + 1);
    }
    const summary = (label: string) => {
      const rs = ranks.filter((_, i) => tests[i].label === label);
      return { tests: rs.length, notIndexed: rs.filter((r) => r === null).length, top1: rs.filter((r) => r === 1).length,
        top5: rs.filter((r) => r !== null && r <= 5).length, top10: rs.filter((r) => r !== null && r <= 10).length };
    };
    report.push({ index: path.relative(".", dir) || dir, rows: index.rows.length, matrixMB: Math.round(matrix.byteLength / 1e6),
      searchMsPerScan: +(searchMs / Math.max(1, queries.length)).toFixed(0), phonePhotos: summary("phone photo"),
      importedScans: summary("imported scan"), ranks });
  }
  // Per-test changes between the two indexes (rank of the correct card's image; 1 = best match).
  const changed = tests.map((t, i) => ({ file: path.basename(t.file), cardId: t.cardId, before: report[0].ranks[i], after: report[1].ranks[i] }))
    .filter((x) => x.before !== x.after);
  for (const r of report) delete r.ranks;
  console.log(JSON.stringify({ report, changed }, null, 1));
}

// ---------------------------------------------------------------- check
async function check() {
  const dir = path.resolve(opt("index") ?? RUNTIME);
  const { index } = await loadDevScanFrozenIndex(dir);
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const ids = index.rows.flatMap((r) => r.cardIds);
  const db = await readOnlyClient();
  const existing = new Set<number>((await db.query(`SELECT id FROM cards WHERE id = ANY($1::int[])`, [ids])).rows.map((r) => r.id));
  const missing = ids.filter((id) => !existing.has(id));
  const urlByCard = new Map<number, string>();
  index.rows.forEach((r) => r.cardIds.forEach((id) => urlByCard.set(id, manifest.entries[r.k].url)));
  const refs = (await db.query(`SELECT r.card_id, r.image_url, c.front_image_url FROM dev_scan_reference_overrides r JOIN cards c ON c.id=r.card_id`)).rows;
  const redundant = refs.filter((r) => r.image_url === r.front_image_url && urlByCard.get(r.card_id) === r.image_url).length;
  await db.end();
  console.log(JSON.stringify({ index: path.relative(".", dir), indexedCards: ids.length, cardsNoLongerInCatalog: missing.length,
    perCardReferences: refs.length, referencesRedundantWithThisIndex: redundant }, null, 1));
  if (missing.length) { console.error(`Do not publish: ${missing.length} indexed cards no longer exist (scan startup would fail). Rebuild.`); process.exitCode = 1; }
}

// ---------------------------------------------------------------- install / restore
const FILES = ["index.json", "current.f32", "verify.json"];
async function copyIndex(from: string, to: string) {
  await fs.mkdir(to, { recursive: true });
  for (const f of FILES) await fs.copyFile(path.join(from, f), path.join(to, f));
}
async function install() {
  const from = path.resolve(opt("index") ?? "");
  if (!opt("index")) throw new Error("install needs --index");
  await loadDevScanFrozenIndex(from);
  const backup = path.join(ROOT, `backup-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  await copyIndex(RUNTIME, backup);
  const runtimeIndex = JSON.parse(readFileSync(path.join(RUNTIME, "index.json"), "utf8"));
  const manifest = manifestsByHash().get(runtimeIndex.manifestHash);
  if (manifest) await fs.writeFile(path.join(backup, "manifest.json"), JSON.stringify({ hash: runtimeIndex.manifestHash, entries: manifest }));
  await copyIndex(from, RUNTIME);
  const { index } = await loadDevScanFrozenIndex(RUNTIME);
  console.log(`Installed ${index.indexed} rows into runtime/scanner/index (previous index backed up to ${path.relative(".", backup)}). Goes live only when published; restart the app to use it in development.`);
}
async function restore() {
  const from = path.resolve(opt("backup") ?? "");
  if (!opt("backup") || !statSync(from).isDirectory()) throw new Error("restore needs --backup DIR");
  await loadDevScanFrozenIndex(from);
  await copyIndex(from, RUNTIME);
  console.log(`Restored runtime/scanner/index from ${path.relative(".", from)}.`);
}

try {
  if (command === "build") await build();
  else if (command === "evaluate") await evaluate();
  else if (command === "check") await check();
  else if (command === "install") await install();
  else if (command === "restore") await restore();
  else if (command === "supplement") await supplement();
  else if (command === "supplement-install") await supplementInstall();
  else if (command === "supplement-remove") await supplementRemove();
  else { console.log(readFileSync(new URL(import.meta.url)).toString().split("\n").slice(0, 28).join("\n")); process.exitCode = 1; }
} catch (error) {
  console.error("ERROR:", errorText(error));
  process.exitCode = 1;
} finally {
  process.exit(process.exitCode ?? 0);
}
