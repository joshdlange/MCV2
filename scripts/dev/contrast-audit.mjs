// Dev-only readability audit: finds text whose colour is too close to the background it sits on
// (e.g. yellow text on a yellow banner) across collector pages, as a free Side Kick collector and a
// Super Hero collector, at phone and desktop widths. Gradient backgrounds are checked against every
// colour stop (worst case). Uses temporary dev collectors and removes them afterwards.
// Usage: node scripts/dev/contrast-audit.mjs ['{"routes":["/pc-binders"],"widths":[390],"plans":["SIDE_KICK"]}']
// Reports elements below WCAG AA: 4.5:1 for normal text, 3:1 for large/bold text.
import admin from "firebase-admin";
import pg from "pg";
import { chromium } from "playwright-core";

const opts = JSON.parse(process.argv[2] || "{}");
if (process.env.DATABASE_URL === process.env.NEON_DATABASE_URL) throw new Error("refusing: production DB");
const base = opts.base || "http://127.0.0.1:5000";
const apiKey = process.env.VITE_FIREBASE_API_KEY;
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Each route can open dialogs/tabs before auditing: clicks are tried in order, failures ignored.
const ROUTES = [
  { p: "/" }, { p: "/browse" }, { p: "/my-collection" }, { p: "/wishlist" }, { p: "/profile" },
  { p: "/social" }, { p: "/feed" }, { p: "/trends" }, { p: "/upcoming-sets" }, { p: "/card-search" },
  { p: "/scan" }, { p: "/subscribe" }, { p: "/pc-binders" },
  { p: "/pc-binders", name: "pc-binders upgrade dialog", clicks: ['[data-testid="button-upgrade-pc-binders"]'] },
  { p: "/collectors/USERNAME" },
];
const routes = opts.routes ? ROUTES.filter((r) => opts.routes.includes(r.name || r.p)) : ROUTES;

async function makeCollector(plan) {
  const stamp = Date.now().toString(36) + plan.slice(0, 2).toLowerCase();
  const uid = `qa-contrast-${stamp}`, username = `qa_c_${stamp}`.slice(0, 20);
  const id = (await db.query(`INSERT INTO users (firebase_uid, username, display_name, email, onboarding_complete, plan, profile_customization_completed_at)
    VALUES ($1,$2,'QA Contrast',$3,true,$4,now()) RETURNING id`, [uid, username, `${uid}@example.invalid`, plan])).rows[0].id;
  await db.query(`INSERT INTO user_collections (user_id, card_id, condition, quantity)
    SELECT $1, id, 'Near Mint', 1 FROM cards WHERE front_image_url IS NOT NULL AND archived_at IS NULL ORDER BY id LIMIT 40`, [id]);
  const r = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: await admin.auth().createCustomToken(uid), returnSecureToken: true }) })).json();
  return { id, uid, username, session: { apiKey, uid, idToken: r.idToken, refreshToken: r.refreshToken, exp: Date.now() + Number(r.expiresIn) * 1000 } };
}
async function removeCollector(c) {
  for (const t of ["user_favorite_sets", "user_collections", "user_wishlists", "user_badges", "notifications", "user_platforms", "xp_events", "analytics_events", "pc_binders", "email_logs", "messages", "friends", "follows"]) {
    const col = t === "messages" ? "sender_id=$1 OR recipient_id" : t === "friends" ? "requester_id=$1 OR recipient_id" : t === "follows" ? "follower_user_id=$1 OR following_user_id" : "user_id";
    await db.query(`DELETE FROM ${t} WHERE ${col}=$1`, [c.id]).catch(() => {});
  }
  await db.query("DELETE FROM users WHERE id=$1", [c.id]).catch((e) => console.log("cleanup:", e.message));
  await admin.auth().deleteUser(c.uid).catch(() => {});
}

