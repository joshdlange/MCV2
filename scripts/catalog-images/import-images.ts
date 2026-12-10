// Controlled bulk import of verified catalog FRONT images (MCV catalog image standardization).
//
//   npx tsx scripts/catalog-images/import-images.ts <command> [options]
//
// Commands
//   init                       create the journal table (catalog_image_imports) if missing
//   validate                   dry run: check the manifest, files and live catalog; writes a report, changes nothing
//   run                        validate, then upload + swap front images for eligible rows (resumable, idempotent)
//   status   --batch ID        journal counts for a batch
//   rollback --batch ID | --card ID   restore previous front images (only where our image is still current)
//   sign     --manifest M --out FILE  direct Mac upload: one-time signed upload parameters per valid row (expire
//                                     after 1 hour; each only uploads its own fixed public ID, overwrite off).
//                                     No API secret leaves Replit.
//
// Options
//   --manifest FILE            manifest CSV (see scripts/catalog-images/MANIFEST-SPEC.md)
//   --images DIR               folder holding the source files (manifest source_file is relative to it)
//   --batch ID                 import batch name, e.g. pilot-1 (required for run/rollback-by-batch)
//   --limit N                  process at most N eligible rows this run (default: all)
//   --concurrency N            parallel uploads (default 3, max 8)
//   --max-edge PX              downscale masters so the long edge is <= PX before upload (default: keep original)
//   --prod                     target PRODUCTION (NEON_DATABASE_URL). Writes also need --authorized.
//   --retry-conflicts          re-attempt rows held because the image changed mid-import (after review)
//   --raw-url                  store the plain original URL instead of the ≤1600px delivery URL
//   --scan-refs MODE           Scan to Add per-card references (default "existing"):
//                                existing = refresh only cards that already have a per-card reference (or a reviewed
//                                           bad-image flag), so the number of references never grows; every other
//                                           imported card is picked up by the main index refresh (scan-index.ts)
//                                all      = write a reference for every imported card (small pilots only)
//                                none     = write none (cards with an existing reference drop out of scans until refreshed)
//   --no-embed                 same as --scan-refs none
//   --authorized               confirms the owner explicitly authorized this production write
//
// Guarantees
//   - Only rows that pass every identity/file check and are ADD/REPLACE + verified are touched; never creates cards.
//   - Card is matched by MCV card ID AND subset ID AND master set ID AND exact card number — never by filename.
//   - Upload first (unique public ID per card+checksum, overwrite disabled), verify the hosted image is reachable,
//     then swap the URL in one transaction that also writes the journal. The swap only happens if the card still
//     holds the exact image seen just before upload; otherwise the row is held as a conflict.
//   - Back images, collections, wishlists, XP and contribution history are never touched. No XP or notifications.
//   - Old Cloudinary assets are never deleted or overwritten. Rollback only restores where our image is still current.
//   - REQUIRED final step after every successful batch (and after a rollback): rebuild + install the Scan to Add
//     supplement (scan-index.ts supplement [--prod], then supplement-install), then publish. See the doc §4a.
import pg from "pg";
import { v2 as cloudinary } from "cloudinary";
import sharp from "sharp";
import { existsSync, mkdirSync, readFileSync, statSync, appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  parseCsv, csvCell, sha256, md5, sniffImage, isMissingImage, cloudinaryPublicId,
  withRetry, errorText, pool as runPool,
} from "./lib";

const argv = process.argv.slice(2);
const command = argv[0];
const opt = (name: string) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined; };
const flag = (name: string) => argv.includes(`--${name}`);
const PROD = flag("prod");
const DB_URL = PROD ? process.env.NEON_DATABASE_URL : process.env.DATABASE_URL;
const FOLDER = "marvel-cards/catalog-standard";
// The original scan is stored untouched; the catalog URL carries a delivery default so screens that show the
// raw URL get an optimized ≤1600px image instead of the full master. Keep in sync with client/src/lib/utils.ts.
const DELIVERY = "f_auto,q_auto,c_limit,w_1600";
const deliveryUrl = (secureUrl: string) => flag("raw-url") ? secureUrl : secureUrl.replace("/image/upload/", `/image/upload/${DELIVERY}/`);
const LOCK_KEY: [number, number] = [42815, 1];
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // Cloudinary plan image limit
const MAX_PIXELS = 25_000_000;              // Cloudinary plan image limit
const MIN_SHORT_EDGE = 300;
const OUT_DIR = "generated-artifacts/catalog-images";
mkdirSync(path.join(OUT_DIR, "logs"), { recursive: true });

