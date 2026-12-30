import { suggestCardFrame } from "./suggestCardFrame";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardCropRatio, cropForCard, moveCrop, resizeCrop } from "./cardCrop";

test("portrait and landscape images produce a centered 2:3 crop within image bounds", () => {
  for (const [width, height] of [[1200, 1800], [1800, 1200], [3000, 1000]]) {
    const crop = cropForCard(width, height);
    assert.equal(crop.height / crop.width, 1.5);
    assert.ok(crop.x >= 0 && crop.y >= 0);
    assert.ok(crop.x + crop.width <= width && crop.y + crop.height <= height);
  }
});

test("a landscape card can be cropped 3:2 without rotating its artwork", () => {
  const crop = cropForCard(1800, 1200, 0.9, "landscape");
  assert.equal(crop.width / crop.height, 1.5);
  assert.equal(crop.x, 90);
  assert.equal(crop.y, 60);
});

test("dragging and resizing clamp crop to the image, keeping exact ratio", () => {
  const original = cropForCard(1800, 1200);
  const moved = moveCrop(original, 10000, -10000, 1800, 1200);
  assert.equal(moved.x + moved.width, 1800);
  assert.equal(moved.y, 0);
  const resized = resizeCrop(moved, 1800, 1200, 0.4);
  assert.equal(resized.height / resized.width, 1.5);
  assert.ok(resized.x >= 0 && resized.y >= 0);
  assert.ok(resized.x + resized.width <= 1800 && resized.y + resized.height <= 1200);
});

test("visual-v1 uses 5:7 portrait and 7:5 landscape throughout move and resize", () => {
  for (const orientation of ["portrait", "landscape"] as const) {
    for (const [width, height] of [[1200, 1800], [1800, 1200], [3000, 1000]]) {
      const ratio = orientation === "portrait" ? 5 / 7 : 7 / 5;
      assert.equal(cardCropRatio(orientation, "visual-v1"), ratio);
      const crop = cropForCard(width, height, 0.9, orientation, "visual-v1");
      const moved = moveCrop(crop, 10000, -10000, width, height);
      const resized = resizeCrop(moved, width, height, 0.4, orientation, "visual-v1");
      for (const frame of [crop, moved, resized]) {
        assert.ok(Math.abs(frame.width / frame.height - ratio) < 1e-12);
        assert.ok(frame.x >= 0 && frame.y >= 0);
        assert.ok(frame.x + frame.width <= width && frame.y + frame.height <= height);
      }
    }
  }
});

test("explicit legacy and omitted format preserve the original crop", () => {
  for (const orientation of ["portrait", "landscape"] as const) {
    assert.deepEqual(cropForCard(1800, 1200, 0.9, orientation, "legacy"),
      cropForCard(1800, 1200, 0.9, orientation));
  }
});

test('guided uploads suggest complete portrait and landscape cards without cutting borders', () => {
  for (const [width,height] of [[100,140],[140,100]]) {
    const pixels = new Uint8Array(200*200*4).fill(255);
    for (let y=25;y<25+height;y++) for(let x=30;x<30+width;x++) pixels[4*(y*200+x)] = 0;
    const result = suggestCardFrame(pixels,200,200);
    assert.ok(result);
    assert.equal(result.orientation,width>height?'landscape':'portrait');
    const {x,y,width:w,height:h}=result.crop;
    assert.ok(x<=30 && y<=25 && x+w>=30+width && y+h>=25+height);
    pixels[0] = 0;
    assert.equal(suggestCardFrame(pixels,200,200),null);
  }
});
test('blank, flush and irregular photos are not automatically cropped', () => {
  const pixels=new Uint8Array(200*200*4).fill(255);
  assert.equal(suggestCardFrame(pixels,200,200),null);
  for(let y=20;y<180;y++) for(let x=20;x<180;x++) pixels[4*(y*200+x)] = 0;
  assert.equal(suggestCardFrame(pixels,200,200),null);
  for(let y=10;y<190;y++) for(let x=0;x<128;x++) pixels[4*(y*200+x)] = 0;
  assert.equal(suggestCardFrame(pixels,200,200),null);
});