// Runs in the page: returns low-contrast text elements.
function auditPage() {
  const parse = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
  const gradientStops = (img) => (img.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean);
  const over = (top, bottom) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1); };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // Background candidates (list of possible colours behind an element), compositing up the tree.
  const bgCache = new Map();
  function backgrounds(el) {
    if (!el || el === document.documentElement) {
      const c = parse(getComputedStyle(document.body).backgroundColor);
      const root = parse(getComputedStyle(document.documentElement).backgroundColor);
      const base = root && root[3] > 0 ? root : [255, 255, 255, 1];
      return [c && c[3] > 0 ? over(c, base) : base];
    }
    if (bgCache.has(el)) return bgCache.get(el);
    let cs = getComputedStyle(el);
    const below = backgrounds(el.parentElement);
    let result = below;
    // Command Center panels paint a thin edge with their own background and the real fill with an
    // absolutely positioned ::before/::after covering the box — audit against that fill instead.
    for (const pseudo of ["::before", "::after"]) {
      const ps = getComputedStyle(el, pseudo);
      if (ps.content === "none" || ps.position !== "absolute") continue;
      const covers = ["top", "left", "right", "bottom"].every((k) => Math.abs(parseFloat(ps[k]) || 0) <= 3) || ps.inset === "0px";
      const hasBg = (ps.backgroundImage !== "none" && !ps.backgroundImage.includes("url(")) || (parse(ps.backgroundColor)?.[3] ?? 0) > 0.5;
      if (covers && hasBg && Number(ps.opacity) > 0.5) { cs = ps; break; }
    }
    // Ignore narrow decorative layers (e.g. a sweep highlight sized 35% that sits off-panel).
    const layers = cs.backgroundImage === "none" ? [] : cs.backgroundImage.split(/,(?![^(]*\))(?=\s*(?:linear|radial|conic|repeating|url))/);
    const sizes = (cs.backgroundSize || "").split(",");
    const keptLayers = layers.filter((_, i) => !/^\s*\d+(\.\d+)?%\s/.test(sizes[i] || "") || parseFloat(sizes[i]) >= 90);
    const image = keptLayers.join(",") || "none";
    const stops = image !== "none" && !image.includes("url(") ? gradientStops(image) : [];
    if (stops.length) result = stops.flatMap((s) => below.map((b) => over(s, b)));
    const col = parse(cs.backgroundColor);
    if (col && col[3] > 0 && !stops.length) result = below.map((b) => over(col, b));
    else if (col && col[3] > 0 && stops.length) result = stops.flatMap((s) => [over(s, over(col, below[0]))]);
    // Background photos: can't judge; mark unknown.
    if (image.includes("url(")) result = null;
    if (result && result.length > 6) result = result.slice(0, 6);
    bgCache.set(el, result);
    return result;
  }
  const hasUnknownBehind = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { if (bgCache.get(e) === null) return true; const t = e.tagName; if (t === "IMG" || t === "VIDEO" || t === "CANVAS") return true; } return false; };
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const node = walker.currentNode; const text = node.textContent.trim();
    if (!text || text.length < 2) continue;
    const el = node.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    if (r.bottom < 0 || r.top > innerHeight * 3) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || el.closest('[aria-hidden="true"], .sr-only')) continue;
    let opacity = 1; for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    if (opacity < 0.2) continue;
    const bgs = backgrounds(el); if (!bgs || hasUnknownBehind(el)) continue;
    const fg0 = parse(cs.color); if (!fg0) continue;
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    const need = large ? 3 : 4.5;
    let worst = Infinity, worstBg = null;
    for (const bg of bgs) { const fg = over([fg0[0], fg0[1], fg0[2], fg0[3] * opacity], bg); const k = ratio(fg, bg); if (k < worst) { worst = k; worstBg = bg; } }
    // Disabled controls are exempt under WCAG.
    if (el.closest("button:disabled, [aria-disabled='true'], input:disabled")) continue;
    if (worst < need) out.push({ text: text.slice(0, 50), ratio: Math.round(worst * 100) / 100, need, color: cs.color, bg: `rgb(${worstBg.slice(0, 3).map(Math.round).join(",")})`,
      cls: (el.className?.baseVal ?? el.className ?? "").toString().slice(0, 140), where: [...(function* () { for (let e = el.parentElement, i = 0; e && i < 3; e = e.parentElement, i++) yield (e.className?.baseVal ?? e.className ?? "").toString().split(" ").slice(0, 4).join(" "); })()].join(" < ").slice(0, 160) });
  }
  return out;
}

const collectors = [];
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });
let total = 0;
try {
  for (const plan of opts.plans || ["SIDE_KICK", "SUPER_HERO"]) {
    const c = await makeCollector(plan); collectors.push(c);
    for (const width of opts.widths || [390, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 640, hasTouch: width < 640, reducedMotion: "reduce" });
      const p0 = await ctx.newPage(); await p0.goto(base + "/favicon.png");
      await p0.evaluate(async (s) => {
        const user = { uid: s.uid, email: null, emailVerified: false, isAnonymous: false, providerData: [], apiKey: s.apiKey, appName: "[DEFAULT]",
          stsTokenManager: { refreshToken: s.refreshToken, accessToken: s.idToken, expirationTime: s.exp }, createdAt: String(Date.now()), lastLoginAt: String(Date.now()) };
        await new Promise((res, rej) => { const req = indexedDB.open("firebaseLocalStorageDb", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("firebaseLocalStorage", { keyPath: "fbase_key" });
          req.onsuccess = () => { const tx = req.result.transaction("firebaseLocalStorage", "readwrite");
            tx.objectStore("firebaseLocalStorage").put({ fbase_key: `firebase:authUser:${s.apiKey}:[DEFAULT]`, value: user }); tx.oncomplete = res; tx.onerror = rej; };
          req.onerror = rej; });
      }, c.session);
      await p0.close();
      for (const route of routes) {
        const path = route.p.replace("USERNAME", c.username);
        const page = await ctx.newPage();
        await page.goto(base + path, { waitUntil: "load", timeout: 60000 }).catch(() => {});
        await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
        await page.waitForTimeout(1500);
        // Dismiss first-visit popups so the page itself is audited (dialogs get audited via clicks).
        if (!route.clicks) await page.keyboard.press("Escape").catch(() => {});
        for (const sel of route.clicks || []) { await page.click(sel, { timeout: 4000 }).catch(() => {}); await page.waitForTimeout(1200); }
        const bad = await page.evaluate(auditPage).catch((e) => [{ text: "AUDIT FAILED " + e.message }]);
        const rendered = await page.evaluate(() => (document.getElementById("root")?.innerText || "").length).catch(() => 0);
        console.log(`\n== ${plan} ${width} ${route.name || route.p} (${rendered} chars): ${bad.length} low-contrast`);
        for (const b of bad) console.log(`  ${b.ratio}/${b.need} "${b.text}" ${b.color} on ${b.bg} | ${b.cls} | in ${b.where}`);
        total += bad.length;
        await page.close();
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  for (const c of collectors) await removeCollector(c);
  await db.end();
  console.log(`\nTOTAL ${total}`);
}