if (!DB_URL) throw new Error("database URL missing");
const writes = ["init", "run", "rollback"].includes(command);
if (PROD && writes && !flag("authorized")) {
  console.error("Refusing a production write without --authorized (requires the owner's explicit approval).");
  process.exit(2);
}
const db = new pg.Pool({ connectionString: DB_URL, max: 3 });
cloudinary.config({ secure: true });

const JOURNAL_DDL = `CREATE TABLE IF NOT EXISTS catalog_image_imports (
  id serial PRIMARY KEY, batch_id text NOT NULL, card_id integer NOT NULL, master_set_id integer,
  subset_id integer NOT NULL, card_number text NOT NULL, action text NOT NULL, source_file text NOT NULL,
  source_sha256 text NOT NULL, previous_front_url text, previous_public_id text, new_front_url text,
  new_public_id text, status text NOT NULL, error text,
  had_scan_reference boolean, scan_reference_written boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz, rolled_back_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS catalog_image_imports_card_sha_idx ON catalog_image_imports (card_id, source_sha256);
CREATE INDEX IF NOT EXISTS catalog_image_imports_batch_idx ON catalog_image_imports (batch_id);
ALTER TABLE catalog_image_imports ADD COLUMN IF NOT EXISTS had_scan_reference boolean;
ALTER TABLE catalog_image_imports ADD COLUMN IF NOT EXISTS scan_reference_written boolean NOT NULL DEFAULT false;`;

type Row = Record<string, string> & { _line: number };
type Checked = {
  row: Row; line: number; cardId: number; action: string; result: "ok" | "done" | "hold" | "error";
  messages: string[]; file?: string; sha?: string; current?: string | null; masterSetId?: number | null;
  subsetId?: number; cardNumber?: string; publicId?: string; bytes?: number; md5?: string; hostedUrl?: string;
};

