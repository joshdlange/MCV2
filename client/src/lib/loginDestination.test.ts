import assert from "node:assert/strict";
import test from "node:test";
import { loginDestination } from "./loginDestination";

test("web sign-in keeps the requested email destination, not query or hash data", () => {
  for (const path of ["/subscribe", "/roadmap"]) {
    const link = new URL(`https://app.marvelcardvault.com${path}?next=https://example.org#ignored`);
    assert.equal(loginDestination(link.pathname, false), path);
  }
});

test("native login retains roadmap but does not start web checkout", () => {
  assert.equal(loginDestination("/subscribe", true), "/");
  assert.equal(loginDestination("/roadmap", true), "/roadmap");
});

test("only exact internal destinations survive sign-in", () => {
  for (const path of ["", "/", "/profile", "/admin", "//example.org", "https://example.org",
    "javascript:alert(1)", "/%2Fexample.org", "/subscribe/other", "/roadmap.example.org"]) {
    assert.equal(loginDestination(path, false), "/");
  }
});
