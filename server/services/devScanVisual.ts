import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { isVisualScanEnabled, visualScanIndexPath } from '../scanRuntime';
import {
  MODEL_VERSION, VECTOR_DIMENSIONS, embedCatalogVisualImage, preloadBundledCatalogVisualModel,
} from './catalogVisualModel';
import { scanFamilyKey, type ScanCandidateRow, type ScoredMatch } from './scanMatching';
import { readDevScanBadImages } from "./devScanBadImages";

export const isDevScanVisualEnabled = isVisualScanEnabled;
export interface DevScanCatalogCard extends ScanCandidateRow { active: boolean; setId?: number; mainSetId?: number | null }
export interface DevScanFrozenIndex {
  model: string;
  indexed: number;
  manifestCount: number;
  missing: number;
  rows: { k: number; cardIds: number[] }[];
}
export interface DevScanVisualFamily {
  familyKey: string;
  score: number;
  representativeCardId: number;
  options: ScoredMatch[];
}
export interface DevScanVisualResult {
  matches: ScoredMatch[];
  families: DevScanVisualFamily[];
  /** Raw max-dot ranking heuristics, not calibrated probabilities. */
  topScore: number | null;
  /** Difference between the best two distinct families; null if fewer than two. */
  margin: number | null;
  rankedCardIds?: number[];
  /** Stage 3 shadow evidence: logged only, never sent to the client or used for ranking. */
  shadow?: DevScanShadow;
  browseHint?: { year: number | null; mainSetId: number | null; setId: number; setName: string };
  /** referenceMs: reference freshness check (outside the queue); queueMs: wait for the single inference slot. */
  timings: { referenceMs: number; queueMs: number; cropMs: number; embeddingMs: number; searchMs: number; totalMs: number };
}
type Embed = (buffer: Buffer) => Promise<number[]>;
/** Below this score gap between the two best directly-scored versions of the top group, the
 * version is treated as undecided ("which version?"). Benchmarked Dec 2026 on 49 real photos. */
export const DEV_SCAN_VERSION_GAP = 0.03;
export interface DevScanShadow {
  v: 1;
  /** Score gap between the two best directly-scored options in the top group; null if fewer than two. */
  versionGap: number | null;
  /** Directly-scored options within DEV_SCAN_VERSION_GAP of the top option (1 = clear). */
  versionCandidates: number;
  versionAmbiguous: boolean;
  /** Reference kind behind the first suggestion. */
  topRef: 'user-photo' | 'replacement' | 'supplement' | 'index' | null;
  /** Top card if a collector-photo reference were scored together with the card's catalog vector
   * (best of both). Null when that would not change the first suggestion. */
  bothRefTopCardId: number | null;
}
/** Stage 2 supplemental index: one vector per distinct image (url = source image identity) with every
 * canonical card that showed that image when it was built. Applied per card only while the card's current
 * image URL equals the entry URL; the frozen index is never modified. */
export interface DevScanSupplementEntry { url: string; cardIds: number[]; source?: string; imageSha256?: string }
export interface DevScanSupplement { model: string; entries: DevScanSupplementEntry[]; matrix: Float32Array; createdAt?: string }
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function validateDevScanIndex(index: DevScanFrozenIndex, matrix: Float32Array): void {
  if (index.model !== MODEL_VERSION) throw new Error('Frozen visual index model mismatch');
  if (!Array.isArray(index.rows) || !index.rows.length || index.indexed !== index.rows.length
      || !Number.isSafeInteger(index.manifestCount) || !Number.isSafeInteger(index.missing)
      || index.missing < 0 || index.manifestCount !== index.indexed + index.missing
      || matrix.length !== index.rows.length * VECTOR_DIMENSIONS) {
    throw new Error('Frozen visual index length/count mismatch');
  }
  const ids = new Set<number>();
  for (const [i, row] of index.rows.entries()) {
    // k is the source-manifest ordinal, NOT the packed matrix row; missing
    // downloads leave gaps. Matrix offsets always use the array ordinal i.
    if (!Number.isSafeInteger(row.k) || row.k < 0 || row.k >= index.manifestCount
        || (i > 0 && row.k <= index.rows[i - 1].k)
        || !Array.isArray(row.cardIds) || !row.cardIds.length) {
      throw new Error(`Invalid frozen visual index row ${i}`);
    }
    for (const id of row.cardIds) {
      if (!Number.isSafeInteger(id) || id <= 0 || ids.has(id)) {
        throw new Error(`Invalid or duplicate frozen visual card ID ${id}`);
      }
      ids.add(id);
    }
    let norm = 0;
    for (let d = 0; d < VECTOR_DIMENSIONS; d++) {
      const value = matrix[i * VECTOR_DIMENSIONS + d];
      if (!Number.isFinite(value)) throw new Error(`Non-finite frozen visual vector at row ${i}`);
      norm += value * value;
    }
    if (Math.abs(Math.sqrt(norm) - 1) > 0.001) throw new Error(`Invalid frozen visual vector norm at row ${i}`);
  }
}

