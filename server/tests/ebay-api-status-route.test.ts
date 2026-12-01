import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { registerEbayApiStatusRoute } from "../ebay-api-status-route";

// Mirrors the real authenticateUser contract: 401 without a bearer token,
// otherwise attaches the user. eBay checks are mocked and counted.
async function serve() {
  let ebayCalls = 0;
  const app = express();
  registerEbayApiStatusRoute(app, {
    authenticate: (req: any, res, next) => {
      const auth = req.headers.authorization;
      if (!auth?.startsWith("Bearer ")) return res.status(401).json({ message: "No authorization token provided" });
      req.user = { id: 1, isAdmin: auth === "Bearer admin" };
      next();
    },
    checkBrowse: async () => { ebayCalls++; },
    checkInsights: async () => { ebayCalls++; return { hasAccess: false, message: "not approved" }; },
  });
  const server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ebay-api-status`;
  return { url, server, calls: () => ebayCalls };
}

test("eBay status endpoint: unauthenticated and non-admin rejected without eBay calls; admin works", async () => {
  const { url, server, calls } = await serve();
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal(calls(), 0);
    assert.equal((await fetch(url, { headers: { Authorization: "Bearer member" } })).status, 403);
    assert.equal(calls(), 0, "rejected requests never reach eBay");
    const ok = await fetch(url, { headers: { Authorization: "Bearer admin" } });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.browseApi.hasAccess, true);
    assert.equal(body.marketplaceInsights.hasAccess, false);
    assert.equal(calls(), 2);
  } finally {
    server.close();
  }
});
