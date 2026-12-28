import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import csvParser from "csv-parser";
import { Readable } from "node:stream";
import { binderExportEnabled, csvCell, registerPcBinderExport } from "../pcBinderExport";

test("CSV protects every leading command, including invisible prefixes, and preserves safe literals", () => {
  for (const prefix of ["", " ", "\r\n", "\u0001\t", "\u200b\ufeff", "\u00a0", "\u202e"]) {
    for (const op of ["=", "+", "-", "@", "＝", "＋", "＠", "－"])
      assert.ok(csvCell(prefix + op + "1").startsWith(`"'`));
  }
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell("001-A/2"), '"001-A/2"');
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});

test(
  "private binder attachment (isolated PostgreSQL)",
  { skip: process.env.NODE_ENV !== "development" },
  async (t) => {
    const schema = `export_test_${process.pid}_${Date.now()}`;
    const config = { connectionString: process.env.DATABASE_URL };
    const admin = new pg.Pool(config);
    const pool = new pg.Pool({ ...config, options: `-c search_path=${schema}` });
    const q = async (text: string, args: any[] = []) => (await pool.query(text, args)).rows;
    const app = express();
    app.use(express.json());
    // Simulated verified identities, deliberately stale role and plan.
    registerPcBinderExport(
      app,
      (req: any, res, next) => {
        const id = Number(req.headers.authorization?.match(/^Bearer fixture(\d)$/)?.[1]);
        if (!id) return res.sendStatus(401);
        req.user = { id, plan: "SUPER_HERO", isAdmin: true };
        next();
      },
      drizzle(pool),
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const call = async (user: number | string, binder: number | string, query = "", body?: unknown) => {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as any).port}/api/pc-binders/${binder}/export${query}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(user
              ? { Authorization: `Bearer ${typeof user === "string" ? user : `fixture${user}`}` }
              : {}),
          },
          body: JSON.stringify(body),
        },
      );
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.equal(res.headers.get("cache-control"), "private, no-store");
      if (res.status !== 200) assert.ok(!res.headers.has("content-disposition"));
      return { status: res.status, headers: res.headers, text: bytes.toString() };
    };
    const flag = process.env.PC_BINDER_EXPORT_ENABLED;
    try {
      delete process.env.PC_BINDER_EXPORT_ENABLED;
      await admin.query(`CREATE SCHEMA ${schema}`);
      assert.equal((await q("SELECT current_schema() s"))[0].s, schema);
      await q(`CREATE TABLE users(id int primary key, plan text, subscription_status text, complimentary_access_granted_at timestamp, provider text);
      CREATE TABLE pc_binders(id int primary key,user_id int,name text,share_token text);
      CREATE TABLE pc_binder_cards(id serial primary key,binder_id int,card_id int,added_at timestamp DEFAULT now(),unique(binder_id,card_id));
      CREATE TABLE cards(id int primary key, set_id int, name text, card_number text, variation text, image text DEFAULT 'hidden');
      CREATE TABLE card_sets(id int primary key,name text,year int,main_set_id int);
      CREATE TABLE main_sets(id int primary key,name text);
      CREATE TABLE user_collections(id serial,user_id int,card_id int,quantity int);
      CREATE TABLE market_refresh_throttle(key text primary key,started_at timestamptz,hits int);
      CREATE TABLE xp_events(id int);
      INSERT INTO users VALUES (1,'SUPER_HERO','active',null,'Apple'),(2,'SUPER_HERO','active',null,'Stripe'),
        (3,'SIDE_KICK','active',null,null),(4,'SUPER_HERO','expired',now(),null),(5,'SUPER_HERO','expired',null,'Apple');
      INSERT INTO pc_binders VALUES (1,1,'Favorites','public'),(2,2,'Private',null),(3,3,'Old',null),(4,4,'Comp',null),
        (5,5,'Expired',null),(6,1,'Empty',null),(7,1,'Full',null),(8,1,'Over',null);
      INSERT INTO main_sets VALUES(1,'2026 Legends');
      INSERT INTO card_sets VALUES(1,'2026 Legends - Gold',2026,1);
      INSERT INTO cards(id,set_id,name,card_number,variation) SELECT i,1,'Hero '||i,i::text,null FROM generate_series(1,501) i;
      UPDATE cards SET name='Étoile, "A"',card_number='007', variation='Foil' WHERE id=3;
      UPDATE cards SET name=E'O''Brien\\n星',card_number='AU-3', variation='Gold' WHERE id=1;
      UPDATE cards SET name=E'\\t=1',variation='+1',card_number='@2' WHERE id=2;
      INSERT INTO user_collections(user_id,card_id,quantity) VALUES(1,3,4),(2,1,9),(2,3,2);
      INSERT INTO pc_binder_cards(binder_id,card_id) VALUES(1,1),(1,3),(2,2),(4,3),(3,1),(5,1);
      UPDATE pc_binder_cards SET added_at='2020-01-01' WHERE card_id=3;
      INSERT INTO pc_binder_cards(binder_id,card_id) SELECT 7,i FROM generate_series(500,1,-1)i;
      INSERT INTO pc_binder_cards(binder_id,card_id) SELECT 8,i FROM generate_series(1,501)i;`);
      await q("UPDATE pc_binders SET name=$1 WHERE id=2", ['../../"\r\nX-Bad: yes\\' + "a".repeat(140)]);
      const integrity = () =>
        Promise.all(
          [
            "pc_binders",
            "pc_binder_cards",
            "user_collections",
            "cards",
            "card_sets",
            "main_sets",
            "xp_events",
          ].map((table) => q(`select * from ${table} order by id`)),
        );
      const before = await integrity();
      await t.test("default off in production; independent off switch", async () => {
        process.env.NODE_ENV = "production";
        assert.equal(binderExportEnabled(), false);
        process.env.NODE_ENV = "development";
        process.env.PC_BINDER_EXPORT_ENABLED = "false";
        assert.equal((await call(1, 1)).status, 404);
        delete process.env.PC_BINDER_EXPORT_ENABLED;
      });
      await t.test(
        "visitor, share token, Side Kick, expired, foreign, nonexistent, bulk and arbitrary inputs",
        async () => {
          assert.equal((await call(0, 1)).status, 401);
          assert.equal((await call("public", 1)).status, 401);
          assert.equal((await call(3, 3)).status, 403);
          assert.equal((await call(5, 5)).status, 403);
          const foreign = await call(2, 1);
          assert.equal(foreign.status, 404);
          assert.equal(foreign.text, (await call(2, 9999)).text);
          for (const bad of ["1,2", "1.0", "-1", "public", "0", "2147483648"])
            assert.equal((await call(1, bad)).status, 400);
          for (const query of ["?token=public", "?ids=1,2", "?cardIds[]=3", "?userId=1&plan=SUPER_HERO"])
            assert.equal((await call(1, 1, query)).status, 400);
          for (const body of [{ cardIds: [5] }, [1, 2], { binderId: 2 }, {}])
            assert.equal((await call(1, 1, "", body)).status, 400);
        },
      );
      await t.test(
        "Apple: exact mixed membership, order, literal CSV, owner quantities and no extra fields",
        async () => {
          const r = await call(1, 1);
          assert.equal(r.status, 200);
          assert.equal(r.headers.get("content-type"), "text/csv; charset=utf-8");
          assert.equal(r.headers.get("content-disposition"), 'attachment; filename="MCV - Favorites.csv"');
          assert.equal(r.headers.get("x-content-type-options"), "nosniff");
          assert.equal(
            r.text,
            `\ufeff"Year","Set","Subset","Card Number","Card Name","Variant","Ownership Status","Quantity"\r\n"2026","2026 Legends","Gold","007","Étoile, ""A""","Foil","Owned","4"\r\n"2026","2026 Legends","Gold","AU-3","O'Brien\n星","","Missing",""\r\n`,
          );
        },
      );
      await t.test(
        "Stripe single, header and cell safety; comp; downgrade despite cached premium",
        async () => {
          const r = await call(2, 2);
          assert.equal(r.status, 200);
          assert.match(
            r.headers.get("content-disposition")!,
            /^attachment; filename="MCV - [\w -]{1,60}\.csv"$/,
          );
          assert.ok(!r.headers.has("x-bad"));
          assert.ok(r.text.includes(`"'@2","'\t=1","'+1","Missing",""`));
          assert.ok((await call(4, 4)).text.includes('"Missing",""'));
          await q("UPDATE users SET plan='SIDE_KICK' WHERE id=2");
          assert.equal((await call(2, 2)).status, 403);
        },
      );
      await t.test(
        "empty, overflow and exact 500 compared to saved SQL order including timestamp ties",
        async () => {
          assert.equal((await call(1, 6)).status, 409);
          assert.equal((await call(1, 8)).status, 409);
          const full = await call(1, 7);
          const numbers = [];
          for await (const row of Readable.from([full.text.slice(1)]).pipe(csvParser()))
            numbers.push(row["Card Number"]);
          assert.equal(numbers.length, 500);
          assert.deepEqual(
            numbers,
            (
              await q(
                "select card_number from pc_binder_cards p join cards c on c.id=p.card_id where binder_id=7 order by added_at,p.id",
              )
            ).map((r) => (r.card_number === "@2" ? "'@2" : r.card_number)),
          );
        },
      );
      await t.test(
        "concurrent retries across binders hit account limits, roll over, and never change collector or catalog data",
        async () => {
          assert.equal((await q("select hits from market_refresh_throttle where key='pc-export:86400:1'"))[0].hits, 2);
          const burst = await Promise.all(Array.from({ length: 6 }, (_, i) => call(1, i % 2 ? 1 : 7)));
          assert.equal(burst.filter((r) => r.status === 200).length, 1);
          assert.equal(
            burst.filter((r) => r.status === 429 && Number(r.headers.get("Retry-After")) > 86000).length,
            5,
          );
          await q("UPDATE market_refresh_throttle SET started_at=now()-interval '2 minutes' WHERE key like '%:1'");
          await q('insert into pc_binder_cards(binder_id,card_id) values(1,5)');
          const fourth = await call(1,1);
          assert.equal(fourth.status,429);
          assert.match(fourth.text,/Try again in 1438 min/);
          await q('delete from pc_binder_cards where binder_id=1 and card_id=5');
          // Simulate a fresh instance without reusing the application pool or router.
          const freshPool = new pg.Pool({...config,options:`-c search_path=${schema}`});
          try {
            const instance = express();
            registerPcBinderExport(instance,(req:any,_res,next)=>{req.user={id:1};next()},drizzle(freshPool));
            const second=instance.listen(0,'127.0.0.1');
            await new Promise(resolve=>second.once('listening',resolve));
            try {
              const response=await fetch(`http://127.0.0.1:${(second.address() as any).port}/api/pc-binders/7/export`,{method:'POST'});
              assert.equal(response.status,429);
            } finally { second.close(); }
          } finally { await freshPool.end(); }
          assert.ok(Number((await call(1, 1)).headers.get("retry-after")) > 80000);
          await q("UPDATE market_refresh_throttle SET started_at=now()-interval '25 hours'");
          assert.equal((await call(1, 1)).status, 200);
          await q("UPDATE market_refresh_throttle SET hits=3 WHERE key='pc-export:60:1'");
          const short=await call(1,1);
          assert.equal(short.status,429);
          assert.ok(Number(short.headers.get('retry-after'))<=60 && Number(short.headers.get('retry-after'))>0);
          assert.equal((await q("select hits from market_refresh_throttle where key='pc-export:86400:1'"))[0].hits,1);
          await q("UPDATE market_refresh_throttle SET started_at=now()-interval '61 seconds' WHERE key='pc-export:60:1'");
          assert.deepEqual(await integrity(), before);
        },
      );
      await t.test("storage failure fails closed, safe to retry", async () => {
        await q("ALTER TABLE market_refresh_throttle RENAME TO unavailable");
        assert.equal((await call(1, 1)).status, 500);
        await q("ALTER TABLE unavailable RENAME TO market_refresh_throttle");
        assert.equal((await call(1, 1)).status, 200);
      });
    } finally {
      process.env.NODE_ENV = "development";
      if (flag === undefined) delete process.env.PC_BINDER_EXPORT_ENABLED;
      else process.env.PC_BINDER_EXPORT_ENABLED = flag;
      server.close();
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);
