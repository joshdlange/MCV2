// Dev-only QA for account-level subset favorites and card favorites against the
// running dev server (port 5000) and the dev database. Creates two temporary
// collectors (Firebase + dev DB), exercises the real API, then removes them.
// Usage: node scripts/dev/favorite-sets-api-qa.mjs
import admin from "firebase-admin";
import pg from "pg";

const BASE = "http://127.0.0.1:5000";
const results = [];
const check = (name, cond, extra = "") => results.push(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const stamp = Date.now().toString(36);
const temp = [];

async function makeCollector(tag) {
  const uid = `qa-fav-${tag}-${stamp}`;
  const custom = await admin.auth().createCustomToken(uid);
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${process.env.VITE_FIREBASE_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }),
  });
  const { idToken } = await r.json();
  const { rows } = await db.query(
    "INSERT INTO users (firebase_uid, username, email, onboarding_complete) VALUES ($1, $2, $3, true) RETURNING id",
    [uid, `qa_fav_${tag}_${stamp}`.slice(0, 20), `${uid}@example.invalid`]);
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
const list = async (who) => (await call(who, "GET", "/api/favorite-sets")).json?.setIds;
const rowCount = async (userId) => Number((await db.query("SELECT count(*) FROM user_favorite_sets WHERE user_id = $1", [userId])).rows[0].count);

