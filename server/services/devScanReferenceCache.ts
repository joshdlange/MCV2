import { MODEL_VERSION, VECTOR_DIMENSIONS } from "./catalogVisualModel";

/**
 * In-memory mirror of dev_scan_reference_overrides for the visual scanner.
 *
 * Before: every scan re-read every reference embedding (≈61 MB JSON at 7.5k rows)
 * inside the serialized scan queue. Now each scan runs one small verification
 * query (a hash over every reference's card ID, timestamp, the card's CURRENT
 * image URL and validity) OUTSIDE the queue, and only changed rows' embeddings
 * are fetched. Semantics match the old per-scan read exactly:
 *   - a reference whose stored URL or model no longer matches the card is
 *     applied with a null vector (masks the card's frozen vector), and
 *   - a reference that disappears (its card was deleted) is masked. The old
 *     read kept serving the deleted card's last vector; masking is the fix.
 * Any verification/fetch failure rejects the caller; nothing stale is served
 * as if it were current.
 */
export interface ReferenceMeta { card_id: number; image_url: string; stamp: string; valid: boolean }
export interface ReferenceSnapshot {
  fingerprint(): Promise<string>;
  list(): Promise<ReferenceMeta[]>;
  embeddings(cardIds: number[]): Promise<Map<number, number[]>>;
}
export interface ReferenceSource {
  /** One statement, no transaction: the common "nothing changed" path. */
  fingerprint(): Promise<string>;
  /** Runs fn against one consistent read-only snapshot of the table. */
  snapshot<T>(fn: (s: ReferenceSnapshot) => Promise<T>): Promise<T>;
}
export type ApplyReference = (cardId: number, url: string, vector: number[] | null) => void;
export interface ReferenceSyncStats {
  fullLoads: number; checks: number; unchanged: number; rowsApplied: number;
  embeddingsFetched: number; failures: number; lastCheckMs: number | null; size: number;
}

/** Hard ceiling (≈3.3 KB/row as JS number arrays → ≈200 MB). Today: ≈7.5k rows. */
export const MAX_REFERENCE_ROWS = 60_000;

function assertVector(cardId: number, vector: unknown): asserts vector is number[] {
  if (!Array.isArray(vector) || vector.length !== VECTOR_DIMENSIONS
      || vector.some(v => typeof v !== "number" || !Number.isFinite(v))
      || Math.abs(Math.sqrt(vector.reduce((n: number, v: number) => n + v * v, 0)) - 1) > 0.001) {
    throw new Error(`Invalid replacement visual vector for card ${cardId}`);
  }
}

export class DevScanReferenceCache {
  private fingerprint: string | null = null;
  private readonly meta = new Map<number, ReferenceMeta>();
  private running: Promise<void> | null = null;
  private next: Promise<void> | null = null;
  readonly stats: ReferenceSyncStats = {
    fullLoads: 0, checks: 0, unchanged: 0, rowsApplied: 0, embeddingsFetched: 0, failures: 0, lastCheckMs: null, size: 0,
  };

  constructor(private readonly source: ReferenceSource, private readonly apply: ApplyReference) {}

  /**
   * Resolves once the cache reflects a snapshot taken AFTER this call began.
   * Concurrent callers share at most one follow-up check, so a burst of scans
   * costs two small queries, not one per scan.
   */
  ensureFresh(): Promise<void> {
    if (!this.running) return this.start();
    this.next ??= this.running.catch(() => undefined).then(() => { this.next = null; return this.start(); });
    return this.next;
  }

  private start(): Promise<void> {
    const run = this.sync().finally(() => { if (this.running === run) this.running = null; });
    this.running = run;
    return run;
  }

