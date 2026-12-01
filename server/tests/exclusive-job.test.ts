import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { runExclusiveJob, isConnectionError, describeDbError, __resetExclusiveJobsForTests } from "../jobs/exclusiveJob";

const quiet = { log() {}, warn() {}, error() {} };
beforeEach(() => __resetExclusiveJobsForTests());

function fakePool(opts: { connectError?: Error; lockGranted?: boolean; unlockError?: Error } = {}) {
  const state = { connects: 0, releases: [] as Array<boolean | undefined>, unlocks: 0 };
  const client = {
    async query(sql: string) {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: opts.lockGranted ?? true }] };
      if (sql.includes("pg_advisory_unlock")) {
        state.unlocks++;
        if (opts.unlockError) throw opts.unlockError;
        return { rows: [{ pg_advisory_unlock: true }] };
      }
      return { rows: [] };
    },
    release(destroy?: boolean) { state.releases.push(destroy); },
    on() {}, off() {},
  };
  const pool = {
    totalCount: 3, idleCount: 1, waitingCount: 0,
    async connect() {
      state.connects++;
      if (opts.connectError) throw opts.connectError;
      return client;
    },
  };
  return { pool: pool as any, state };
}

test("normal run unlocks and releases the connection", async () => {
  const { pool, state } = fakePool();
  const out = await runExclusiveJob("t-normal", async () => 42, { pool, staleAfterMs: 60_000, logger: quiet });
  assert.equal(out.status, "ran");
  assert.equal(out.status === "ran" && out.value, 42);
  assert.equal(state.unlocks, 1);
  assert.deepEqual(state.releases, [undefined]);
});

test("connection-establishment failure never leaves a running flag; next run proceeds", async () => {
  const timeout = Object.assign(new Error("timeout exceeded when trying to connect"), {});
  const failing = fakePool({ connectError: timeout });
  const out = await runExclusiveJob("t-connect", async () => 1, { pool: failing.pool, staleAfterMs: 60_000, logger: quiet });
  assert.equal(out.status, "failed");
  assert.equal(out.status === "failed" && out.stage, "connect");
  assert.ok(isConnectionError(timeout));
  const healthy = fakePool();
  const next = await runExclusiveJob("t-connect", async () => 2, { pool: healthy.pool, staleAfterMs: 60_000, logger: quiet });
  assert.equal(next.status, "ran", "subsequent scheduled run recovers");
});

test("worker exception unlocks, releases and does not block the next run", async () => {
  const { pool, state } = fakePool();
  const out = await runExclusiveJob("t-throw", async () => { throw new Error("boom"); },
    { pool, staleAfterMs: 60_000, logger: quiet });
  assert.equal(out.status, "failed");
  assert.equal(out.status === "failed" && out.stage, "run");
  assert.equal(state.unlocks, 1);
  assert.deepEqual(state.releases, [undefined]);
  const next = await runExclusiveJob("t-throw", async () => "ok", { pool, staleAfterMs: 60_000, logger: quiet });
  assert.equal(next.status, "ran");
});

test("failed unlock destroys the connection so the session lock cannot leak", async () => {
  const { pool, state } = fakePool({ unlockError: new Error("Connection terminated") });
  const out = await runExclusiveJob("t-unlock", async () => 1, { pool, staleAfterMs: 60_000, logger: quiet });
  assert.equal(out.status, "ran");
  assert.deepEqual(state.releases, [true]);
});

test("lock held elsewhere: skipped without running work, connection released", async () => {
  const { pool, state } = fakePool({ lockGranted: false });
  let ran = false;
  const out = await runExclusiveJob("t-elsewhere", async () => { ran = true; }, { pool, staleAfterMs: 60_000, logger: quiet });
  assert.deepEqual(out, { status: "skipped", reason: "running_elsewhere" });
  assert.equal(ran, false);
  assert.equal(state.unlocks, 0);
  assert.deepEqual(state.releases, [undefined]);
});

test("overlapping local executions: second is skipped while first is active", async () => {
  const { pool } = fakePool();
  let release!: () => void;
  const first = runExclusiveJob("t-overlap", () => new Promise<void>(r => { release = r; }),
    { pool, staleAfterMs: 60_000, logger: quiet });
  await new Promise(r => setImmediate(r));
  const second = await runExclusiveJob("t-overlap", async () => 1, { pool, staleAfterMs: 60_000, logger: quiet });
  assert.deepEqual(second, { status: "skipped", reason: "already_running_here" });
  release();
  assert.equal((await first).status, "ran");
  assert.equal((await runExclusiveJob("t-overlap", async () => 1, { pool, staleAfterMs: 60_000, logger: quiet })).status, "ran");
});

test("stale local marker defers to the database lock", async () => {
  const { pool } = fakePool();
  const hung = runExclusiveJob("t-stale", () => new Promise<void>(() => {}), { pool, staleAfterMs: 1, logger: quiet });
  void hung;
  await new Promise(r => setTimeout(r, 5));
  const out = await runExclusiveJob("t-stale", async () => "recovered", { pool, staleAfterMs: 1, logger: quiet });
  assert.equal(out.status, "ran");
});