// ---------------------------------------------------------------- validation (read-only)
async function validate(manifestPath: string, imagesDir: string | undefined): Promise<Checked[]> {
  const rows = parseCsv(readFileSync(manifestPath, "utf8")).map((r, i) => ({ ...r, _line: i + 2 }) as Row);
  const required = ["mcv_card_id", "master_set_id", "subset_id", "card_number", "action", "verification_status", "source_file", "sha256"];
  const missingCols = required.filter((c) => rows.length && !(c in rows[0]));
  if (missingCols.length) throw new Error(`Manifest is missing columns: ${missingCols.join(", ")}`);
  const ids = [...new Set(rows.map((r) => Number(r.mcv_card_id)).filter(Number.isSafeInteger))];
  const live = new Map<number, any>();
  for (let i = 0; i < ids.length; i += 5000) {
    const res = await db.query(`SELECT c.id, c.card_number, c.set_id, c.front_image_url, c.archived_at IS NOT NULL AS card_archived,
        s.main_set_id, s.is_active AS set_active, s.archived_at IS NOT NULL AS set_archived,
        m.is_active AS main_active, m.archived_at IS NOT NULL AS main_archived
      FROM cards c JOIN card_sets s ON s.id=c.set_id LEFT JOIN main_sets m ON m.id=s.main_set_id
      WHERE c.id = ANY($1::int[])`, [ids.slice(i, i + 5000)]);
    for (const r of res.rows) live.set(r.id, r);
  }
  // Rows this importer already applied (card still shows our image) are "done", not state errors.
  const journal = new Map<string, string>();
  const hasJournal = (await db.query(`SELECT to_regclass('catalog_image_imports') AS t`)).rows[0].t;
  if (hasJournal) {
    const res = await db.query(`SELECT card_id, source_sha256, new_front_url FROM catalog_image_imports WHERE status='applied' AND card_id = ANY($1::int[])`, [ids]);
    for (const r of res.rows) journal.set(`${r.card_id}:${r.source_sha256}`, r.new_front_url);
  }
  const perCard = new Map<number, number>(), perSha = new Map<string, Set<number>>(), perFile = new Map<string, Set<number>>();
  for (const r of rows) {
    if (String(r.action).trim().toUpperCase() === "HOLD") continue;
    const id = Number(r.mcv_card_id);
    perCard.set(id, (perCard.get(id) ?? 0) + 1);
    const sha = r.sha256.trim().toLowerCase();
    (perSha.get(sha) ?? perSha.set(sha, new Set()).get(sha)!).add(id);
    (perFile.get(r.source_file) ?? perFile.set(r.source_file, new Set()).get(r.source_file)!).add(id);
  }
  const root = imagesDir ? path.resolve(imagesDir) : undefined;
  const out: Checked[] = [];
  for (const r of rows) {
    const m: string[] = [];
    const action = String(r.action).trim().toUpperCase();
    const id = Number(r.mcv_card_id);
    const c: Checked = { row: r, line: r._line, cardId: id, action, result: "ok", messages: m };
    out.push(c);
    if (action === "HOLD") { c.result = "hold"; m.push("HOLD in manifest"); continue; }
    if (!["ADD", "REPLACE"].includes(action)) { m.push(`unknown action "${r.action}"`); }
    if (!["verified", "approved"].includes(String(r.verification_status).trim().toLowerCase())) m.push(`not verified (${r.verification_status || "blank"})`);
    if (!Number.isSafeInteger(id) || id <= 0) { m.push("invalid mcv_card_id"); c.result = "error"; continue; }
    const card = live.get(id);
    if (!card) { m.push("card ID not found in catalog"); c.result = "error"; continue; }
    if (card.card_archived) m.push("card is archived");
    if (!card.set_active || card.set_archived) m.push("subset is archived/inactive");
    if (card.main_set_id && (card.main_archived || card.main_active === false)) m.push("master set is archived/inactive");
    if (String(card.set_id) !== String(r.subset_id).trim()) m.push(`subset mismatch (manifest ${r.subset_id}, catalog ${card.set_id})`);
    const manMain = String(r.master_set_id ?? "").trim();
    if ((card.main_set_id == null ? "" : String(card.main_set_id)) !== manMain) m.push(`master set mismatch (manifest ${manMain || "blank"}, catalog ${card.main_set_id ?? "blank"})`);
    if (card.card_number.trim() !== String(r.card_number).trim()) m.push(`card number mismatch (manifest "${r.card_number}", catalog "${card.card_number}")`);
    if ((perCard.get(id) ?? 0) > 1) m.push("card ID appears in more than one ADD/REPLACE row");
    const sha = String(r.sha256).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) m.push("sha256 is not a 64-character hex checksum");
    if ((perSha.get(sha)?.size ?? 0) > 1) m.push("same image checksum mapped to multiple card IDs");
    if ((perFile.get(r.source_file)?.size ?? 0) > 1) m.push("same source file mapped to multiple card IDs");
    if (journal.get(`${id}:${sha}`) === card.front_image_url && !m.length) { c.result = "done"; m.push("already imported"); continue; }
    // State expectation (re-checked again immediately before the swap).
    const missing = isMissingImage(card.front_image_url);
    if (action === "ADD" && !missing) m.push("ADD but the card already has a front image (catalog changed since export?)");
    if (action === "REPLACE" && missing) m.push("REPLACE but the card has no front image (catalog changed since export?)");
    Object.assign(c, { sha, current: card.front_image_url, masterSetId: card.main_set_id, subsetId: card.set_id, cardNumber: card.card_number });
    // Source: a local file (uploaded by this script) or an asset the Mac uploader already put on Cloudinary.
    const presetId = String(r.cloudinary_public_id ?? "").trim();
    if (presetId) {
      const expected = `${FOLDER}/card_${id}_front_${sha.slice(0, 16)}`;
      if (presetId !== expected) m.push(`cloudinary_public_id must be ${expected}`);
      const bytes = Number(r.file_bytes);
      if (!Number.isSafeInteger(bytes) || bytes <= 0) m.push("file_bytes required with cloudinary_public_id");
      const md5hex = String(r.md5 ?? "").trim().toLowerCase();
      if (!/^[0-9a-f]{32}$/.test(md5hex)) m.push("md5 required with cloudinary_public_id");
      c.publicId = presetId; c.bytes = bytes; c.md5 = md5hex;
    } else if (!root) {
      m.push("--images folder not given");
    } else {
      const file = path.resolve(root, r.source_file);
      if (!file.startsWith(root + path.sep)) m.push("source_file escapes the images folder");
      else if (!existsSync(file) || !statSync(file).isFile()) m.push("source file not found");
      else {
        const buf = readFileSync(file);
        const fmt = sniffImage(buf);
        if (!fmt) m.push("not a JPEG/PNG/WebP/TIFF image");
        if (sha256(buf) !== sha) m.push("checksum does not match file");
        if (buf.length > MAX_UPLOAD_BYTES && !opt("max-edge")) m.push(`file is ${(buf.length / 1048576).toFixed(1)} MB (> 20 MB plan limit; use --max-edge)`);
        try {
          const meta = await sharp(buf).metadata();
          const w = meta.width ?? 0, h = meta.height ?? 0;
          if (Math.min(w, h) < MIN_SHORT_EDGE) m.push(`image too small (${w}x${h})`);
          if (w * h > MAX_PIXELS && !opt("max-edge")) m.push(`image is ${((w * h) / 1e6).toFixed(1)} MP (> 25 MP plan limit; use --max-edge)`);
        } catch { m.push("image could not be decoded"); }
        c.file = file; c.bytes = buf.length;
      }
    }
    if (m.length) c.result = "error";
  }
  // Direct uploads: Replit independently reads each stored asset's metadata from Cloudinary (Admin API, 100 per
  // call) — it must exist, be an image of the declared size and checksum, and be large enough.
  const preset = out.filter((c) => c.result === "ok" && c.publicId);
  for (let i = 0; i < preset.length; i += 100) {
    const chunk = preset.slice(i, i + 100);
    const res: any = await withRetry(() => cloudinary.api.resources_by_ids(chunk.map((c) => c.publicId!), { resource_type: "image", type: "upload", max_results: 100 }));
    const found = new Map<string, any>((res.resources ?? []).map((r: any) => [r.public_id, r]));
    for (const c of chunk) {
      const r = found.get(c.publicId!);
      if (!r) c.messages.push("asset not found on Cloudinary");
      else {
        if (!["jpg", "png", "webp", "tiff"].includes(r.format)) c.messages.push(`hosted asset format ${r.format} not allowed`);
        if (Math.min(r.width, r.height) < MIN_SHORT_EDGE) c.messages.push(`hosted image too small (${r.width}x${r.height})`);
        if (r.bytes !== c.bytes) c.messages.push(`hosted size ${r.bytes} != manifest file_bytes ${c.bytes}`);
        // The Admin API does not return the checksum; the CDN's ETag for the untransformed original is its MD5.
        else {
          const head = await withRetry(() => fetch(r.secure_url, { method: "HEAD" }));
          if ((head.headers.get("etag") ?? "").replace(/"/g, "") !== c.md5) c.messages.push("hosted checksum (etag) does not match manifest md5");
          c.hostedUrl = r.secure_url;
        }
      }
      if (c.messages.length) c.result = "error";
    }
  }
  return out;
}

// ---------------------------------------------------------------- signed upload parameters for the Mac
async function sign() {
  const manifest = opt("manifest"), outFile = opt("out");
  if (!manifest || !outFile) throw new Error("sign needs --manifest and --out");
  const rows = parseCsv(readFileSync(manifest, "utf8"));
  const cfg = cloudinary.config();
  if (!cfg.api_key || !cfg.api_secret || !cfg.cloud_name) throw new Error("Cloudinary is not configured");
  const timestamp = Math.floor(Date.now() / 1000); // Cloudinary rejects signatures older than 1 hour
  const lines = ["mcv_card_id,upload_url,api_key,timestamp,public_id,overwrite,signature"];
  let skipped = 0;
  for (const r of rows) {
    const id = Number(r.mcv_card_id), sha = String(r.sha256 ?? "").trim().toLowerCase();
    if (String(r.action).trim().toUpperCase() === "HOLD" || !Number.isSafeInteger(id) || !/^[0-9a-f]{64}$/.test(sha)) { skipped++; continue; }
    const params = { public_id: `${FOLDER}/card_${id}_front_${sha.slice(0, 16)}`, overwrite: "false", timestamp };
    const signature = cloudinary.utils.api_sign_request(params, cfg.api_secret);
    lines.push([id, `https://api.cloudinary.com/v1_1/${cfg.cloud_name}/image/upload`, cfg.api_key, timestamp, params.public_id, "false", signature].map(csvCell).join(","));
  }
  writeFileSync(outFile, lines.join("\n") + "\n", { mode: 0o600 });
  console.log(`Signed ${lines.length - 1} uploads (${skipped} skipped) → ${outFile}. Valid until ${new Date((timestamp + 3600) * 1000).toISOString()}.`);
}

function writeReport(checked: Checked[], name: string) {
  const file = path.join(OUT_DIR, `${name}-validation.csv`);
  const lines = ["manifest_line,mcv_card_id,action,result,messages"];
  for (const c of checked) lines.push([c.line, c.row.mcv_card_id, c.action, c.result, c.messages.join("; ")].map(csvCell).join(","));
  writeFileSync(file, lines.join("\n") + "\n");
  const count = (r: string) => checked.filter((c) => c.result === r).length;
  const reasons = new Map<string, number>();
  for (const c of checked) for (const msg of c.messages) {
    const key = msg.replace(/\(.*?\)|".*?"/g, "").trim();
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  console.log(`Validation: ${checked.length} rows — already imported ${count("done")}, ok ${count("ok")} (ADD ${checked.filter((c) => c.result === "ok" && c.action === "ADD").length}, REPLACE ${checked.filter((c) => c.result === "ok" && c.action === "REPLACE").length}), hold ${count("hold")}, errors ${count("error")}`);
  for (const [k, v] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${v} × ${k}`);
  console.log(`Report: ${file}`);
}

// ---------------------------------------------------------------- import
async function headOk(url: string, expectBytes?: number, expectMd5?: string) {
  return withRetry(async () => {
    const res = await fetch(url, { method: "HEAD" });
    if (!res.ok) throw Object.assign(new Error(`hosted image returned ${res.status}`), { status: res.status });
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) throw new Error(`hosted asset is not an image (${type})`);
    const len = Number(res.headers.get("content-length"));
    if (expectBytes && len && len !== expectBytes) throw new Error(`hosted size ${len} != expected ${expectBytes}`);
    // Cloudinary's CDN ETag for an untransformed original is the MD5 of the stored file.
    const etag = (res.headers.get("etag") ?? "").replace(/"/g, "");
    if (expectMd5 && etag !== expectMd5) throw new Error(`hosted file checksum (ETag) does not match manifest md5`);
  });
}

async function uploadOne(c: Checked): Promise<{ url: string; publicId: string; bytes: Buffer }> {
  if (c.publicId) {
    // Already uploaded by the Mac uploader: confirm it is live and the right size (no Admin API quota used).
    // Versioned URL from the independent Admin API check (unique per upload, so caches never serve another file).
    const url = c.hostedUrl ?? cloudinary.url(c.publicId, { secure: true, resource_type: "image", type: "upload", urlAnalytics: false } as any);
    await headOk(url, c.bytes, c.md5);
    // Scan vector source. Optimized hosting copies (≤ 2 MB) are downloaded as stored: about 0.25 GB of bandwidth
    // per 1,000 images, cheaper than creating a derived image (1 credit per 1,000). Larger originals use the
    // ≤1600px delivery copy instead of a full-size download.
    const small = (c.bytes ?? 0) > 0 && c.bytes! <= 2 * 1024 * 1024;
    const source = small ? url : cloudinary.url(c.publicId, { secure: true, resource_type: "image", type: "upload", urlAnalytics: false, transformation: [{ raw_transformation: DELIVERY }] } as any);
    const res = await withRetry(async () => { const r = await fetch(source, { headers: { accept: "image/jpeg" } }); if (!r.ok) throw Object.assign(new Error(`hosted image returned ${r.status}`), { status: r.status }); return r; });
    const bytes = Buffer.from(await res.arrayBuffer());
    return { url: deliveryUrl(url), publicId: c.publicId, bytes };
  }
  let buf = readFileSync(c.file!);
  const maxEdge = Number(opt("max-edge") ?? 0);
  if (maxEdge > 0) {
    const meta = await sharp(buf).metadata();
    if (Math.max(meta.width ?? 0, meta.height ?? 0) > maxEdge) {
      buf = await sharp(buf).rotate().resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
    }
  }
  const publicId = `card_${c.cardId}_front_${c.sha!.slice(0, 16)}`;
  const fmt = sniffImage(buf)!;
  const result: any = await withRetry(() => cloudinary.uploader.upload(`data:image/${fmt === "jpg" ? "jpeg" : fmt};base64,${buf.toString("base64")}`, {
    folder: FOLDER, public_id: publicId, overwrite: false, unique_filename: false, use_filename: false,
    resource_type: "image", timeout: 120_000,
  }));
  if (!result?.secure_url || !result?.public_id) throw new Error("Cloudinary returned no image URL");
  // Overwrite is off: an earlier interrupted run may already have stored this exact asset.
  // Cloudinary's etag is the MD5 of the stored bytes — confirms the hosted file is ours.
  if (result.etag && result.etag !== md5(buf) && !result.existing) throw new Error("Cloudinary checksum mismatch after upload");
  await headOk(result.secure_url);
  return { url: deliveryUrl(result.secure_url), publicId: result.public_id, bytes: buf };
}

// ---------------------------------------------------------------- Scan to Add reference refresh
// Scan to Add ranks against a packaged (frozen) DINO index keyed by card ID, plus per-card replacement
// vectors in dev_scan_reference_overrides — the same table Image Admin writes. A replacement vector masks
// the card's old frozen vector; a stored vector whose image_url no longer matches the card is ignored.
// So every applied image gets a fresh vector written in the same transaction as the URL swap.
const SCAN_REFS = flag("no-embed") ? "none" : (opt("scan-refs") ?? "existing");
if (!["existing", "all", "none"].includes(SCAN_REFS)) throw new Error("--scan-refs must be existing, all or none");
const EMBED = SCAN_REFS !== "none";
// Cards whose reviewed bad-image flag suppresses them in scans: a fresh reference is what lifts the suppression.
const FLAGGED = new Set<number>();
if (existsSync("docs/scan-bad-images.md")) for (const line of readFileSync("docs/scan-bad-images.md", "utf8").split("\n")) {
  const id = line.split("|").map((c) => c.trim())[2];
  if (/^\d+$/.test(id ?? "")) FLAGGED.add(Number(id));
}
// Every applied image's vector is also kept locally (keyed by URL) so the main index refresh reuses it instead
// of downloading the image again. Lines: {card_id,url,model,v: base64 float32}.
const VECTOR_DIR = path.join(OUT_DIR, "vectors", PROD ? "production" : "development");
mkdirSync(VECTOR_DIR, { recursive: true });
const storeVector = (batch: string, cardId: number, url: string, ref: { vector: number[]; model: string }) =>
  appendFileSync(path.join(VECTOR_DIR, `${batch}.jsonl`), JSON.stringify({ card_id: cardId, url, model: ref.model,
    v: Buffer.from(Float32Array.from(ref.vector).buffer).toString("base64") }) + "\n");
let overridesTable: boolean | undefined;
async function hasOverridesTable() {
  overridesTable ??= Boolean((await db.query(`SELECT to_regclass('dev_scan_reference_overrides') AS t`)).rows[0].t);
  return overridesTable;
}
let modelMod: Promise<typeof import("../../server/services/catalogVisualModel")> | undefined;
// The model's own scheduler admits one waiting background job, so embeddings are queued here (one at a time).
let embedChain: Promise<unknown> = Promise.resolve();
function embed(bytes: Buffer): Promise<{ vector: number[]; model: string }> {
  const job = embedChain.then(async () => {
    modelMod ??= import("../../server/services/catalogVisualModel");
    const m = await modelMod;
    return { vector: await m.embedCatalogVisualImage(bytes, "background", { offline: true }), model: m.MODEL_VERSION };
  });
  embedChain = job.catch(() => undefined);
  return job;
}
async function writeOverride(client: pg.PoolClient, cardId: number, url: string, ref: { vector: number[]; model: string } | null) {
  if (!ref) return;
  await client.query(`INSERT INTO dev_scan_reference_overrides(card_id,image_url,model_version,embedding)
    VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT(card_id) DO UPDATE SET image_url=excluded.image_url,
    model_version=excluded.model_version, embedding=excluded.embedding, updated_at=now()`,
  [cardId, url, ref.model, JSON.stringify(ref.vector)]);
}

async function run() {
  const manifest = opt("manifest"), batch = opt("batch");
  if (!manifest || !batch) throw new Error("run needs --manifest and --batch");
  if (!/^[a-z0-9][a-z0-9._-]{1,60}$/i.test(batch)) throw new Error("batch ID: letters, digits, . _ - only");
  const lockClient = await db.connect();
  const locked = (await lockClient.query("SELECT pg_try_advisory_lock($1,$2) AS ok", LOCK_KEY)).rows[0].ok;
  if (!locked) { lockClient.release(); throw new Error("another import or rollback is running"); }
  const logFile = path.join(OUT_DIR, "logs", `${batch}.jsonl`);
  const log = (entry: object) => appendFileSync(logFile, JSON.stringify({ at: new Date().toISOString(), batch, ...entry }) + "\n");
  try {
    await db.query(JOURNAL_DDL.split(";")[0]).catch(() => {}); // no-op if init already ran
    const checked = await validate(manifest, opt("images"));
    writeReport(checked, batch);
    let eligible = checked.filter((c) => c.result === "ok");
    // Idempotency: skip card+checksum pairs already applied (or deliberately rolled back).
    const done = new Map<string, string>();
    const prior = await db.query(`SELECT card_id, source_sha256, status FROM catalog_image_imports WHERE card_id = ANY($1::int[])`, [eligible.map((c) => c.cardId)]);
    for (const p of prior.rows) done.set(`${p.card_id}:${p.source_sha256}`, p.status);
    // Conflicts stay held (another workflow changed the image mid-import) until reviewed: --retry-conflicts.
    const settled = ["applied", "rolled_back", ...(flag("retry-conflicts") ? [] : ["conflict"])];
    const skipped = eligible.filter((c) => settled.includes(done.get(`${c.cardId}:${c.sha}`) ?? ""));
    eligible = eligible.filter((c) => !skipped.includes(c));
    const limit = Number(opt("limit") ?? 0);
    if (limit > 0) eligible = eligible.slice(0, limit);
    const concurrency = Math.min(8, Math.max(1, Number(opt("concurrency") ?? 3)));
    console.log(`Importing ${eligible.length} rows (${skipped.length} already applied/rolled back/held as conflicts, concurrency ${concurrency}) → ${PROD ? "PRODUCTION" : "development"}`);
    const tally: Record<string, number> = { applied: 0, conflict: 0, failed: 0 };
    let n = 0;
    await runPool(eligible, concurrency, async (c) => {
      const key = { card_id: c.cardId, sha: c.sha };
      try {
        // Re-read the live image right before upload; the swap requires it to be unchanged.
        const now = (await db.query(`SELECT c.front_image_url, c.archived_at IS NOT NULL AS archived FROM cards c WHERE c.id=$1`, [c.cardId])).rows[0];
        const current: string | null = now?.front_image_url ?? null;
        const stateOk = now && !now.archived && (c.action === "ADD" ? isMissingImage(current) : !isMissingImage(current));
        await db.query(`INSERT INTO catalog_image_imports (batch_id, card_id, master_set_id, subset_id, card_number, action, source_file,
            source_sha256, previous_front_url, previous_public_id, status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'uploading')
          ON CONFLICT (card_id, source_sha256) DO UPDATE SET batch_id=EXCLUDED.batch_id, previous_front_url=EXCLUDED.previous_front_url,
            previous_public_id=EXCLUDED.previous_public_id, status='uploading', error=NULL, updated_at=now()`,
          [batch, c.cardId, c.masterSetId, c.subsetId, c.cardNumber, c.action, c.row.source_file, c.sha, current, cloudinaryPublicId(current)]);
        if (!stateOk) {
          await db.query(`UPDATE catalog_image_imports SET status='conflict', error=$3, updated_at=now() WHERE card_id=$1 AND source_sha256=$2`,
            [c.cardId, c.sha, `card image state no longer matches ${c.action}`]);
          tally.conflict++; log({ ...key, result: "conflict", reason: "state changed before upload" }); return;
        }
        const up = await uploadOne(c);
        const ref = EMBED && await hasOverridesTable() ? await embed(up.bytes) : null;
        // Development-only QA hook: simulate another workflow changing the image mid-upload.
        if (!PROD && process.env.CATALOG_IMPORT_TEST_RACE_CARD === String(c.cardId)) {
          await db.query(`UPDATE cards SET front_image_url=$2 WHERE id=$1`, [c.cardId, `https://res.cloudinary.com/dgu7hjfvn/image/upload/v1/qa-concurrent-change-${Date.now()}.jpg`]);
        }
        await db.query(`UPDATE catalog_image_imports SET status='uploaded', new_front_url=$3, new_public_id=$4, updated_at=now()
          WHERE card_id=$1 AND source_sha256=$2`, [c.cardId, c.sha, up.url, up.publicId]);
        // Atomic swap + journal. Only if the card still holds exactly what we saw before uploading.
        const client = await db.connect();
        try {
          await client.query("BEGIN");
          const upd = await client.query(`UPDATE cards SET front_image_url=$2, updated_at=now()
            WHERE id=$1 AND archived_at IS NULL AND front_image_url IS NOT DISTINCT FROM $3 RETURNING id`, [c.cardId, up.url, current]);
          const status = upd.rowCount ? "applied" : "conflict";
          let had: boolean | null = null, wrote = false;
          if (upd.rowCount && await hasOverridesTable()) {
            had = (await client.query(`SELECT 1 FROM dev_scan_reference_overrides WHERE card_id=$1 FOR UPDATE`, [c.cardId])).rowCount! > 0;
            wrote = Boolean(ref) && (SCAN_REFS === "all" || had || FLAGGED.has(c.cardId));
            if (wrote) await writeOverride(client, c.cardId, up.url, ref);
          }
          await client.query(`UPDATE catalog_image_imports SET status=$3, error=$4, applied_at=CASE WHEN $3='applied' THEN now() END,
              had_scan_reference=$5, scan_reference_written=$6, updated_at=now()
            WHERE card_id=$1 AND source_sha256=$2`, [c.cardId, c.sha, status, upd.rowCount ? null : "card image changed during upload; held (new asset kept, unused)", had, wrote]);
          await client.query("COMMIT");
          if (upd.rowCount && ref) storeVector(batch, c.cardId, up.url, ref);
          tally[status]++; log({ ...key, result: status, url: up.url, previous: current });
        } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
        finally { client.release(); }
      } catch (error) {
        tally.failed++;
        await db.query(`UPDATE catalog_image_imports SET status='failed', error=$3, updated_at=now() WHERE card_id=$1 AND source_sha256=$2`,
          [c.cardId, c.sha, errorText(error)]).catch(() => {});
        log({ ...key, result: "failed", error: errorText(error) });
      }
      if (++n % 25 === 0 || n === eligible.length) console.log(`  ${n}/${eligible.length}`, JSON.stringify(tally));
    });
    console.log(`Done: ${JSON.stringify(tally)}. Log: ${logFile}`);
    console.log(`REQUIRED FINAL STEP after a successful batch: rebuild the Scan to Add supplement so the new images are recognised:\n`
      + `  npx tsx scripts/catalog-images/scan-index.ts supplement${PROD ? " --prod" : ""}\n`
      + `  npx tsx scripts/catalog-images/scan-index.ts supplement-install --supplement <build dir printed above>\n`
      + `  then publish (docs/catalog-image-standardization.md §4a).`);
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock($1,$2)", LOCK_KEY).catch(() => {});
    lockClient.release();
  }
}