  private async sync(): Promise<void> {
    const started = performance.now();
    this.stats.checks++;
    try {
      if (this.fingerprint !== null && await this.source.fingerprint() === this.fingerprint) {
        this.stats.unchanged++;
        return;
      }
      // Every await happens before any state is touched; changes are applied
      // in one synchronous pass so a scan never ranks against a half update.
      const plan = await this.source.snapshot(async s => {
        const fingerprint = await s.fingerprint();
        if (fingerprint === this.fingerprint) return null;
        const rows = await s.list();
        if (rows.length > MAX_REFERENCE_ROWS) {
          throw new Error(`Scan references (${rows.length}) exceed the in-memory ceiling ${MAX_REFERENCE_ROWS}`);
        }
        const seen = new Set<number>();
        const changed: ReferenceMeta[] = [];
        for (const row of rows) {
          seen.add(row.card_id);
          const old = this.meta.get(row.card_id);
          if (!old || old.stamp !== row.stamp || old.image_url !== row.image_url || old.valid !== row.valid) changed.push(row);
        }
        const removed = [...this.meta.keys()].filter(id => !seen.has(id));
        const need = changed.filter(r => r.valid).map(r => r.card_id);
        const vectors = need.length ? await s.embeddings(need) : new Map<number, number[]>();
        for (const id of need) {
          if (!vectors.has(id)) throw new Error(`Scan reference ${id} changed during refresh`);
          assertVector(id, vectors.get(id));
        }
        return { fingerprint, changed, removed, vectors, full: this.fingerprint === null };
      });
      if (!plan) { this.stats.unchanged++; return; }
      for (const row of plan.changed) {
        this.apply(row.card_id, row.image_url, row.valid ? plan.vectors.get(row.card_id)! : null);
        this.meta.set(row.card_id, row);
      }
      for (const id of plan.removed) {
        // Rows only vanish when the card is deleted: keep the card out of results.
        this.apply(id, "", null);
        this.meta.delete(id);
      }
      this.fingerprint = plan.fingerprint;
      if (plan.full) this.stats.fullLoads++;
      this.stats.rowsApplied += plan.changed.length + plan.removed.length;
      this.stats.embeddingsFetched += plan.vectors.size;
      this.stats.size = this.meta.size;
    } catch (error) {
      this.stats.failures++;
      throw error;
    } finally {
      this.stats.lastCheckMs = performance.now() - started;
    }
  }
}

const VALID = `coalesce(r.image_url = c.front_image_url AND r.model_version = $1, false)`;
const FINGERPRINT_SQL = `SELECT md5(coalesce(string_agg(
    r.card_id || '|' || r.updated_at::text || '|' || coalesce(c.front_image_url, '') || '|' || ${VALID}::text,
    ',' ORDER BY r.card_id), '')) AS fp
  FROM dev_scan_reference_overrides r JOIN cards c ON c.id = r.card_id`;
const LIST_SQL = `SELECT r.card_id, coalesce(c.front_image_url, '') AS image_url, r.updated_at::text AS stamp, ${VALID} AS valid
  FROM dev_scan_reference_overrides r JOIN cards c ON c.id = r.card_id`;
const EMBEDDINGS_SQL = `SELECT r.card_id, r.embedding FROM dev_scan_reference_overrides r JOIN cards c ON c.id = r.card_id
  WHERE r.card_id = ANY($2::int[]) AND ${VALID}`;

type Queryable = { query(text: string, values?: unknown[]): Promise<{ rows: any[] }>; connect(): Promise<{ query(text: string, values?: unknown[]): Promise<{ rows: any[] }>; release(): void }> };

export function postgresReferenceSource(pool: Queryable, model = MODEL_VERSION): ReferenceSource {
  return {
    async fingerprint() { return (await pool.query(FINGERPRINT_SQL, [model])).rows[0].fp; },
    async snapshot(fn) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const result = await fn({
          async fingerprint() { return (await client.query(FINGERPRINT_SQL, [model])).rows[0].fp; },
          async list() { return (await client.query(LIST_SQL, [model])).rows; },
          async embeddings(ids) {
            const rows = (await client.query(EMBEDDINGS_SQL, [model, ids])).rows;
            return new Map(rows.map(r => [r.card_id, r.embedding]));
          },
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => { broken = true; });
        throw error;
      } finally {
        // Discard a connection whose rollback failed instead of returning it to the pool.
        (client.release as (destroy?: boolean) => void)(broken || undefined);
      }
    },
  };
}