test("error descriptions never include connection strings", () => {
  const d = describeDbError(new Error("failed for postgres://user:pw@host/db"));
  assert.ok(!d.message.includes("pw@"));
});

test("multiple instances share one Postgres lock; abandoned locks recover (real database)",
  { skip: process.env.NODE_ENV !== "development" }, async () => {
  const instanceA = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const instanceB = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const lockKey = `exclusive-job-test-${process.pid}-${Date.now()}`;
  try {
    let release!: () => void;
    const a = runExclusiveJob("inst-a", () => new Promise<void>(r => { release = r; }),
      { pool: instanceA, lockKey, staleAfterMs: 60_000, logger: quiet });
    await new Promise(r => setTimeout(r, 200));
    let bRan = false;
    const b = await runExclusiveJob("inst-b", async () => { bRan = true; },
      { pool: instanceB, lockKey, staleAfterMs: 60_000, logger: quiet });
    assert.deepEqual(b, { status: "skipped", reason: "running_elsewhere" });
    assert.equal(bRan, false, "genuinely active run is not interrupted or duplicated");
    release();
    assert.equal((await a).status, "ran");
    assert.equal(instanceA.totalCount - instanceA.idleCount, 0, "connection returned to pool");
    const after = await runExclusiveJob("inst-b", async () => "next", { pool: instanceB, lockKey, staleAfterMs: 60_000, logger: quiet });
    assert.equal(after.status, "ran", "next scheduled run on another instance proceeds");

    // Abandoned lock: an instance dies while holding the lock (session ends).
    const dying = await instanceA.connect();
    await dying.query("SELECT pg_advisory_lock(hashtext($1))", [lockKey]);
    const blocked = await runExclusiveJob("inst-b", async () => 1, { pool: instanceB, lockKey, staleAfterMs: 60_000, logger: quiet });
    assert.equal(blocked.status, "skipped");
    dying.release(true); // connection closed, as on a crashed instance
    await new Promise(r => setTimeout(r, 200));
    const recovered = await runExclusiveJob("inst-b", async () => 1, { pool: instanceB, lockKey, staleAfterMs: 60_000, logger: quiet });
    assert.equal(recovered.status, "ran", "abandoned lock is released by Postgres automatically");
  } finally {
    await instanceA.end(); await instanceB.end();
  }
});

test("same-instance stale marker cannot start a second copy while the first still holds the lock (real database)",
  { skip: process.env.NODE_ENV !== "development" }, async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  const lockKey = `exclusive-job-stale-${process.pid}-${Date.now()}`;
  try {
    let release!: () => void;
    const first = runExclusiveJob("stale-real", () => new Promise<void>(r => { release = r; }),
      { pool, lockKey, staleAfterMs: 50, logger: quiet });
    await new Promise(r => setTimeout(r, 300)); // local marker now "stale"
    let secondRan = false;
    const second = await runExclusiveJob("stale-real", async () => { secondRan = true; },
      { pool, lockKey, staleAfterMs: 50, logger: quiet });
    assert.deepEqual(second, { status: "skipped", reason: "running_elsewhere" });
    assert.equal(secondRan, false, "marker expiry never allows concurrent execution");
    release();
    assert.equal((await first).status, "ran");
    assert.equal(pool.totalCount - pool.idleCount, 0, "only the lock connection was held, and it was returned");
  } finally { await pool.end(); }
});

test("lock connection lost mid-run aborts the job signal and lets the next run proceed (real database)",
  { skip: process.env.NODE_ENV !== "development" }, async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  const killer = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  pool.on("error", () => {}); // terminated idle/active clients emit errors on the pool
  const lockKey = `exclusive-job-lost-${process.pid}-${Date.now()}`;
  try {
    let pid = 0;
    let stoppedBecauseAborted = false;
    const run = runExclusiveJob("lost-real", async (client, ctx) => {
      pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      for (let i = 0; i < 100; i++) {
        if (ctx.signal.aborted) { stoppedBecauseAborted = true; return "stopped"; }
        await new Promise(r => setTimeout(r, 50));
      }
      return "finished";
    }, { pool, lockKey, staleAfterMs: 60_000, heartbeatMs: 100, logger: quiet });
    await new Promise(r => setTimeout(r, 300));
    await killer.query("SELECT pg_terminate_backend($1)", [pid]);
    const outcome = await run;
    assert.equal(stoppedBecauseAborted, true, "job told to stop when its lock was lost");
    assert.equal(outcome.status, "ran");
    const next = await runExclusiveJob("lost-real", async () => "next", { pool, lockKey, staleAfterMs: 60_000, logger: quiet });
    assert.equal(next.status, "ran", "lock was released with the lost session; next run proceeds");
  } finally { await pool.end(); await killer.end(); }
});
