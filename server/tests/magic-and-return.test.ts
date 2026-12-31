import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import { grantReturnBadges } from "../seeds/grantReturnBadges";
import {
  magicChecklist,
  releaseMagicSuperHeroes,
} from "../seeds/releaseMagicSuperHeroes";

const isolated = { skip: process.env.TEST_MAGIC_FIXTURE !== "1" };
function fixture() {
  const target = new URL(pool.options.connectionString!);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.port, "54926");
  return (s: string) => pool.query(s);
}

test("MTG keeps all five groups, double faces and foil notes", () => {
  const cards = magicChecklist().flatMap((s) => s.cards);
  assert.equal(cards.length, 1444);
  assert.equal(cards.filter((c) => c.description === "Foil only").length, 70);
  assert.equal(
    cards.filter((c) => c.description === "Nonfoil only").length,
    304,
  );
  assert.equal(cards[1].number, "1b");
  assert.equal(
    cards[1].name,
    "Iron Man, Futurist Paragon // Iron Man, Futurist Paragon",
  );
});

test(
  "isolated publication links the retired preview only once",
  isolated,
  async () => {
    const q = fixture();
    await q(
      `insert into upcoming_sets(set_name,status,is_active,source_url,thumbnail_url) values('Magic: The Gathering Marvel Super Heroes','released',false,'fixture','art')`,
    );
    assert.deepEqual(
      (
        await Promise.all([
          releaseMagicSuperHeroes(),
          releaseMagicSuperHeroes(),
        ])
      ).sort(),
      [false, true],
    );
    assert.equal(await releaseMagicSuperHeroes(), false);
    const result = await q(
      `select s.name,c.card_number,c.name card,c.description,c.is_insert from main_sets m join upcoming_sets a on a.published_main_set_id=m.id join card_sets s on s.main_set_id=m.id join cards c on c.set_id=s.id where a.thumbnail_url='art' and a.status='released' and not a.is_active and m.thumbnail_image_url='/mtg-marvel-super-heroes-2026.webp' and m.is_active and s.is_active and s.is_insert_subset=c.is_insert`,
    );
    const expected = magicChecklist().flatMap((s) =>
      s.cards.map((c) =>
        JSON.stringify([
          s.name,
          c.number,
          c.name,
          c.description ?? null,
          s.isInsert,
        ]),
      ),
    );
    assert.deepEqual(
      result.rows.map((r) => JSON.stringify(Object.values(r))).sort(),
      expected.sort(),
    );
  },
);

test(
  "isolated return grant refuses a recycled username, requires both badges and stays quiet on rerun",
  isolated,
  async () => {
    const q = fixture();
    await q(`insert into users(id,username,firebase_uid,email) values(4270,'changed','a','a@example.invalid'),(99,'lvlagneto','b','b@example.invalid');
 insert into badges(name,category,description,requirement) values('Welcome Back','Achievement','fixture','{}')`);
    await assert.rejects(grantReturnBadges(), /recipient changed/);
    await q(
      `update users set username='different' where id=99;update users set username='lvlagneto' where id=4270`,
    );
    await assert.rejects(grantReturnBadges(), /both active/);
    assert.equal((await q("select * from user_badges")).rowCount, 0);
    await q(
      `insert into badges(name,category,description,requirement) values('I''ll Never Leave You Again','Achievement','fixture','{}')`,
    );
    assert.deepEqual(
      (await Promise.all([grantReturnBadges(), grantReturnBadges()])).sort(),
      [false, true],
    );
    assert.equal((await q("select * from user_badges")).rowCount, 2);
    assert.equal(
      (await q("select * from user_badges where user_id=4270 and retro"))
        .rowCount,
      2,
    );
    assert.equal((await q("select * from feed_events")).rowCount, 0);
  },
);
