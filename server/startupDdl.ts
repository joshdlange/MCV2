import type { SQL } from "drizzle-orm";

/**
 * Runs an idempotent startup schema statement without ever stalling the app.
 *
 * Even a no-op `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` (or `SET DEFAULT`)
 * takes an ACCESS EXCLUSIVE lock before PostgreSQL checks anything. If any
 * other connection is reading that table — e.g. a long catalog read left
 * behind by an instance that was replaced mid-publish — the ALTER waits, and
 * every later query on the table queues behind it. On 2026-12-02 this kept
 * production on the "Vault is Updating" screen for minutes.
 *
 * So: statements that are already satisfied are skipped by checking the
 * catalog first (no lock taken), and anything that still runs gets a short
 * lock_timeout. A lock timeout is logged and skipped; Publish applies real
 * schema changes before the app starts, so these are only safety nets.
 */
export async function runStartupDdl(query: SQL, lockTimeoutMs = 3000): Promise<void> {
  const { db, pool } = await import("./db");
  const { sql: text, params } = (db as any).dialect.sqlToQuery(query) as { sql: string; params: unknown[] };

  if (await alreadySatisfied(pool, text)) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL lock_timeout = ${Math.max(100, Math.floor(lockTimeoutMs))}`);
    await client.query(text, params);
    await client.query("COMMIT");
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => {});
    if (error?.code === "55P03") {
      console.warn(`[StartupDDL] Skipped (table busy, lock timeout): ${text.replace(/\s+/g, " ").slice(0, 120)}`);
      return;
    }
    throw error;
  } finally {
    client.release();
  }
}

const ident = (s: string) => s.replace(/"/g, "").split(".").pop()!.toLowerCase();

async function alreadySatisfied(pool: { query: (t: string, p?: unknown[]) => Promise<{ rows: any[] }> }, text: string): Promise<boolean> {
  const t = text.trim().replace(/\s+/g, " ");

  const index = /^CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?IF NOT EXISTS ("?[\w.]+"?)/i.exec(t);
  if (index) {
    const r = await pool.query("SELECT to_regclass($1) IS NOT NULL AS ok", [ident(index[1])]);
    return r.rows[0]?.ok === true;
  }

  const alter = /^ALTER TABLE (?:IF EXISTS )?("?[\w.]+"?) (.*)$/i.exec(t);
  if (!alter) return false;
  const table = ident(alter[1]);
  const clauses = alter[2].split(/,(?![^()]*\))/).map((c) => c.trim());
  const cols = await pool.query(
    "SELECT column_name, column_default FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1",
    [table],
  );
  if (cols.rows.length === 0) return false;
  const byName = new Map(cols.rows.map((r: any) => [String(r.column_name).toLowerCase(), r.column_default as string | null]));

  return clauses.every((clause) => {
    const add = /^ADD COLUMN IF NOT EXISTS ("?\w+"?)/i.exec(clause);
    if (add) return byName.has(ident(add[1]));
    const def = /^ALTER COLUMN ("?\w+"?) SET DEFAULT (.+)$/i.exec(clause);
    if (def) {
      const current = byName.get(ident(def[1]));
      return current != null && current.trim().toLowerCase() === def[2].trim().toLowerCase();
    }
    return false;
  });
}
