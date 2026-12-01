import os from "node:os";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

/**
 * Runs a scheduled background job so that at most one copy runs at a time,
 * across every Autoscale instance.
 *
 * - Cross-instance guard: a Postgres session advisory lock held on a dedicated
 *   connection for the whole run. If the process dies or the connection drops,
 *   Postgres releases the lock automatically, so an abandoned lock recovers
 *   without manual action.
 * - In-process guard: skips a second local start while the first is running.
 *   It is cleared in `finally` on every path (including connection failures),
 *   and after `staleAfterMs` it stops blocking; the database lock then decides
 *   whether the earlier run is really still active.
 * - The dedicated connection is always released. If unlocking fails it is
 *   destroyed instead of returned to the pool, which also ends the lock.
 * - Lock-loss detection: while the job runs, the lock connection is checked
 *   every `heartbeatMs`. If that connection errors or drops (which releases
 *   the lock), `ctx.signal` is aborted so the job can stop before another
 *   instance takes over. Long jobs should check `ctx.signal.aborted`.
 * - Never throws. Failures are logged with secret-free diagnostics.
 */
export interface ExclusiveJobContext {
  /** Aborted when the lock connection is lost; stop work promptly. */
  signal: AbortSignal;
}

export type ExclusiveJobOutcome<T> =
  | { status: "ran"; value: T; durationMs: number }
  | { status: "skipped"; reason: "already_running_here" | "running_elsewhere" }
  | { status: "failed"; stage: "connect" | "lock" | "run"; error: unknown; durationMs: number };

export interface ExclusiveJobOptions {
  pool: Pool;
  /** Advisory lock name (hashtext). Defaults to the job name. Keep stable across releases. */
  lockKey?: string;
  /** How long a local run may block another local start before the DB lock decides. */
  staleAfterMs: number;
  /** Lock-connection check interval. Default 60s. */
  heartbeatMs?: number;
  logger?: Pick<Console, "log" | "warn" | "error">;
}

const INSTANCE = `${os.hostname()}:${process.pid}`;
const localRuns = new Map<string, { token: string; startedAt: number }>();

const CONNECTION_ERROR_CODES = new Set([
  "ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "EAI_AGAIN",
  "57P01", "57P02", "57P03", "08000", "08001", "08003", "08004", "08006",
]);

/** True for errors that indicate a lost or unobtainable database connection. */
export function isConnectionError(error: unknown): boolean {
  const e = error as any;
  if (!e) return false;
  if (CONNECTION_ERROR_CODES.has(e.code)) return true;
  const message = String(e.message ?? "");
  return /timeout exceeded when trying to connect|Connection terminated|connection timeout|Client has encountered a connection error/i.test(message);
}

/** Secret-free description of a database error (never includes the connection string). */
export function describeDbError(error: unknown) {
  const e = error as any;
  const message = String(e?.message ?? e ?? "unknown error")
    .replace(/postgres(ql)?:\/\/\S+/gi, "[connection-string]")
    .slice(0, 300);
  return { name: e?.name, code: e?.code, errno: e?.errno, syscall: e?.syscall, message };
}

export function describePool(pool: Pool) {
  return { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
}

export async function runExclusiveJob<T>(
  name: string,
  work: (client: PoolClient, ctx: ExclusiveJobContext) => Promise<T>,
  options: ExclusiveJobOptions,
): Promise<ExclusiveJobOutcome<T>> {
  const { pool, staleAfterMs } = options;
  const log = options.logger ?? console;
  const lockKey = options.lockKey ?? name;
  const startedAt = Date.now();

  const previous = localRuns.get(name);
  if (previous) {
    const age = startedAt - previous.startedAt;
    if (age < staleAfterMs) {
      log.warn(`[Job:${name}] Previous run on this instance still active (${Math.round(age / 1000)}s) — skipping`);
      return { status: "skipped", reason: "already_running_here" };
    }
    log.warn(`[Job:${name}] Previous local run exceeded ${Math.round(staleAfterMs / 60000)} min; deferring to the database lock`);
  }
  const token = randomUUID();
  localRuns.set(name, { token, startedAt });

  let client: PoolClient | undefined;
  let locked = false;
  let stage: "connect" | "lock" | "run" = "connect";
  const lockWatch = new AbortController();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const onLost = (error?: unknown) => {
    if (lockWatch.signal.aborted) return;
    log.error(`[Job:${name}] Lock connection lost; signalling the job to stop`, {
      instance: INSTANCE, elapsedMs: Date.now() - startedAt, error: error ? describeDbError(error) : undefined,
    });
    lockWatch.abort();
  };
  try {
    try {
      client = await pool.connect();
    } catch (error) {
      log.error(`[Job:${name}] Could not open a database connection`, {
        instance: INSTANCE, waitedMs: Date.now() - startedAt, pool: describePool(pool),
        connectionError: isConnectionError(error), error: describeDbError(error),
      });
      return { status: "failed", stage, error, durationMs: Date.now() - startedAt };
    }

    stage = "lock";
    const result = await client.query("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [lockKey]);
    locked = Boolean(result.rows[0]?.locked);
    if (!locked) {
      log.log(`[Job:${name}] Another instance holds the job lock — skipping on this instance`);
      return { status: "skipped", reason: "running_elsewhere" };
    }

    stage = "run";
    const lockClient = client;
    lockClient.on("error", onLost);
    lockClient.on("end", onLost);
    heartbeat = setInterval(() => {
      lockClient.query("SELECT 1").catch(onLost);
    }, options.heartbeatMs ?? 60_000);
    heartbeat.unref?.();
    const value = await work(client, { signal: lockWatch.signal });
    return { status: "ran", value, durationMs: Date.now() - startedAt };
  } catch (error) {
    log.error(`[Job:${name}] Run failed during ${stage}`, {
      instance: INSTANCE, elapsedMs: Date.now() - startedAt, pool: describePool(pool),
      connectionError: isConnectionError(error), error: describeDbError(error),
    });
    return { status: "failed", stage, error, durationMs: Date.now() - startedAt };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (client) {
      client.off?.("error", onLost);
      client.off?.("end", onLost);
      let destroy = lockWatch.signal.aborted;
      if (locked && !destroy) {
        try {
          await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lockKey]);
        } catch (error) {
          destroy = true; // closing the session releases the lock
          log.error(`[Job:${name}] Unlock failed; discarding connection to release the lock`, describeDbError(error));
        }
      }
      try {
        client.release(destroy ? true : undefined);
      } catch (error) {
        log.error(`[Job:${name}] Connection release failed`, describeDbError(error));
      }
    }
    if (localRuns.get(name)?.token === token) localRuns.delete(name);
  }
}

/** Test helper: forget local run markers. */
export function __resetExclusiveJobsForTests() {
  localRuns.clear();
}
