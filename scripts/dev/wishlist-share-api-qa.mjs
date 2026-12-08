// Dev-only QA for Wishlist sharing against the running dev server (port 5000)
// and the dev database. Creates temporary collectors (Firebase + dev DB),
// exercises the real API, then removes them.
// Usage: node scripts/dev/wishlist-share-api-qa.mjs
import admin from "firebase-admin";
import pg from "pg";

const BASE = "http://127.0.0.1:5000";
const results = [];
const check = (name, cond, extra = "") => results.push(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const stamp = Date.now().toString(36);
const temp = [];

async function makeCollector(tag, plan) {
  const uid = `qa-wls-${tag}-${stamp}`;
  const custom = await admin.auth().createCustomToken(uid);
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${process.env.VITE_FIREBASE_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }),
  });
  const { idToken } = await r.json();
  const { rows } = await db.query(
    "INSERT INTO users (firebase_uid, username, email, display_name, onboarding_complete, plan) VALUES ($1, $2, $3, $4, true, $5) RETURNING id",
    [uid, `qa_wls_${tag}_${stamp}`.slice(0, 20), `${uid}@example.invalid`, `QA ${tag}`, plan]);
  temp.push({ uid, id: rows[0].id });
  return { id: rows[0].id, token: idToken };
}
const call = async (who, method, path, body) => {
  const res = await fetch(BASE + path, {
    method, headers: { ...(who ? { Authorization: `Bearer ${who.token}` } : {}), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
};
const tokenOf = (url) => url.split("/").pop();

try {
  const cardIds = (await db.query("SELECT id FROM cards WHERE front_image_url IS NOT NULL ORDER BY id LIMIT 3")).rows.map(r => r.id);
  const SK = await makeCollector("sk", "SIDE_KICK");
  const SH = await makeCollector("sh", "SUPER_HERO");

  // Not public by default; owner-only management
  check("no link before the collector shares", (await call(SK, "GET", "/api/wishlist-share-link")).json?.shareLink === null);
  check("signed-out user cannot create a link", (await call(null, "POST", "/api/wishlist-share-link")).status === 401);

  // Both plans can share
  const skLink = await call(SK, "POST", "/api/wishlist-share-link");
  check("SIDE_KICK can create a link", skLink.status === 200 && /\/wishlist-share\/[^/]+$/.test(skLink.json?.url), JSON.stringify(skLink.json));
  const shLink = await call(SH, "POST", "/api/wishlist-share-link");
  check("SUPER_HERO can create a link", shLink.status === 200 && !!shLink.json?.token);
  const again = await call(SK, "POST", "/api/wishlist-share-link");
  check("creating again returns the same link", again.json?.token === skLink.json.token);
  const T = skLink.json.token;

  // Empty wishlist
  const empty = await call(null, "GET", `/api/wishlist-share/${T}`);
  check("empty wishlist viewable signed out", empty.status === 200 && empty.json.cards.length === 0 && empty.json.stats.totalCards === 0);

  // Live updates
  for (const cardId of cardIds) await call(SK, "POST", "/api/wishlist", { cardId, maxPrice: "12.50", priority: 3 });
  const live = await call(null, "GET", `/api/wishlist-share/${T}`);
  check("added cards appear on the shared page", live.json.cards.length === cardIds.length, String(live.json.cards.length));
  const payload = JSON.stringify(live.json);
  check("no prices, priority, email or user id exposed", !/maxPrice|max_price|priority|example\.invalid|userId|email/i.test(payload));
  check("sharer display name shown", live.json.sharerName === "QA sk");
  check("only this collector's cards shown", (await call(null, "GET", `/api/wishlist-share/${shLink.json.token}`)).json.cards.length === 0);

  // Counters
  check("share tap counted", (await call(null, "POST", `/api/wishlist-share/${T}/share-click`)).status === 200);
  const stats = (await call(SK, "GET", "/api/wishlist-share-link")).json.shareLink;
  check("owner sees view + share counters", stats.viewCount >= 2 && stats.shareCount === 1, JSON.stringify(stats));

  // Read-only: public viewers can't modify anything
  const items = (await call(SK, "GET", "/api/wishlist")).json;
  check("signed-out delete of wishlist item rejected", (await call(null, "DELETE", `/api/wishlist/${items[0].id}`)).status === 401);
  check("other collector cannot delete owner's item", (await call(SH, "DELETE", `/api/wishlist/${items[0].id}`)).status === 404);
  check("other collector's revoke does not touch owner's link", (await call(SH, "DELETE", "/api/wishlist-share-link")).status === 200 &&
    (await call(null, "GET", `/api/wishlist-share/${T}`)).status === 200);

  // Regenerate + revoke
  const regen = await call(SK, "POST", "/api/wishlist-share-link/regenerate");
  check("regenerate issues a new link", regen.status === 200 && regen.json.token !== T);
  check("old link reports revoked (410)", (await call(null, "GET", `/api/wishlist-share/${T}`)).status === 410);
  check("revoked link share tap rejected", (await call(null, "POST", `/api/wishlist-share/${T}/share-click`)).status === 404);
  check("revoke", (await call(SK, "DELETE", "/api/wishlist-share-link")).status === 200);
  check("revoked link returns 410", (await call(null, "GET", `/api/wishlist-share/${regen.json.token}`)).status === 410);
  check("invalid link returns 404", (await call(null, "GET", "/api/wishlist-share/doesnotexist123")).status === 404);
  check("no active link after revoke", (await call(SK, "GET", "/api/wishlist-share-link")).json?.shareLink === null);

  // Wishlist itself untouched by sharing
  check("wishlist still intact", (await call(SK, "GET", "/api/wishlist")).json.length === cardIds.length);
  check("DELETE /api/wishlist/:id still works", (await call(SK, "DELETE", `/api/wishlist/${items[0].id}`)).status === 200);
} catch (e) {
  results.push("FAIL exception " + e.stack);
} finally {
  for (const t of temp) {
    await db.query("DELETE FROM user_wishlists WHERE user_id = $1", [t.id]).catch(() => {});
    await db.query("DELETE FROM users WHERE id = $1", [t.id]).catch((e) => results.push("cleanup " + e.message));
    await admin.auth().deleteUser(t.uid).catch(() => {});
  }
  const left = Number((await db.query("SELECT count(*) FROM wishlist_share_links WHERE user_id = ANY($1)", [temp.map(t => t.id)])).rows[0].count);
  results.push(`${left === 0 ? "PASS" : "FAIL"} temporary collectors and their share links removed`);
  await db.end();
  console.log(results.join("\n"));
}