async function rollback() {
  const batch = opt("batch"), card = opt("card");
  if (!batch && !card) throw new Error("rollback needs --batch or --card");
  const lockClient = await db.connect();
  const locked = (await lockClient.query("SELECT pg_try_advisory_lock($1,$2) AS ok", LOCK_KEY)).rows[0].ok;
  if (!locked) { lockClient.release(); throw new Error("another import or rollback is running"); }
  const tally = { restored: 0, skipped_changed_since: 0, failed: 0 };
  try {
    const rows = (await db.query(`SELECT id, card_id, previous_front_url, new_front_url, had_scan_reference, scan_reference_written FROM catalog_image_imports
      WHERE status='applied' AND ${batch ? "batch_id=$1" : "card_id=$1"} ORDER BY id`, [batch ?? Number(card)])).rows;
    for (const r of rows) {
      const client = await db.connect();
      try {
        // Never point a card back at an image that no longer loads.
        if (r.previous_front_url && !isMissingImage(r.previous_front_url)) {
          const head = await withRetry(() => fetch(r.previous_front_url, { method: "HEAD" }));
          if (!head.ok) throw new Error(`previous image unreachable (${head.status}); card ${r.card_id} left on imported image`);
        }
        await client.query("BEGIN");
        // Only restore if our imported image is still the current one — never clobber a later change.
        const upd = await client.query(`UPDATE cards SET front_image_url=$2, updated_at=now() WHERE id=$1 AND front_image_url=$3 RETURNING id`,
          [r.card_id, r.previous_front_url, r.new_front_url]);
        // Scan to Add: put the per-card references back the way they were before the import. A card that had one
        // gets a vector of its restored image (count unchanged); one the import added is removed, so the card's
        // main-index vector applies again (that vector shows the same card, so identification stays correct).
        if (upd.rowCount && r.scan_reference_written && await hasOverridesTable()) {
          if (r.had_scan_reference && r.previous_front_url && !isMissingImage(r.previous_front_url)) {
            const res = await withRetry(() => fetch(r.previous_front_url));
            if (!res.ok) throw new Error(`previous image unreachable (${res.status}); card ${r.card_id} left on imported image`);
            await writeOverride(client, r.card_id, r.previous_front_url, await embed(Buffer.from(await res.arrayBuffer())));
          } else {
            await client.query(`DELETE FROM dev_scan_reference_overrides WHERE card_id=$1 AND image_url=$2`, [r.card_id, r.new_front_url]);
          }
        }
        await client.query(`UPDATE catalog_image_imports SET status=$2, rolled_back_at=CASE WHEN $2='rolled_back' THEN now() END,
          error=CASE WHEN $2='rollback_conflict' THEN 'card image changed after import; left as is' END, updated_at=now() WHERE id=$1`,
          [r.id, upd.rowCount ? "rolled_back" : "rollback_conflict"]);
        await client.query("COMMIT");
        upd.rowCount ? tally.restored++ : tally.skipped_changed_since++;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        tally.failed++;
        console.error(`  card ${r.card_id}: rollback failed — ${errorText(e)} (left unchanged; safe to retry)`);
      }
      finally { client.release(); }
    }
    console.log(`Rollback ${batch ? `batch ${batch}` : `card ${card}`}: ${JSON.stringify(tally)}`);
    console.log(`After a rollback, rebuild the Scan to Add supplement the same way (docs/catalog-image-standardization.md §4a).`);
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock($1,$2)", LOCK_KEY).catch(() => {});
    lockClient.release();
  }
}

async function status() {
  const batch = opt("batch");
  const res = await db.query(`SELECT status, action, count(*)::int n FROM catalog_image_imports ${batch ? "WHERE batch_id=$1" : ""}
    GROUP BY 1,2 ORDER BY 1,2`, batch ? [batch] : []);
  console.table(res.rows);
}

try {
  if (command === "init") { await db.query(JOURNAL_DDL); console.log(`Journal table ready (${PROD ? "production" : "development"}).`); }
  else if (command === "validate") {
    const manifest = opt("manifest");
    if (!manifest) throw new Error("validate needs --manifest");
    writeReport(await validate(manifest, opt("images")), opt("batch") ?? path.basename(manifest, ".csv"));
  }
  else if (command === "run") await run();
  else if (command === "rollback") await rollback();
  else if (command === "status") await status();
  else if (command === "sign") await sign();
  else { console.log(readFileSync(new URL(import.meta.url)).toString().split("\n").slice(0, 32).join("\n")); process.exitCode = 1; }
} catch (error) {
  console.error("ERROR:", errorText(error));
  process.exitCode = 1;
} finally {
  await db.end();
}
