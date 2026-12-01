import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import pg from "pg";
import type { AddressInfo } from "node:net";
import { drizzle } from "drizzle-orm/node-postgres";
import { registerPcBinderSubsetRoutes } from "../pcBinderSubsetRoutes";

// Users: 1 = SUPER_HERO collector, 2 = another SUPER_HERO, 3 = Side Kick.
// The access check mirrors requirePcBinderAccess in routes.ts.
const PLANS: Record<string, { id: number; plan: string; isAdmin: boolean }> = {
  hero: { id: 1, plan: "SUPER_HERO", isAdmin: false },
  other: { id: 2, plan: "SUPER_HERO", isAdmin: false },
  sidekick: { id: 3, plan: "SIDE_KICK", isAdmin: false },
};

const DDL = `
  CREATE TABLE users(id integer PRIMARY KEY, plan text);
  CREATE TABLE main_sets(id integer PRIMARY KEY, name text NOT NULL);
  CREATE TABLE card_sets(id integer PRIMARY KEY, name text NOT NULL, year integer, main_set_id integer,
    is_active boolean NOT NULL DEFAULT true, archived_at timestamptz);
  CREATE TABLE cards(id integer PRIMARY KEY, set_id integer NOT NULL REFERENCES card_sets(id), name text,
    card_number text, archived_at timestamptz);
  CREATE TABLE user_collections(id serial PRIMARY KEY, user_id integer, card_id integer, quantity integer,
    condition text, purchase_price numeric);
  CREATE TABLE user_wishlists(id serial PRIMARY KEY, user_id integer, card_id integer);
  CREATE TABLE xp_events(id serial PRIMARY KEY, user_id integer, card_id integer);
  CREATE TABLE pc_binders(id serial PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id), name text NOT NULL);
  CREATE TABLE pc_binder_cards(id serial PRIMARY KEY, binder_id integer NOT NULL REFERENCES pc_binders(id) ON DELETE CASCADE,
    card_id integer NOT NULL REFERENCES cards(id), added_at timestamp NOT NULL DEFAULT now());
  CREATE UNIQUE INDEX pc_binder_cards_binder_card_idx ON pc_binder_cards(binder_id, card_id);
`;

