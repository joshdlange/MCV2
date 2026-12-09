import { test } from "node:test";
import assert from "node:assert/strict";
import { studiosChecklist, studiosImages } from "../seeds/releaseToppsChromeMarvelStudios2026";

test("2026 Topps Chrome Marvel Studios checklist matches the owner's spreadsheet rules", () => {
  const data = studiosChecklist();
  assert.equal(data.filter((s) => !s.isInsert).map((s) => s.name).join(), "Base");
  assert.equal(data.filter((s) => s.name.startsWith("Daredevil: Born Again Season 2")).length, 2);
  assert.deepEqual(data.find((s) => s.name === "Daredevil: Born Again Season 2")!.cards.map((c) => c.number).slice(0, 2), ["DD-1", "DD-2"]);
  assert.ok(data.find((s) => s.name === "Dual Autographs")!.cards.every((c) => c.number.startsWith("DA-")));
  assert.equal(data.find((s) => s.name.startsWith("Actor's Notes"))!.cards[0].name, "Wanda Maximoff & Vision");
  for (const [subset, byNumber] of Object.entries(studiosImages)) {
    const set = data.find((s) => s.name === subset)!;
    for (const n of Object.keys(byNumber)) assert.ok(set.cards.some((c) => c.number === n));
  }
});
