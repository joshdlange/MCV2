import { test } from "node:test";
import assert from "node:assert/strict";
import {
  retryWindow,
  uploadIdentity,
  reusableCatalogUrl,
} from "../services/imageReuse";

test("retry keys isolate collectors, card, side and byte changes", () => {
  const a = Buffer.from("a");
  const id = uploadIdentity(a, 1, 1, "front");
  assert.equal(uploadIdentity(a, 1, 1, "front"), id);
  assert.equal(
    new Set([
      id,
      uploadIdentity(a, 2, 1, "front"),
      uploadIdentity(a, 1, 2, "front"),
      uploadIdentity(a, 1, 1, "back"),
      uploadIdentity(Buffer.from("b"), 1, 1, "front"),
    ]).size,
    5,
  );
});
test("concurrent/repeated submissions reuse a successful side, failed sides retry", async () => {
  const retry = retryWindow();
  let calls = 0;
  const upload = async () => String(++calls);
  assert.deepEqual(
    await Promise.all([retry("a", upload, 0), retry("a", upload, 1)]),
    ["1", "1"],
  );
  await assert.rejects(
    retry(
      "b",
      async () => {
        throw Error("offline");
      },
      2,
    ),
  );
  assert.equal(await retry("a", upload, 3), "1");
  assert.equal(await retry("b", upload, 3), "2");
  assert.equal(await retry("a", upload, 600001), "3");
});
test("only exact published, verified internal originals qualify; failures stop the replacement", async () => {
  const root = "https://res.cloudinary.com/dgu7hjfvn/image/upload/",
    path = "v123/mcv/sets/Hello%20world.jpg";
  const yes = async () => true,
    no = async () => false;
  for (const url of [
    root + path,
    root + "f_auto,q_auto,c_limit,w_1600/" + path,
  ]) {
    assert.equal(
      await reusableCatalogUrl(
        url,
        yes,
        async (id, raw) => id === "mcv/sets/Hello world" && raw === root + path,
      ),
      true,
    );
    assert.equal(await reusableCatalogUrl(url, no, yes), false);
    await assert.rejects(reusableCatalogUrl(url, yes, no));
  }
  for (const url of [
    root + "w_200/" + path,
    root + path + "?x",
    root + "v1/../x.jpg",
    root.replace("dgu7hjfvn", "other") + path,
  ])
    assert.equal(await reusableCatalogUrl(url, yes, yes), false);
});