/** Reads only the frozen current arm. Never rebuilds or writes anything. */
export async function loadDevScanFrozenIndex(directory = visualScanIndexPath()) {
  const [json, bytes] = await Promise.all([
    fs.readFile(path.join(directory, 'index.json')), fs.readFile(path.join(directory, 'current.f32')),
  ]);
  if (bytes.byteLength % 4) throw new Error('Frozen visual index invalid float32 byte length');
  const index: DevScanFrozenIndex = JSON.parse(json.toString('utf8'));
  // Copy guarantees float32 alignment regardless of the Node Buffer allocator.
  const matrix = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  validateDevScanIndex(index, matrix);
  let verifyBytes: Buffer | undefined;
  try { verifyBytes = await fs.readFile(path.join(directory, 'verify.json')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (verifyBytes) {
    const verify = JSON.parse(verifyBytes.toString('utf8'));
    if (verify.currentSha256 !== sha256(bytes) || verify.indexJsonSha256 !== sha256(json)
        || verify.rows !== index.rows.length || verify.manifestCount !== index.manifestCount
        || verify.missing !== index.missing || verify.badNorm !== 0) {
      throw new Error('Frozen visual index verification/checksum mismatch');
    }
  }
  return { index, matrix };
}

export const devScanSupplementPath = () => path.join(visualScanIndexPath(), 'supplement');
/** Optional at runtime: returns null when no supplement is installed or SCAN_INDEX_SUPPLEMENT=off.
 * An installed but invalid supplement throws (never served half-checked). */
export async function loadDevScanSupplement(directory = devScanSupplementPath(), env: NodeJS.ProcessEnv = process.env): Promise<DevScanSupplement | null> {
  if (env.SCAN_INDEX_SUPPLEMENT === 'off') return null;
  let json: Buffer;
  try { json = await fs.readFile(path.join(directory, 'supplement.json')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  const [bytes, verifyBytes] = await Promise.all([
    fs.readFile(path.join(directory, 'supplement.f32')), fs.readFile(path.join(directory, 'verify.json')),
  ]);
  const meta = JSON.parse(json.toString('utf8'));
  const verify = JSON.parse(verifyBytes.toString('utf8'));
  if (meta.model !== MODEL_VERSION) throw new Error('Scan supplement model mismatch');
  if (verify.f32Sha256 !== sha256(bytes) || verify.jsonSha256 !== sha256(json) || verify.badNorm !== 0) {
    throw new Error('Scan supplement verification/checksum mismatch');
  }
  const entries: DevScanSupplementEntry[] = meta.entries;
  if (!Array.isArray(entries) || bytes.byteLength !== entries.length * VECTOR_DIMENSIONS * 4 || verify.rows !== entries.length) {
    throw new Error('Scan supplement length/count mismatch');
  }
  const matrix = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const ids = new Set<number>(), urls = new Set<string>();
  entries.forEach((entry, i) => {
    if (typeof entry.url !== 'string' || !entry.url || urls.has(entry.url) || !Array.isArray(entry.cardIds) || !entry.cardIds.length) {
      throw new Error(`Invalid scan supplement entry ${i}`);
    }
    urls.add(entry.url);
    for (const id of entry.cardIds) {
      if (!Number.isSafeInteger(id) || id <= 0 || ids.has(id)) throw new Error(`Invalid or duplicate scan supplement card ID ${id}`);
      ids.add(id);
    }
    let norm = 0;
    for (let d = 0; d < VECTOR_DIMENSIONS; d++) {
      const value = matrix[i * VECTOR_DIMENSIONS + d];
      if (!Number.isFinite(value)) throw new Error(`Non-finite scan supplement vector at row ${i}`);
      norm += value * value;
    }
    if (Math.abs(Math.sqrt(norm) - 1) > 0.001) throw new Error(`Invalid scan supplement vector norm at row ${i}`);
  });
  return { model: meta.model, entries, matrix, createdAt: meta.createdAt };
}

/** C0 arm C verbatim rounding/encoding; only EXIF orientation, never inferred rotation. */
export async function devScanCenterCrop(buffer: Buffer, fraction: number): Promise<Buffer> {
  const img = sharp(await sharp(buffer, { limitInputPixels: 24_000_000 }).rotate().toBuffer());
  const { width = 0, height = 0 } = await img.metadata();
  const w = Math.round(width * fraction), h = Math.round(height * fraction);
  return img.extract({
    left: Math.floor((width - w) / 2), top: Math.floor((height - h) / 2), width: w, height: h,
  }).toBuffer();
}

/** Preserve C0's Float32 score storage (including tie behavior), not just its dot formula. */
export function scoreDevScanRows(vectors: number[][], matrix: Float32Array, count: number): Float32Array {
  if (!vectors.length || matrix.length !== count * VECTOR_DIMENSIONS) throw new Error('Invalid visual scoring input');
  for (const vector of vectors) {
    if (vector.length !== VECTOR_DIMENSIONS || vector.some(value => !Number.isFinite(value))) {
      throw new Error('Invalid visual query vector');
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (Math.abs(norm - 1) > 0.001) throw new Error('Invalid visual query vector norm');
  }
  const scores = new Float32Array(count).fill(-Infinity);
  for (const q of vectors) for (let r = 0; r < count; r++) {
    let dot = 0; const o = r * VECTOR_DIMENSIONS;
    for (let d = 0; d < VECTOR_DIMENSIONS; d++) dot += q[d] * matrix[o + d];
    if (dot > scores[r]) scores[r] = dot;
  }
  return scores;
}

export class DevScanVisualService {
  private readonly cards = new Map<number, DevScanCatalogCard>();
  private readonly familyById = new Map<number, string>();
  private readonly optionsByFamily = new Map<string, DevScanCatalogCard[]>();
  private readonly activeIdsByRow: number[][];
  private readonly rowById = new Map<number, number>();
  private readonly familiesByName = new Map<string, Set<string>>();
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private overrides = new Map<number, { url: string; vector: number[] | null }>();
  private badImages = new Map<number, string>();

  // Stage 2 supplement. liveUrl/liveActive track each supplement card's CURRENT image and status
  // (startup catalog, then reference-cache and background supplement checks).
  private supplement: { entries: DevScanSupplementEntry[]; matrix: Float32Array; idsByRow: number[][] } | null = null;
  private readonly supplementRowById = new Map<number, number>();
  private readonly liveUrl = new Map<number, string>();
  private readonly liveActive = new Map<number, boolean>();

  setBadImages(flags: Map<number, string>) { this.badImages = new Map(flags); }
  private suppressed(id: number) {
    const flagged = this.badImages.get(id);
    if (!flagged) return false;
    const replacement = this.overrides.get(id);
    if (replacement?.vector) return replacement.url === flagged;
    // A supplement vector of a DIFFERENT image than the flagged one lifts the flag, like a replacement does.
    if (this.supplementApplies(id)) return this.supplement!.entries[this.supplementRowById.get(id)!].url === flagged;
    return true;
  }

  /** Valid per-card references win; an outdated one (null vector) never blocks the supplement.
   * Applies only to a live card whose current image URL is the entry's image. */
  private supplementApplies(id: number): boolean {
    const row = this.supplementRowById.get(id);
    if (row === undefined || this.overrides.get(id)?.vector) return false;
    return this.liveActive.get(id) === true && this.liveUrl.get(id) === this.supplement!.entries[row].url;
  }
  private isLive(id: number) { return this.liveActive.get(id) !== false; }
  /** A card's catalog vector regardless of its live reference (shadow comparison only). */
  private catalogVector(id: number): Float32Array | null {
    const supp = this.supplementRowById.get(id);
    if (supp !== undefined && this.supplement) return this.supplement.matrix.subarray(supp * VECTOR_DIMENSIONS, (supp + 1) * VECTOR_DIMENSIONS);
    const row = this.rowById.get(id);
    return row === undefined ? null : this.matrix.subarray(row * VECTOR_DIMENSIONS, (row + 1) * VECTOR_DIMENSIONS);
  }

  /** Cards in entries that are absent from the catalog (deleted since the build) are ignored. */
  setSupplement(supplement: DevScanSupplement | null): { entries: number; cards: number; ignoredMissing: number } {
    this.supplement = null; this.supplementRowById.clear();
    if (!supplement) return { entries: 0, cards: 0, ignoredMissing: 0 };
    if (supplement.model !== MODEL_VERSION || supplement.matrix.length !== supplement.entries.length * VECTOR_DIMENSIONS) {
      throw new Error('Scan supplement does not match the visual model');
    }
    let ignoredMissing = 0;
    const idsByRow = supplement.entries.map((entry, row) => entry.cardIds.filter(id => {
      const card = this.cards.get(id);
      if (!card) { ignoredMissing++; return false; }
      this.supplementRowById.set(id, row);
      if (!this.liveUrl.has(id)) this.liveUrl.set(id, card.frontImageUrl ?? '');
      if (!this.liveActive.has(id)) this.liveActive.set(id, card.active);
      return true;
    }));
    this.supplement = { entries: supplement.entries, matrix: supplement.matrix, idsByRow };
    return { entries: supplement.entries.length, cards: this.supplementRowById.size, ignoredMissing };
  }
  supplementCardIds(): number[] { return [...this.supplementRowById.keys()].sort((a, b) => a - b); }
  /** Background check results: current image and live status for supplement cards (missing = deleted). */
  updateSupplementCards(rows: { id: number; url: string | null; active: boolean }[], checkedIds: number[]) {
    const seen = new Set<number>();
    for (const row of rows) { seen.add(row.id); this.liveUrl.set(row.id, row.url ?? ''); this.liveActive.set(row.id, row.active); }
    for (const id of checkedIds) if (!seen.has(id)) { this.liveUrl.set(id, ''); this.liveActive.set(id, false); }
  }
  /** Cards covered by the supplement right now (diagnostics/tests). */
  supplementCoverage(): number { let n = 0; for (const id of this.supplementRowById.keys()) if (this.supplementApplies(id)) n++; return n; }

  /** A replacement masks only its card's old vector, not shared-image siblings. */
  setReferenceOverride(cardId: number, url: string, vector: number[] | null) {
    if (vector && (vector.length !== VECTOR_DIMENSIONS || vector.some(v => !Number.isFinite(v))
      || Math.abs(Math.sqrt(vector.reduce((n, v) => n + v * v, 0)) - 1) > 0.001)) {
      throw new Error("Invalid replacement visual vector");
    }
    this.overrides.set(cardId, { url, vector });
    // The reference cache passes the card's CURRENT image URL; "" means the card was deleted.
    if (url === '') this.liveActive.set(cardId, false);
    else if (this.supplementRowById.has(cardId)) this.liveUrl.set(cardId, url);
  }

  constructor(
    private readonly index: DevScanFrozenIndex,
    private readonly matrix: Float32Array,
    catalog: DevScanCatalogCard[],
    private readonly embed: Embed = buffer => embedCatalogVisualImage(buffer, 'scan', { offline: true }),
    private readonly maxWaiting = 4,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    if (!isDevScanVisualEnabled(env)) throw new Error('Development visual retrieval is disabled');
    if (!Number.isSafeInteger(maxWaiting) || maxWaiting < 0 || maxWaiting > 16) throw new Error('Invalid visual queue bound');
    validateDevScanIndex(index, matrix);
    for (const row of catalog) {
      if (!Number.isSafeInteger(row.id) || row.id <= 0 || this.cards.has(row.id)) {
        throw new Error(`Invalid or duplicate DEV catalog card ID ${row.id}`);
      }
      const card = Object.freeze({ ...row });
      this.cards.set(card.id, card);
      if (!card.active) continue;
      const key = scanFamilyKey(card);
      this.familyById.set(card.id, key);
      const options = this.optionsByFamily.get(key) ?? [];
      options.push(card);
      this.optionsByFamily.set(key, options);
      const name = card.name.toLowerCase().replace(/[^a-z0-9]/g, "");
      const siblings = this.familiesByName.get(name) ?? new Set<string>();
      siblings.add(key);
      this.familiesByName.set(name, siblings);
    }
    for (const options of this.optionsByFamily.values()) options.sort((a, b) => a.id - b.id);
    this.activeIdsByRow = index.rows.map(row => row.cardIds.filter(id => {
      if (!this.cards.has(id)) throw new Error(`Frozen index card ${id} missing from DEV catalog`);
      return this.cards.get(id)!.active;
    }));
    if (!this.activeIdsByRow.some(ids => ids.length)) throw new Error('Frozen index has no active DEV catalog cards');
    index.rows.forEach((row, i) => row.cardIds.forEach(id => this.rowById.set(id, i)));
  }

  /** Reference-to-reference comparison, NOT the query's score. A guarded
   * cross-print threshold tolerates foil/border differences; it never auto-adds.
   * No card number restriction: reprints can renumber the same artwork.
   * Only direct seed matches join (no similarity-chain drift). */
  private artworkSiblings(key: string): string[] {
    const seed = this.optionsByFamily.get(key)!.filter(c => !this.suppressed(c.id) && this.isLive(c.id));
    const names = new Set(seed.map(c => c.name.toLowerCase().replace(/[^a-z0-9]/g, "")));
    const candidates = new Set([...names].flatMap(name => [...(this.familiesByName.get(name) ?? [])]));
    // A shared frozen reference is exact image identity even when catalog names
    // disagree (a reason to offer a choice, never to silently repair metadata).
    const exact = new Set<string>();
    for (const card of seed) {
      if (this.supplementApplies(card.id)) {
        // Same supplement entry = same source image.
        for (const id of this.supplement!.idsByRow[this.supplementRowById.get(card.id)!]) {
          if (!this.supplementApplies(id) || this.suppressed(id) || !this.familyById.has(id)) continue;
          const sibling = this.familyById.get(id)!;
          candidates.add(sibling); exact.add(sibling);
        }
        continue;
      }
      if (this.overrides.has(card.id)) continue;
      const row = this.rowById.get(card.id);
      if (row === undefined) continue;
      for (const id of this.activeIdsByRow[row]) {
        if (this.overrides.has(id) || this.supplementApplies(id) || this.suppressed(id) || !this.isLive(id)) continue;
        const sibling = this.familyById.get(id)!;
        candidates.add(sibling); exact.add(sibling);
      }
    }
    const vectorFor = (card: DevScanCatalogCard) => {
      if (this.suppressed(card.id) || !this.isLive(card.id)) return null;
      const override = this.overrides.get(card.id);
      if (override?.vector) return override.vector;
      if (this.supplementApplies(card.id)) {
        const row = this.supplementRowById.get(card.id)!;
        return this.supplement!.matrix.subarray(row * VECTOR_DIMENSIONS, (row + 1) * VECTOR_DIMENSIONS);
      }
      if (override) return null;
      const row = this.rowById.get(card.id);
      return row === undefined ? null : this.matrix.subarray(row * VECTOR_DIMENSIONS, (row + 1) * VECTOR_DIMENSIONS);
    };
    const vectors = seed.map(vectorFor).filter(v => v !== null);
    return [...candidates].filter(candidate => candidate === key || exact.has(candidate) || this.optionsByFamily.get(candidate)!.some(card => {
      const vector = vectorFor(card);
      if (!vector) return false;
      return vectors.some(reference => {
        let dot = 0;
        for (let i = 0; i < VECTOR_DIMENSIONS; i++) dot += reference![i] * vector[i];
        return dot >= 0.85;
      });
    }));
  }

  private referenceSync?: { ensureFresh(): Promise<void> };
  /** Reference freshness is verified per scan OUTSIDE the inference queue. */
  attachReferenceSync(sync: { ensureFresh(): Promise<void> }) { this.referenceSync = sync; }

  /** One active whole 3-crop request plus at most maxWaiting queued requests.
   * No disk, database, OCR, network, image upload, or photo retention inside the queue.
   */
  scan(buffer: Buffer): Promise<DevScanVisualResult> {
    if (!isDevScanVisualEnabled(this.env)) return Promise.reject(new Error('Development visual retrieval is disabled'));
    if (!buffer.length || buffer.length > 12 * 1024 * 1024) return Promise.reject(new Error('Visual image must be 1 byte–12 MB'));
    if (this.pending >= this.maxWaiting + 1) return Promise.reject(new Error('Development visual retrieval busy; retry shortly'));
    const started = performance.now();
    this.pending++;
    // A failed freshness check rejects this scan rather than ranking against
    // references that might be stale.
    const fresh = this.referenceSync ? this.referenceSync.ensureFresh() : Promise.resolve();
    const work = fresh.then(() => {
      const enqueued = performance.now();
      const job = this.tail.then(async () => {
        const ready = performance.now();
        const crops = [buffer, await devScanCenterCrop(buffer, 0.85), await devScanCenterCrop(buffer, 0.7)];
        const cropped = performance.now();
        const vectors: number[][] = [];
        // Sequential calls avoid filling the shared per-image inference scheduler.
        for (const crop of crops) vectors.push(await this.embed(crop));
        const embedded = performance.now();
        const ranked = this.rankVectors(vectors);
        const finished = performance.now();
        return {
          ...ranked,
          timings: {
            referenceMs: enqueued - started, queueMs: ready - enqueued, cropMs: cropped - ready,
            embeddingMs: embedded - cropped, searchMs: finished - embedded, totalMs: finished - started,
          },
        };
      });
      this.tail = job.catch(() => undefined);
      return job;
    });
    return work.finally(() => { this.pending--; });
  }

  /** Also permits deterministic offline parity tests with injected embeddings. */
  rankVectors(vectors: number[][]): Omit<DevScanVisualResult, 'timings'> {
    if (!isDevScanVisualEnabled(this.env)) throw new Error('Development visual retrieval is disabled');
    const scores = scoreDevScanRows(vectors, this.matrix, this.index.rows.length);
    const direct = new Map<number, number>();
    const bestByFamily = new Map<string, { score: number; id: number }>();
    this.activeIdsByRow.forEach((ids, r) => {
      for (const id of ids) {
        if (this.overrides.has(id) || this.supplementApplies(id) || this.suppressed(id) || !this.isLive(id)) continue;
        const score = scores[r], key = this.familyById.get(id)!;
        direct.set(id, score);
        const best = bestByFamily.get(key);
        if (!best || score > best.score || (score === best.score && id < best.id)) bestByFamily.set(key, { score, id });
      }
    });
    if (this.supplement) {
      const supplementScores = scoreDevScanRows(vectors, this.supplement.matrix, this.supplement.entries.length);
      this.supplement.idsByRow.forEach((ids, r) => {
        for (const id of ids) {
          const key = this.familyById.get(id);
          if (!key || !this.supplementApplies(id) || this.suppressed(id)) continue;
          const score = supplementScores[r];
          direct.set(id, score);
          const best = bestByFamily.get(key);
          if (!best || score > best.score || (score === best.score && id < best.id)) bestByFamily.set(key, { score, id });
        }
      });
    }
    // Shadow only: best-of-both score for cards whose live reference is a collector photo but which
    // also have a catalog vector (previous image in the frozen index or supplement). Never ranks.
    let bothRefBest: { id: number; score: number } | null = null;
    for (const [id, override] of this.overrides) {
      const key = this.familyById.get(id);
      if (!key || !override.vector || this.suppressed(id) || !this.isLive(id)) continue;
      const score = Math.fround(Math.max(...vectors.map(q => q.reduce((sum, value, i) => sum + value * override.vector![i], 0))));
      direct.set(id, score);
      const best = bestByFamily.get(key);
      if (!best || score > best.score || (score === best.score && id < best.id)) bestByFamily.set(key, { score, id });
      if (override.url.includes('/user_uploads/')) {
        const catalog = this.catalogVector(id);
        if (catalog) {
          const both = Math.max(score, Math.fround(Math.max(...vectors.map(q => { let t = 0; for (let i = 0; i < VECTOR_DIMENSIONS; i++) t += q[i] * catalog[i]; return t; }))));
          if (!bothRefBest || both > bothRefBest.score) bothRefBest = { id, score: both };
        }
      }
    }
    const rankedCardIds = [...direct.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
    // Start browse at the highest-ranked reference's year, not whichever set
    // has the most parallel rows in the top ten. This never selects a set.
    const hinted = this.cards.get(rankedCardIds[0]);
    const consumed = new Set<string>();
    const families: DevScanVisualFamily[] = [];
    for (const [familyKey, best] of [...bestByFamily.entries()].sort((a,b) => b[1].score-a[1].score || a[1].id-b[1].id)) {
        if (consumed.has(familyKey)) continue;
        const siblings = this.artworkSiblings(familyKey).filter(key => !consumed.has(key));
        siblings.forEach(key => consumed.add(key));
        const options = siblings.flatMap(key => this.optionsByFamily.get(key)!).filter(row => !this.suppressed(row.id) && this.isLive(row.id)).map((row): ScoredMatch => {
          const similarity = direct.get(row.id);
          return {
            cardId: row.id, name: row.name, cardNumber: row.cardNumber, setName: row.setName,
            setId: row.setId, mainSetId: row.mainSetId, mainSetName: row.mainSetName,
            subsetName: row.variation || (row.mainSetName && row.setName.startsWith(row.mainSetName + " - ")
              ? row.setName.slice(row.mainSetName.length + 3) : row.isInsertSubset ? row.setName : "Base"),
            year: row.setYear, imageUrl: this.overrides.get(row.id)?.url ?? this.liveUrl.get(row.id) ?? row.frontImageUrl,
            confidence: (similarity ?? best.score) * 100,
            confidenceLevel: (similarity ?? best.score) >= 0.65 ? 'medium' : 'low',
            imageSimilarity: similarity ?? best.score, familyKey,
            retrievalSource: similarity === undefined ? 'image-family' : 'image',
            matchReasons: [similarity === undefined
              ? 'Checklist-family alternative; artwork alone cannot resolve the variant'
              : 'Retrieved by catalog image similarity'],
          };
        }).sort((a, b) => b.imageSimilarity! - a.imageSimilarity! || a.cardId - b.cardId);
        families.push({ familyKey, score: best.score, representativeCardId: best.id, options });
        if (families.length === 5) break;
    }
    const scored = (families[0]?.options ?? []).filter(o => o.retrievalSource === 'image');
    const topId = rankedCardIds[0];
    const topScore = topId === undefined ? null : direct.get(topId)!;
    const topOverride = topId === undefined ? undefined : this.overrides.get(topId);
    const shadow: DevScanShadow = {
      v: 1,
      versionGap: scored.length > 1 ? +(scored[0].imageSimilarity! - scored[1].imageSimilarity!).toFixed(4) : null,
      versionCandidates: scored.filter(o => scored[0].imageSimilarity! - o.imageSimilarity! < DEV_SCAN_VERSION_GAP).length,
      versionAmbiguous: scored.length > 1 && scored[0].imageSimilarity! - scored[1].imageSimilarity! < DEV_SCAN_VERSION_GAP,
      topRef: topId === undefined ? null : topOverride?.vector
        ? (topOverride.url.includes('/user_uploads/') ? 'user-photo' : 'replacement')
        : this.supplementApplies(topId) ? 'supplement' : 'index',
      bothRefTopCardId: bothRefBest && topScore !== null && bothRefBest.id !== topId && bothRefBest.score > topScore ? bothRefBest.id : null,
    };
    return {
      families, matches: families.flatMap(family => family.options),
      rankedCardIds: rankedCardIds.slice(0, 100), shadow,
      browseHint: hinted?.setId ? { year: hinted.setYear, mainSetId: hinted.mainSetId ?? null, setId: hinted.setId, setName: hinted.mainSetName || hinted.setName } : undefined,
      topScore: families[0]?.score ?? null,
      margin: families.length > 1 ? families[0].score - families[1].score : null,
    };
  }
}

const SUPPLEMENT_ROWS = `SELECT c.id, c.front_image_url AS url,
    (c.archived_at IS NULL AND s.archived_at IS NULL AND s.is_active AND (m.id IS NULL OR (m.archived_at IS NULL AND m.is_active))) AS active
  FROM cards c JOIN card_sets s ON s.id = c.set_id LEFT JOIN main_sets m ON m.id = s.main_set_id
  WHERE c.id = ANY($1::int[])`;
const SUPPLEMENT_FINGERPRINT_SQL = `SELECT md5(coalesce(string_agg(t.id || '|' || coalesce(t.url, '') || '|' || t.active::text, ',' ORDER BY t.id), '')) AS fp
  FROM (${SUPPLEMENT_ROWS}) t`;
const SUPPLEMENT_LIST_SQL = SUPPLEMENT_ROWS;

let startup: Promise<DevScanVisualService> | undefined;
let service: DevScanVisualService | undefined;
export function getDevScanVisualService(): DevScanVisualService {
  if (!isDevScanVisualEnabled()) throw new Error('Development visual retrieval is disabled');
  if (!service) throw new Error('Development visual retrieval not initialized at startup');
  return service;
}

/** Exactly one DEV catalog read at startup, including no-image parallels.
 * The strict guard executes before any model/file/DB work.
 */
export async function initializeDevScanVisual(): Promise<DevScanVisualService | undefined> {
  if (!isDevScanVisualEnabled()) return undefined;
  startup ??= (async () => {
    const { initializeDevScanReferences } = await import("./devScanReferenceSave");
    await initializeDevScanReferences();
    const { db } = await import('../db');
    const { cards, cardSets, mainSets } = await import('../../shared/schema');
    const { eq, and, or, isNull } = await import('drizzle-orm');
    const { index, matrix } = await loadDevScanFrozenIndex();
    const catalog = await db.select({
      id: cards.id, name: cards.name, cardNumber: cards.cardNumber, setId: cards.setId, mainSetId: cardSets.mainSetId,
      frontImageUrl: cards.frontImageUrl, variation: cards.variation, isInsert: cards.isInsert,
      setName: cardSets.name, setYear: cardSets.year, mainSetName: mainSets.name,
      isInsertSubset: cardSets.isInsertSubset,
      active: and(isNull(cards.archivedAt), isNull(cardSets.archivedAt), eq(cardSets.isActive, true),
        or(isNull(mainSets.id), and(isNull(mainSets.archivedAt), eq(mainSets.isActive, true))))!,
    }).from(cards).innerJoin(cardSets, eq(cards.setId, cardSets.id))
      .leftJoin(mainSets, eq(cardSets.mainSetId, mainSets.id));
    const next = new DevScanVisualService(index, matrix, catalog as DevScanCatalogCard[]);
    next.setBadImages(readDevScanBadImages());
    const supplement = next.setSupplement(await loadDevScanSupplement());
    if (supplement.entries) console.log(`[scan] supplement loaded: ${supplement.entries} images, ${supplement.cards} cards (${next.supplementCoverage()} current; ${supplement.ignoredMissing} no longer in catalog)`);
    const { pool } = await import('../db');
    const { DevScanReferenceCache, postgresReferenceSource } = await import('./devScanReferenceCache');
    const references = new DevScanReferenceCache(postgresReferenceSource(pool),
      (id, url, vector) => next.setReferenceOverride(id, url, vector));
    next.attachReferenceSync(references);
    // Warm in the background: startup is not delayed, and the first scan waits
    // for (or retries) this load rather than ranking without references.
    references.ensureFresh().then(
      () => console.log(`[scan] references loaded: ${references.stats.size} in ${Math.round(references.stats.lastCheckMs ?? 0)}ms`),
      error => console.warn('[scan] reference preload failed; next scan retries:', error?.code ?? error?.message));
    // Background reconcile keeps admin bulk edits off the scan path. Never
    // touches the inference queue; failures surface on the next scan's check.
    setInterval(() => { references.ensureFresh().catch(() => undefined); }, 60_000).unref();
    // Supplement cards: re-check current image and live status in the background (never on the scan path), so
    // an image change or archive made while the server runs takes the card off its supplement entry.
    const supplementIds = next.supplementCardIds();
    if (supplementIds.length) {
      let fingerprint: string | null = null;
      let checking = false;
      setInterval(async () => {
        if (checking) return;
        checking = true;
        try {
          const fp = (await pool.query(SUPPLEMENT_FINGERPRINT_SQL, [supplementIds])).rows[0].fp;
          if (fp !== fingerprint) {
            next.updateSupplementCards((await pool.query(SUPPLEMENT_LIST_SQL, [supplementIds])).rows, supplementIds);
            fingerprint = fp;
          }
        } catch (error: any) {
          console.warn('[scan] supplement status check failed; retrying next minute:', error?.code ?? error?.message);
        } finally { checking = false; }
      }, 60_000).unref();
    }
    await preloadBundledCatalogVisualModel();
    service = next;
    return next;
  })();
  return startup;
}