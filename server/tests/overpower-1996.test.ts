import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import {
  overPowerChecklist,
  populateOverPower1996,
} from "../seeds/populateOverPower1996";

test("OverPower preserves repeated codes and unnumbered cards", () => {
  const sets = overPowerChecklist();
  const all = sets.flatMap((s) => s.rows);
  assert.equal(all.filter((c) => c.cardNumber === "AG").length, 5);
  assert.equal(all.filter((c) => c.cardNumber === "AA").length, 4);
  assert.equal(all.filter((c) => c.isInsert).length, 0);
  assert.equal(all.filter((c) => c.rarity === "Rare").length, 78);
  assert.equal(all.filter((c) => c.rarity === "Uncommon").length, 51);
  assert.equal(
    sets.filter(
      (s) => s.name.startsWith("Mission Event Cards") && s.rows.length === 5,
    ).length,
    10,
  );
});

test(
  "isolated import guards occupied base and preserves expansion art on concurrent runs",
  { skip: process.env.TEST_OP_FIXTURE !== "1" },
  async () => {
    const target = new URL(pool.options.connectionString!);
    assert.equal(target.hostname, "127.0.0.1");
    assert.equal(target.port, "54926");
    const slug = "1996-fleer-marvel-overpower";
    const exp = slug + "-mission-control-expansion-overpower-hero";
    const q = (s: string) => pool.query(s);
    await q(`insert into main_sets(id,name,slug) values(1,'1996 Fleer Marvel OverPower','${slug}');
 insert into card_sets(id,main_set_id,year,name,slug) values(100,1,1996,'1996 Fleer Marvel OverPower - 1996 Fleer Marvel OverPower','${slug}-${slug}-base'),(101,1,1996,'Expansion','${exp}'),(102,1,1996,'Empty','1996-${exp}');
 insert into cards(set_id,name,card_number,rarity,front_image_url) values(100,'Other','NNO','Common',null),(101,'Dark Beast','1','Common','box')`);
    await assert.rejects(populateOverPower1996(), /empty placeholder/);
    await q("delete from cards where set_id=100");
    assert.deepEqual(
      (
        await Promise.all([populateOverPower1996(), populateOverPower1996()])
      ).sort(),
      [false, true],
    );
    assert.equal(await populateOverPower1996(), false);
    assert.equal(
      (await q("select id from cards where set_id=100")).rowCount,
      10,
    );
    assert.equal(
      (await q("select is_active from card_sets where id=102")).rows[0]
        .is_active,
      false,
    );
    assert.equal(
      (await q("select front_image_url from cards where set_id=101")).rows[0]
        .front_image_url,
      "box",
    );
    const result = await q(
      "select s.name subset,c.card_number,c.name,c.description from cards c join card_sets s on s.id=c.set_id where s.id<>101",
    );
    const expected = overPowerChecklist().flatMap((s) =>
      s.rows.map((c) => [s.name, c.cardNumber, c.name, c.description]),
    );
    assert.deepEqual(
      result.rows.map((r) => JSON.stringify(Object.values(r))).sort(),
      expected.map((r) => JSON.stringify(r)).sort(),
    );
  },
);
