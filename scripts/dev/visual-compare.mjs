// Dev-only visual regression check against the running app (:5000).
//   capture <dir>        screenshots signed-out, collector and admin pages at phone + desktop widths
//   diff <dirA> <dirB>   pixel-compares two capture folders and writes diff images into <dirB>/diff
// Signs in a fixed temporary dev collector (same identity every run, so pages render the same),
// marks it admin for the Admin Tools pages, and removes it afterwards. Dev database only.
// Options (JSON, optional 3rd arg): {"widths":[390,1280],"routes":["/browse"],"block":["fonts.googleapis.com"]}
import fs from "fs";
import path from "path";

const [mode, a, b] = process.argv.slice(2);
const opts = JSON.parse((mode === "capture" ? b : process.argv[5]) || "{}");

if (mode === "diff") {
  const sharp = (await import("sharp")).default;
  const outDir = path.join(b, "diff");
  fs.mkdirSync(outDir, { recursive: true });
  let worst = 0;
  for (const f of fs.readdirSync(a).filter((x) => x.endsWith(".png")).sort()) {
    if (!fs.existsSync(path.join(b, f))) { console.log(`MISSING ${f}`); continue; }
    const [x, y] = await Promise.all([a, b].map((d) => sharp(path.join(d, f)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
    if (x.info.width !== y.info.width || x.info.height !== y.info.height) { console.log(`SIZE ${f} ${x.info.width}x${x.info.height} vs ${y.info.width}x${y.info.height}`); continue; }
    const diff = Buffer.alloc(x.data.length); let n = 0;
    for (let i = 0; i < x.data.length; i += 4) {
      const d = Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2]));
      if (d > 24) { n++; diff[i] = 255; diff[i + 3] = 255; } else { diff[i] = diff[i + 1] = diff[i + 2] = x.data[i] >> 2; diff[i + 3] = 255; }
    }
    const pct = (100 * n) / (x.info.width * x.info.height);
    worst = Math.max(worst, pct);
    if (n) await sharp(diff, { raw: { width: x.info.width, height: x.info.height, channels: 4 } }).png().toFile(path.join(outDir, f));
    console.log(`${pct === 0 ? "SAME " : "DIFF "} ${f} ${n} px (${pct.toFixed(3)}%)`);
  }
  console.log(`worst ${worst.toFixed(3)}%`);
  process.exit(0);
}

if (mode !== "capture" || !a) { console.log("usage: capture <dir> [opts] | diff <dirA> <dirB>"); process.exit(1); }
const { chromium } = await import("playwright-core");
const admin = (await import("firebase-admin")).default;
const pg = (await import("pg")).default;
if (process.env.DATABASE_URL === process.env.NEON_DATABASE_URL) throw new Error("refusing: production DB");
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const base = opts.base || "http://127.0.0.1:5000";
const uid = "qa-visual-fixed", username = "qa_visual";
const apiKey = process.env.VITE_FIREBASE_API_KEY;
fs.mkdirSync(a, { recursive: true });

async function removeUser() {
  const ids = (await db.query("SELECT id FROM users WHERE firebase_uid=$1", [uid])).rows.map((r) => r.id);
  for (const id of ids) {
    for (const t of ["user_favorite_sets", "user_collections", "user_wishlists", "user_badges", "notifications", "user_platforms", "xp_events", "analytics_events", "pc_binders"]) await db.query(`DELETE FROM ${t} WHERE user_id=$1`, [id]).catch(() => {});
    await db.query("DELETE FROM users WHERE id=$1", [id]);
  }
  await admin.auth().deleteUser(uid).catch(() => {});
}

const signedOut = ["/", "/browse", "/subscribe"];
const collector = ["/", "/browse", "/my-collection", "/wishlist", "/profile", "/social", "/feed", "/trends", "/upcoming-sets", "/pc-binders", "/scan", "/card-search", `/collectors/${username}`];
const adminPages = ["/admin", "/admin/users", "/admin/analytics", "/admin/notifications", "/admin/cards"];
const only = (list) => (opts.routes ? list.filter((r) => opts.routes.includes(r)) : list);
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });

async function shoot(ctx, group, route, width) {
  const page = await ctx.newPage();
  for (const h of opts.block || []) await page.route((u) => u.hostname.includes(h), (r) => r.abort("blockedbyclient"));
  await page.goto(base + route, { waitUntil: "load", timeout: 60000 }).catch((e) => console.log("goto", route, e.message.split("\n")[0]));
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(2500);
  const fonts = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family} ${f.weight}`)).catch(() => []);
  const file = `${group}${route.replace(/\W+/g, "_")}_${width}.png`;
  await page.screenshot({ path: path.join(a, file), animations: "disabled", caret: "hide", timeout: 20000 }).catch((e) => console.log("shot", file, e.message.split("\n")[0]));
  console.log(file, "fonts:", [...new Set(fonts)].join(", ") || "(none)");
  await page.close();
}

try {
  await removeUser();
  const r = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: await admin.auth().createCustomToken(uid), returnSecureToken: true }) })).json();
  const id = (await db.query(`INSERT INTO users (firebase_uid, username, display_name, email, onboarding_complete, is_admin, profile_customization_completed_at, created_at)
    VALUES ($1,$2,'QA Visual',$3,true,true,'2026-12-01','2026-12-01') RETURNING id`, [uid, username, `${uid}@example.invalid`])).rows[0].id;
  await db.query(`INSERT INTO user_collections (user_id, card_id, condition, quantity, acquired_date)
    SELECT $1, id, 'Near Mint', 1, '2026-12-01' FROM cards WHERE front_image_url IS NOT NULL AND archived_at IS NULL ORDER BY id LIMIT 60`, [id]);
  const session = { apiKey, uid, idToken: r.idToken, refreshToken: r.refreshToken, exp: Date.now() + Number(r.expiresIn) * 1000 };
  for (const width of opts.widths || [390, 1280]) {
    const ctxOpts = { viewport: { width, height: 900 }, reducedMotion: "reduce", isMobile: width < 640, hasTouch: width < 640 };
    const out = await browser.newContext(ctxOpts);
    for (const route of only(signedOut)) await shoot(out, "out", route, width);
    await out.close();
    const ctx = await browser.newContext(ctxOpts);
    const p = await ctx.newPage(); await p.goto(base + "/favicon.png");
    await p.evaluate(async (s) => {
      const user = { uid: s.uid, email: null, emailVerified: false, isAnonymous: false, providerData: [], apiKey: s.apiKey, appName: "[DEFAULT]",
        stsTokenManager: { refreshToken: s.refreshToken, accessToken: s.idToken, expirationTime: s.exp }, createdAt: "1764547200000", lastLoginAt: "1764547200000" };
      await new Promise((res, rej) => { const req = indexedDB.open("firebaseLocalStorageDb", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("firebaseLocalStorage", { keyPath: "fbase_key" });
        req.onsuccess = () => { const tx = req.result.transaction("firebaseLocalStorage", "readwrite");
          tx.objectStore("firebaseLocalStorage").put({ fbase_key: `firebase:authUser:${s.apiKey}:[DEFAULT]`, value: user }); tx.oncomplete = res; tx.onerror = rej; };
        req.onerror = rej; });
    }, session);
    await p.close();
    for (const route of only(collector)) await shoot(ctx, "in", route, width);
    for (const route of only(adminPages)) await shoot(ctx, "admin", route, width);
    await ctx.close();
  }
} finally {
  await browser.close();
  await removeUser();
  await db.end();
}