test("PC Binder subset additions (isolated PostgreSQL schema)", { skip: process.env.NODE_ENV !== "development" }, async (t) => {
  const schema = `pc_subset_${process.pid}_${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}`, max: 5 });
  const db = drizzle(pool);
  const app = express();
  app.use(express.json());
  registerPcBinderSubsetRoutes(app, {
    authenticate: (req: any, res, next) => {
      const who = req.headers.authorization?.replace("Bearer ", "");
      if (!who || !PLANS[who]) return res.status(401).json({ message: "No authorization token provided" });
      req.user = PLANS[who];
      next();
    },
    requireAccess: (req: any, res, next) => {
      if (req.user?.plan === "SUPER_HERO" || req.user?.isAdmin) return next();
      return res.status(403).json({ code: "SUPER_HERO_REQUIRED", message: "PC Binders are a Super Hero feature." });
    },
    db,
  });
  const server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (who: string | null, method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${who}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  const q = async (text: string, params: any[] = []) => (await pool.query(text, params)).rows;
  const preview = (who: string, setId: any, binderId?: any) =>
    call(who, "GET", `/api/pc-binders/subset-preview?setId=${setId}${binderId !== undefined ? `&binderId=${binderId}` : ""}`);
  const add = (who: string, binderId: any, setId: any, mode: any = "all") =>
    call(who, "POST", `/api/pc-binders/${binderId}/cards/subset`, { setId, mode });

  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await pool.query(DDL);
    await pool.query(`
      INSERT INTO users VALUES (1,'SUPER_HERO'),(2,'SUPER_HERO'),(3,'SIDE_KICK');
      INSERT INTO main_sets VALUES (1,'2023 Flair Marvel');
      INSERT INTO card_sets(id,name,year,main_set_id,is_active,archived_at) VALUES
        (10,'2023 Flair Marvel - Ten',2023,1,true,null),
        (100,'2023 Flair Marvel - Hundred',2023,1,true,null),
        (500,'2023 Flair Marvel - Five Hundred',2023,1,true,null),
        (900,'2023 Flair Marvel - Big',2023,1,true,null),
        (20,'2023 Flair Marvel - Empty',2023,1,true,null),
        (30,'2023 Flair Marvel - Retired',2023,1,false,null),
        (40,'2023 Flair Marvel - Archived',2023,1,true,now()),
        (50,'2023 Flair Marvel - Order',2023,1,true,null);
      -- 10-card subset plus 2 archived cards that must be excluded
      INSERT INTO cards SELECT 1000+g, 10, 'Ten '||g, g::text, null FROM generate_series(1,10) g;
      INSERT INTO cards SELECT 1100+g, 10, 'Gone '||g, (20+g)::text, now() FROM generate_series(1,2) g;
      INSERT INTO cards SELECT 2000+g, 100, 'Hundred '||g, g::text, null FROM generate_series(1,100) g;
      INSERT INTO cards SELECT 5000+g, 500, 'FiveH '||g, g::text, null FROM generate_series(1,500) g;
      INSERT INTO cards SELECT 9000+g, 900, 'Big '||g, g::text, null FROM generate_series(1,800) g;
      INSERT INTO cards SELECT 3000+g, 30, 'Retired '||g, g::text, null FROM generate_series(1,3) g;
      INSERT INTO cards SELECT 4000+g, 40, 'Archived '||g, g::text, null FROM generate_series(1,3) g;
      -- Deliberately inserted out of order to check checklist ordering
      INSERT INTO cards VALUES (6001,50,'a','AU-24',null),(6002,50,'b','11',null),(6003,50,'c','AU-3',null),
        (6004,50,'d','2',null),(6005,50,'e','1',null);
      -- Collector 1 owns cards 1-6 of the 10-card subset and 67 of the 100
      INSERT INTO user_collections(user_id,card_id,quantity,condition,purchase_price)
        SELECT 1, 1000+g, 2, 'Near Mint', 4.5 FROM generate_series(1,6) g;
      INSERT INTO user_collections(user_id,card_id,quantity,condition,purchase_price)
        SELECT 1, 2000+g, 1, 'Mint', null FROM generate_series(1,67) g;
      INSERT INTO user_collections(user_id,card_id,quantity) VALUES (1,1101,1); -- owns an archived card
      INSERT INTO user_collections(user_id,card_id,quantity) SELECT 2, 2000+g, 1 FROM generate_series(1,100) g;
      INSERT INTO user_wishlists(user_id,card_id) VALUES (1,1009),(1,2090);
      INSERT INTO xp_events(user_id,card_id) VALUES (1,1001);
      INSERT INTO pc_binders(id,user_id,name) VALUES (1,1,'My Masterpieces Binder'),(2,2,'Someone Else'),
        (3,1,'Owned Only'),(4,1,'Missing Only'),(5,1,'Nearly Full'),(6,1,'Big'),(7,1,'Order'),(8,1,'Retry'),(9,1,'Concurrent');
      -- Binder 1 already holds 3 of the 10-card subset (one owned, two missing)
      INSERT INTO pc_binder_cards(binder_id,card_id) VALUES (1,1001),(1,1008),(1,1009);
      -- Binder 5 already holds 450 unrelated cards
      INSERT INTO pc_binder_cards(binder_id,card_id) SELECT 5, 9000+g FROM generate_series(1,450) g;
    `);
    const integrity = async () => JSON.stringify(await q(`SELECT
      (SELECT json_agg(t ORDER BY id) FROM user_collections t) AS collections,
      (SELECT json_agg(t ORDER BY id) FROM user_wishlists t) AS wishlists,
      (SELECT json_agg(t ORDER BY id) FROM xp_events t) AS xp`));
    const before = await integrity();
    const binderCount = async (id: number) => Number((await q("SELECT count(*) FROM pc_binder_cards WHERE binder_id=$1", [id]))[0].count);

    await t.test("access: sign-in required, Side Kick blocked, other collectors' binders hidden, bad input rejected", async () => {
      assert.equal((await call(null, "GET", "/api/pc-binders/subset-preview?setId=10")).status, 401);
      const sk = await add("sidekick", 1, 10);
      assert.equal(sk.status, 403);
      assert.equal(sk.body.code, "SUPER_HERO_REQUIRED");
      assert.equal((await preview("sidekick", 10)).status, 403);
      assert.equal((await add("other", 1, 10)).status, 404, "cannot add to someone else's binder");
      assert.equal((await preview("other", 10, 1)).status, 404, "cannot preview someone else's binder");
      assert.equal((await add("hero", 2, 10)).status, 404);
      for (const bad of ["abc", "0", "-1", "1.5", "99999999999"]) {
        assert.equal((await add("hero", bad, 10)).status, 400, `binder ${bad}`);
        assert.equal((await add("hero", 1, bad)).status, 400, `subset ${bad}`);
        assert.equal((await preview("hero", bad)).status, 400);
      }
      assert.equal((await add("hero", 999, 10)).status, 404, "unknown binder");
      assert.equal((await add("hero", 1, 7777)).status, 404, "unknown subset");
      assert.equal((await add("hero", 1, 30)).status, 404, "inactive subset");
      assert.equal((await add("hero", 1, 40)).status, 404, "archived subset");
      assert.equal((await add("hero", 1, 10, "everything")).status, 400, "invalid mode");
      assert.equal((await add("hero", 1, 10, ["all"])).status, 400, "invalid mode type");
      assert.equal(await binderCount(1), 3, "rejected requests changed nothing");
      assert.equal(await binderCount(2), 0);
    });

    await t.test("preview counts come from catalog, ownership and binder records", async () => {
      const noBinder = await preview("hero", 10);
      assert.equal(noBinder.status, 200);
      assert.deepEqual(
        { eligible: noBinder.body.eligible, owned: noBinder.body.owned, missing: noBinder.body.missing, binder: noBinder.body.binder },
        { eligible: 10, owned: 6, missing: 4, binder: null },
        "archived cards (even owned ones) excluded",
      );
      assert.equal(noBinder.body.subset.mainSetName, "2023 Flair Marvel");
      assert.equal(noBinder.body.subset.year, 2023);
      const p = await preview("hero", 10, 1);
      assert.equal(p.body.binder.name, "My Masterpieces Binder");
      assert.deepEqual(p.body.binder.modes.all, { eligible: 10, alreadyInBinder: 3, toAdd: 7, willAdd: 7, overCapacity: 0 });
      assert.deepEqual(p.body.binder.modes.owned, { eligible: 6, alreadyInBinder: 1, toAdd: 5, willAdd: 5, overCapacity: 0 });
      assert.deepEqual(p.body.binder.modes.missing, { eligible: 4, alreadyInBinder: 2, toAdd: 2, willAdd: 2, overCapacity: 0 });
      const hundred = await preview("hero", 100);
      assert.deepEqual([hundred.body.eligible, hundred.body.owned, hundred.body.missing], [100, 67, 33]);
      const empty = await preview("hero", 20, 1);
      assert.equal(empty.status, 200);
      assert.equal(empty.body.eligible, 0);
      assert.equal(empty.body.binder.modes.all.willAdd, 0);
    });

    await t.test("entire subset: adds owned and unowned, skips existing, repeats are no-ops", async () => {
      const r = await add("hero", 1, 10, "all");
      assert.equal(r.status, 200);
      assert.deepEqual(
        { added: r.body.added, skipped: r.body.skipped, eligible: r.body.eligible, overCapacity: r.body.overCapacity, name: r.body.binderName },
        { added: 7, skipped: 3, eligible: 10, overCapacity: 0, name: "My Masterpieces Binder" },
      );
      const ids = (await q("SELECT card_id FROM pc_binder_cards WHERE binder_id=1 ORDER BY card_id")).map(r => r.card_id);
      assert.deepEqual(ids, Array.from({ length: 10 }, (_, i) => 1001 + i), "every eligible card once, no archived cards");
      const again = await add("hero", 1, 10, "all");
      assert.deepEqual([again.body.added, again.body.skipped], [0, 10], "fully duplicated subset handled");
      assert.equal(await binderCount(1), 10);
    });

    await t.test("owned-only and missing-only pick the right cards", async () => {
      const owned = await add("hero", 3, 100, "owned");
      assert.deepEqual([owned.body.added, owned.body.skipped], [67, 0]);
      const ownedIds = (await q("SELECT card_id FROM pc_binder_cards WHERE binder_id=3 ORDER BY card_id")).map(r => r.card_id);
      assert.deepEqual(ownedIds, Array.from({ length: 67 }, (_, i) => 2001 + i));
      const missing = await add("hero", 4, 100, "missing");
      assert.equal(missing.body.added, 33);
      const missingIds = (await q("SELECT card_id FROM pc_binder_cards WHERE binder_id=4 ORDER BY card_id")).map(r => r.card_id);
      assert.deepEqual(missingIds, Array.from({ length: 33 }, (_, i) => 2068 + i));
      // Ownership is per collector: collector 2 owns all 100.
      const other = await preview("other", 100, 2);
      assert.deepEqual([other.body.owned, other.body.binder.modes.missing.eligible], [100, 0]);
    });

    await t.test("new cards follow the subset's checklist order in the binder", async () => {
      await add("hero", 7, 50, "all");
      const order = (await q(`SELECT c.card_number FROM pc_binder_cards b JOIN cards c ON c.id=b.card_id
        WHERE b.binder_id=7 ORDER BY b.added_at, b.id`)).map(r => r.card_number);
      assert.deepEqual(order, ["1", "2", "11", "AU-3", "AU-24"]);
    });

    await t.test("500-card binder limit: preview and add agree, the rest is reported", async () => {
      const p = await preview("hero", 100, 5);
      assert.deepEqual(p.body.binder.modes.all, { eligible: 100, alreadyInBinder: 0, toAdd: 100, willAdd: 50, overCapacity: 50 });
      const r = await add("hero", 5, 100, "all");
      assert.deepEqual([r.body.added, r.body.overCapacity], [50, 50]);
      assert.equal(await binderCount(5), 500);
      const full = await add("hero", 5, 10, "all");
      assert.deepEqual([full.body.added, full.body.overCapacity], [0, 10]);
      assert.equal(await binderCount(5), 500);
    });

    await t.test("concurrent requests for the same binder never duplicate or overfill", async () => {
      const results = await Promise.all([
        ...Array.from({ length: 6 }, () => add("hero", 9, 500, "all")),
        add("hero", 9, 100, "all"),
        add("hero", 9, 10, "missing"),
      ]);
      assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => r.status)));
      const total = results.reduce((n, r) => n + r.body.added, 0);
      const rows = await binderCount(9);
      assert.equal(rows, total, "reported added counts match stored rows");
      assert.ok(rows <= 500);
      const dupes = await q("SELECT card_id FROM pc_binder_cards WHERE binder_id=9 GROUP BY card_id HAVING count(*)>1");
      assert.deepEqual(dupes, []);
      assert.equal(results.slice(0, 6).filter(r => r.body.added === 500).length, 1, "exactly one 500-card add succeeded");
    });

    await t.test("a failed add changes nothing and can be retried safely", async () => {
      await pool.query(`CREATE FUNCTION fail_once() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'simulated outage'; END $$ LANGUAGE plpgsql;
        CREATE TRIGGER fail_insert BEFORE INSERT ON pc_binder_cards FOR EACH ROW WHEN (NEW.binder_id = 8 AND NEW.card_id = 2050) EXECUTE FUNCTION fail_once();`);
      const failed = await add("hero", 8, 100, "all");
      assert.equal(failed.status, 500);
      assert.equal(await binderCount(8), 0, "no partial additions");
      await pool.query("DROP TRIGGER fail_insert ON pc_binder_cards");
      const retry = await add("hero", 8, 100, "all");
      assert.deepEqual([retry.status, retry.body.added], [200, 100]);
      const lostResponseRetry = await add("hero", 8, 100, "all");
      assert.deepEqual([lostResponseRetry.body.added, lostResponseRetry.body.skipped], [0, 100]);
    });

    await t.test("large subsets: one request, fast", async () => {
      for (const [setId, size] of [[10, 10], [100, 100], [500, 500], [900, 800]] as const) {
        await pool.query("DELETE FROM pc_binder_cards WHERE binder_id=6");
        const started = Date.now();
        const p = await preview("hero", setId, 6);
        const previewMs = Date.now() - started;
        const t0 = Date.now();
        const r = await add("hero", 6, setId, "all");
        const addMs = Date.now() - t0;
        assert.equal(p.body.eligible, size);
        assert.equal(r.body.added, Math.min(size, 500));
        console.log(`  subset of ${size}: preview ${previewMs} ms, add ${addMs} ms, added ${r.body.added}`);
        assert.ok(addMs < 5000, `add of ${size} took ${addMs} ms`);
      }
    });

    await t.test("collection, quantities, wishlist and XP records are untouched", async () => {
      assert.equal(await integrity(), before);
      assert.equal(pool.totalCount <= 5, true);
    });
  } finally {
    server.close();
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
