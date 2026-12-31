import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import {
  rallyChecklist,
  releaseSpiderManRally,
} from "../seeds/releaseSpiderManRally";

test("Spider-Man Rally: all owner checklist groups and unverified foil numbers", () => {
  const data = rallyChecklist();
  assert.equal(data.filter((s) => s.isInsert).length, 48);
  assert.equal(
    data.flatMap((s) => s.cards).filter((c) => c.number.startsWith("TBD-"))
      .length,
    24,
  );
  assert.equal(data[0].cards[0].number, "SPM-A-01");
  assert.equal(data[0].cards[0].description, "Ghost-Spider (2019) #6");
});

test(
  "isolated import rolls back a collision, publishes exactly once and preserves art and notes",
  { skip: process.env.TEST_RALLY_FIXTURE !== "1" },
  async () => {
    const target = new URL(pool.options.connectionString!);
    assert.equal(target.hostname, "127.0.0.1");
    assert.equal(target.port, "54926");
    await pool.query(`insert into upcoming_sets(set_name,source_url,thumbnail_url) values('2026 CardFun Marvel Spider Rally','fixture','box');
    insert into card_sets(name,slug,year) values('collision','2026-cardfun-spider-man-rally-city-heroes',2026)`);
    await assert.rejects(releaseSpiderManRally(), /duplicate key/);
    assert.equal((await pool.query("select * from main_sets")).rowCount, 0);
    await pool.query(`delete from card_sets where name='collision'`);
    assert.deepEqual(
      (
        await Promise.all([releaseSpiderManRally(), releaseSpiderManRally()])
      ).sort(),
      [false, true],
    );
    assert.equal(await releaseSpiderManRally(), false);
    const { rows } =
      await pool.query(`select s.name as subset,s.total_cards,c.name,c.card_number,c.description,c.is_insert from cards c
    join card_sets s on c.set_id=s.id join main_sets m on s.main_set_id=m.id join upcoming_sets a on a.published_main_set_id=m.id
    where a.status='released' and not a.is_active and m.name='2026 CardFun Spider-Man Rally' and m.thumbnail_image_url='box'
    and m.is_active and m.is_canonical and s.is_active and s.is_canonical and c.is_insert=s.is_insert_subset`);
    const expected = rallyChecklist().flatMap((s) =>
      s.cards.map((c) => ({
        subset: s.name,
        total_cards: s.cards.length,
        name: c.name,
        card_number: c.number,
        description: c.description ?? null,
        is_insert: s.isInsert,
      })),
    );
    assert.deepEqual(
      rows.map((r) => JSON.stringify(r)).sort(),
      expected.map((r) => JSON.stringify(r)).sort(),
    );
  },
);