try {
  const sets = (await db.query("SELECT id FROM card_sets ORDER BY id LIMIT 4")).rows.map(r => r.id);
  const [X, Y, Z, W] = sets;
  const A = await makeCollector("a");
  const B = await makeCollector("b");
  const beforeLegacy = (await db.query("SELECT count(*) FROM users WHERE cardinality(favorite_sets) > 0")).rows[0].count;

  check("unauthenticated request rejected", (await call(null, "GET", "/api/favorite-sets")).status === 401);
  check("new account starts empty", JSON.stringify(await list(A)) === "[]");

  // Favorite, duplicate and concurrent requests
  check("favorite subset", (await call(A, "PUT", `/api/favorite-sets/${X}`)).status === 200);
  await call(A, "PUT", `/api/favorite-sets/${X}`);
  await Promise.all(Array.from({ length: 6 }, () => call(A, "PUT", `/api/favorite-sets/${X}`)));
  check("repeated + concurrent favorites stay one record", (await rowCount(A.id)) === 1);

  // Device migration (device 1, then device 2 with a different list)
  const d1 = await call(A, "POST", "/api/favorite-sets/import", { setIds: [X, Y, 2147483000, "abc", -4] });
  check("device 1 import merges (keeps account favorite, ignores bad ids)", d1.status === 200 && JSON.stringify(d1.json.setIds) === JSON.stringify([X, Y]), JSON.stringify(d1.json));
  const again = await call(A, "POST", "/api/favorite-sets/import", { setIds: [X, Y] });
  check("re-running an import is a no-op", again.json.imported === 0 && (await rowCount(A.id)) === 2);
  const d2 = await call(A, "POST", "/api/favorite-sets/import", { setIds: [Z, X] });
  check("device 2 import adds its own favorites without dropping device 1", JSON.stringify(d2.json.setIds) === JSON.stringify([X, Y, Z]), JSON.stringify(d2.json.setIds));
  check("oversized import rejected", (await call(A, "POST", "/api/favorite-sets/import", { setIds: Array(501).fill(X) })).status === 400);
  check("malformed import rejected", (await call(A, "POST", "/api/favorite-sets/import", { setIds: "1,2" })).status === 400);

  // Cross-device sync: a second session for the same account sees the same list
  const A2 = { ...A, token: (await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${process.env.VITE_FIREBASE_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: await admin.auth().createCustomToken(temp[0].uid), returnSecureToken: true }) })).json()).idToken };
  check("second device session sees same favorites", JSON.stringify(await list(A2)) === JSON.stringify([X, Y, Z]));

  // Unfavorite
  check("unfavorite", (await call(A2, "DELETE", `/api/favorite-sets/${Y}`)).status === 200 && JSON.stringify(await list(A)) === JSON.stringify([X, Z]));
  check("unfavorite twice is harmless", (await call(A, "DELETE", `/api/favorite-sets/${Y}`)).status === 200);

  // Validation
  check("unknown subset rejected", (await call(A, "PUT", "/api/favorite-sets/2147483000")).status === 404);
  check("invalid subset id rejected", (await call(A, "PUT", "/api/favorite-sets/abc")).status === 400);

  // Account isolation
  check("other account sees none of A's favorites", JSON.stringify(await list(B)) === "[]");
  await call(B, "DELETE", `/api/favorite-sets/${X}`);
  await call(B, "PUT", `/api/favorite-sets/${W}`);
  check("other account cannot remove A's favorites", JSON.stringify(await list(A)) === JSON.stringify([X, Z]));
  check("other account's favorites stay separate", JSON.stringify(await list(B)) === JSON.stringify([W]));

  // Individual card favorites (existing per-card flag)
  const card = (await db.query(`SELECT c.id FROM cards c JOIN card_sets cs ON cs.id = c.set_id
     JOIN card_price_cache p ON p.card_id = c.id AND p.avg_price > 0
     WHERE c.archived_at IS NULL AND cs.archived_at IS NULL AND cs.is_active ORDER BY c.id LIMIT 1`)).rows[0].id;
  const item = (await db.query("INSERT INTO user_collections (user_id, card_id, quantity) VALUES ($1, $2, 2) RETURNING id", [A.id, card])).rows[0].id;
  check("favorite a card", (await call(A, "PATCH", `/api/collection/${item}`, { isFavorite: true })).status === 200);
  const coll = (await call(A, "GET", "/api/collection")).json;
  const row = coll.find(i => i.id === item);
  check("card favorite saved, quantity unchanged", row?.isFavorite === true && row?.quantity === 2);
  check("card favorite did not favorite its subset", !(await list(A)).includes(row.card?.set?.id ?? row.card?.setId) || [X, Z].includes(row.card?.set?.id));
  const val = (await call(A, "GET", "/api/collection/value?favorite=true&limit=25&offset=0&order=desc&hideUnder5=false")).json;
  check("favorite cards filter (value-sorted list, priced cards) returns the card", val?.cards?.some(c => c.collectionItemId === item), `total ${val?.total}`);
  check("other account cannot change A's card favorite", (await call(B, "PATCH", `/api/collection/${item}`, { isFavorite: false })).status === 403);
  check("unfavorite a card", (await call(A, "PATCH", `/api/collection/${item}`, { isFavorite: false })).status === 200);
  const val2 = (await call(A, "GET", "/api/collection/value?favorite=true&limit=25&offset=0&order=desc&hideUnder5=false")).json;
  check("unfavorited card leaves favorites filter", val2?.total === 0);
  const xp = Number((await db.query("SELECT count(*) FROM xp_events WHERE user_id = $1", [A.id])).rows[0].count);
  check("no XP recorded for favoriting", xp === 0, `xp events ${xp}`);
  check("legacy onboarding favorite_sets untouched", (await db.query("SELECT count(*) FROM users WHERE cardinality(favorite_sets) > 0")).rows[0].count === beforeLegacy);
} catch (error) {
  results.push("ERROR " + (error?.stack || error));
} finally {
  for (const t of temp) {
    await db.query("DELETE FROM user_collections WHERE user_id = $1", [t.id]).catch(() => {});
    await db.query("DELETE FROM users WHERE id = $1", [t.id]).catch((e) => results.push("cleanup " + e.message));
    await admin.auth().deleteUser(t.uid).catch(() => {});
  }
  const left = Number((await db.query("SELECT count(*) FROM user_favorite_sets WHERE user_id = ANY($1)", [temp.map(t => t.id)])).rows[0].count);
  results.push(`${left === 0 ? "PASS" : "FAIL"} temporary collectors and their favorites removed`);
  await db.end();
  console.log(results.join("\n"));
}
