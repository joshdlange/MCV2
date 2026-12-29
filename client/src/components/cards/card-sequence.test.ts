import { test } from "node:test";
import assert from "node:assert/strict";
import {
  orderedIds,
  availableIds,
  swipeStep,
  verticalIntent,
} from "./card-sequence";

const start = { clientX: 200, clientY: 200 };
for (const [dx, dy, ms, step] of [
  [-70, 14, 300, 1],
  [72, -16, 400, -1],
  [0, 0, 60, 0],
  [53, 1, 200, 0],
  [-67, 76, 200, 0],
  [90, 60, 300, 0],
  [100, 1, 1100, 0],
]) {
  test(`touch delta ${dx}/${dy} over ${ms}ms`, () =>
    assert.equal(
      swipeStep(start, { clientX: 200 + dx, clientY: 200 + dy }, ms),
      step,
    ));
}
test("vertical intent cancels even if the gesture later turns sideways", () => {
  assert.equal(verticalIntent(start, { clientX: 199, clientY: 178 }), true);
  assert.equal(verticalIntent(start, { clientX: 192, clientY: 210 }), false);
});
test("keep displayed order and same-number variants, ignore repeated page boundary", () => {
  const rows = [
    { id: 85, n: "1" },
    { id: 6, n: "1" },
    { id: 6, n: "1" },
    { id: 42, n: "AU-2" },
  ];
  assert.deepEqual(
    orderedIds(
      rows.map((row) => row.id),
      6,
    ),
    [85, 6, 42],
  );
});
test("no neighbors from empty, isolated or unrelated results", () => {
  for (const ids of [[], [7], [4, 3]])
    assert.deepEqual(orderedIds(ids, 7), [7]);
});
test("removal keeps the current record until navigation, skips it after moving away", () => {
  const order = [88, 21, 56, 9];
  const live = new Set([9, 56, 88, 99]);
  assert.deepEqual(availableIds(order, 21, live), order);
  assert.deepEqual(availableIds(order, 56, live), [88, 56, 9]);
  assert.deepEqual(availableIds(order, 56, new Set()), [56]);
});
