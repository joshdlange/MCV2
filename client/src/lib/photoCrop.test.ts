import { test } from "node:test";
import assert from "node:assert/strict";
import { photoRegion } from "./photoCrop";
const source = { width: 4000, height: 3000 };
const crop = { x: 100, y: 200, width: 250, height: 350 };
test("map a small preview crop to full source pixels before the one final resize", () => {
  const r = photoRegion(source, { width: 1600, height: 1200 }, crop, 0);
  assert.deepEqual(r.box, [250, 500, 625, 875]);
  assert.deepEqual(r.output, { width: 625, height: 875 });
  assert.equal(r.small, false);
  assert.deepEqual(
    photoRegion(source, { width: 800, height: 600 }, crop, 0).output,
    { width: 857, height: 1200 },
  );
});
test("rotated crop coordinates match the original in all orientations", () => {
  assert.deepEqual(
    photoRegion(source, { width: 1200, height: 1600 }, crop, 90).box,
    [500, 2125, 875, 625],
  );
  assert.deepEqual(
    photoRegion(source, { width: 1600, height: 1200 }, crop, 180).box,
    [3125, 1625, 625, 875],
  );
  assert.deepEqual(
    photoRegion(source, { width: 1200, height: 1600 }, crop, 270).box,
    [2625, 250, 875, 625],
  );
});
test("warn without enlarging undersized crops", () => {
  const r = photoRegion(source, source, crop, 0);
  assert.equal(r.small, true);
  assert.deepEqual(r.output, { width: 250, height: 350 });
});
