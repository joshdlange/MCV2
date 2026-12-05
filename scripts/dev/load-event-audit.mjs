// Dev-only diagnostic: measures DOMContentLoaded / load / FCP / LCP / time-to-usable
// and lists every request that was still pending when load fired (or at the timeout),
// for signed-out and (dev only) signed-in sessions, cold and warm cache, phone and desktop.
// Read-only: never dispatches events or changes the app.
// Usage: node scripts/dev/load-event-audit.mjs '{"base":"https://app.marvelcardvault.com","auth":false}'
//   auth:true signs in a temporary dev collector (dev database only) and removes it afterwards.
import { chromium } from "playwright-core";

const opts = JSON.parse(process.argv[2] || "{}");
const base = opts.base || "http://127.0.0.1:5000";
const paths = opts.paths || ["/"];
const TIMEOUT = opts.timeout || 45000;
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });

let session = null, cleanup = async () => {};
if (opts.auth) {
  const admin = (await import("firebase-admin")).default;
  const pg = (await import("pg")).default;
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  if (process.env.DATABASE_URL === process.env.NEON_DATABASE_URL) throw new Error("refusing: production DB");
  const stamp = Date.now().toString(36), uid = `qa-load-${stamp}`;
  const apiKey = process.env.VITE_FIREBASE_API_KEY;
  const r = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: await admin.auth().createCustomToken(uid), returnSecureToken: true }) })).json();
  const id = (await db.query("INSERT INTO users (firebase_uid, username, email, onboarding_complete) VALUES ($1,$2,$3,true) RETURNING id",
    [uid, `qa_load_${stamp}`.slice(0, 20), `${uid}@example.invalid`])).rows[0].id;
  // Give the session a realistic collection (cards with images).
  await db.query(`INSERT INTO user_collections (user_id, card_id, condition, quantity)
    SELECT $1, id, 'Near Mint', 1 FROM cards WHERE front_image_url IS NOT NULL AND archived_at IS NULL ORDER BY id LIMIT 60`, [id]);
  session = { apiKey, uid, idToken: r.idToken, refreshToken: r.refreshToken, exp: Date.now() + Number(r.expiresIn) * 1000 };
  cleanup = async () => {
    for (const t of ["user_collections", "xp_events", "user_badges", "notifications", "user_platforms"]) await db.query(`DELETE FROM ${t} WHERE user_id=$1`, [id]).catch(() => {});
    await db.query("DELETE FROM users WHERE id=$1", [id]).catch((e) => console.log("user cleanup:", e.message));
    await admin.auth().deleteUser(uid).catch(() => {});
    await db.end();
  };
}

async function signIn(page) {
  // Same record the Firebase JS SDK writes to its IndexedDB persistence.
  await page.evaluate(async (s) => {
    const user = { uid: s.uid, email: null, emailVerified: false, isAnonymous: false, providerData: [], apiKey: s.apiKey, appName: "[DEFAULT]",
      stsTokenManager: { refreshToken: s.refreshToken, accessToken: s.idToken, expirationTime: s.exp }, createdAt: String(Date.now()), lastLoginAt: String(Date.now()) };
    await new Promise((res, rej) => {
      const req = indexedDB.open("firebaseLocalStorageDb", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("firebaseLocalStorage", { keyPath: "fbase_key" });
      req.onsuccess = () => { const tx = req.result.transaction("firebaseLocalStorage", "readwrite");
        tx.objectStore("firebaseLocalStorage").put({ fbase_key: `firebase:authUser:${s.apiKey}:[DEFAULT]`, value: user });
        tx.oncomplete = res; tx.onerror = rej; };
      req.onerror = rej;
    });
  }, session);
}

const redact = (u) => u.replace(/([?&](key|token|access_token|apiKey|auth)=)[^&]+/gi, "$1…").slice(0, 140);

async function measure(ctx, path, label) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  // Simulate an environment where a third-party host never answers (black-holed egress).
  for (const h of opts.hang || []) await page.route((u) => u.hostname.includes(h), () => new Promise(() => {}));
  if (opts.slow) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 400 * 1024 / 8, uploadThroughput: 400 * 1024 / 8 });
  const reqs = new Map(); let loadAt = null; const t0 = Date.now();
  cdp.on("Network.requestWillBeSent", (e) => reqs.set(e.requestId, { url: e.request.url, type: e.type, start: Date.now() - t0, initiator: e.initiator?.type + (e.initiator?.stack?.callFrames?.[0] ? ` ${e.initiator.stack.callFrames[0].url.split("/").pop()}:${e.initiator.stack.callFrames[0].lineNumber}` : e.initiator?.url ? ` ${e.initiator.url.split("/").pop()}` : "") }));
  cdp.on("Network.loadingFinished", (e) => { const r = reqs.get(e.requestId); if (r) r.end = Date.now() - t0; });
  cdp.on("Network.loadingFailed", (e) => { const r = reqs.get(e.requestId); if (r) { r.end = Date.now() - t0; r.failed = e.errorText; } });
  cdp.on("Network.responseReceived", (e) => { const r = reqs.get(e.requestId); if (r) r.status = e.response.status; });
  cdp.on("Network.webSocketCreated", (e) => reqs.set("ws" + e.requestId, { url: e.url, type: "WebSocket", start: Date.now() - t0 }));
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 160)); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message.slice(0, 160)));
  await page.addInitScript(() => {
    window.__lcp = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  page.on("load", () => { loadAt = Date.now() - t0; });
  await page.goto(base + path, { waitUntil: "commit", timeout: 60000 });
  // "Usable": app shell rendered with a nav/main landmark and no full-screen loader.
  let usableAt = null;
  const deadline = t0 + TIMEOUT;
  while (Date.now() < deadline) {
    if (!usableAt) {
      const ok = await page.evaluate(() => {
        const root = document.getElementById("root");
        const txt = root?.innerText?.trim() || "";
        return !!root && txt.length > 40 && !/^Loading/i.test(txt) && !!document.querySelector("nav, main, header, form, button");
      }).catch(() => false);
      if (ok) usableAt = Date.now() - t0;
    }
    if (loadAt && usableAt) break;
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(1500);
  const perf = await page.evaluate(() => {
    const n = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    return { readyState: document.readyState, dcl: Math.round(n?.domContentLoadedEventEnd || 0), load: Math.round(n?.loadEventEnd || 0), fcp: Math.round(fcp?.startTime || 0), lcp: Math.round(window.__lcp || 0),
      iframes: [...document.querySelectorAll("iframe")].map((f) => (f.src || "(no src)").replace(/\?.*/, "?…")) };
  }).catch((e) => ({ error: e.message }));
  const all = [...reqs.values()];
  const loadCut = loadAt ?? Infinity;
  const pendingAtLoad = all.filter((r) => r.start <= loadCut && (r.end === undefined || r.end > (loadAt ?? Date.now() - t0)) && r.type !== "WebSocket");
  const stillPending = all.filter((r) => r.end === undefined);
  const slow = all.filter((r) => r.end !== undefined && r.end - r.start > 2000);
  const failed = all.filter((r) => r.failed || r.status >= 400);
  console.log(`\n== ${label} ${path}`);
  console.log(JSON.stringify({ ...perf, loadEventObservedMs: loadAt, usableMs: usableAt, requests: all.length }));
  if (!loadAt) console.log("LOAD DID NOT FIRE within", TIMEOUT, "ms. Pending resources:", JSON.stringify(pendingAtLoad.map((r) => ({ url: redact(r.url), type: r.type, start: r.start, initiator: r.initiator }))));
  for (const r of stillPending) console.log("  still open:", r.type, redact(r.url), "start", r.start, "|", r.initiator);
  for (const r of slow) console.log("  slow:", r.type, redact(r.url), `${r.end - r.start}ms`, r.end <= (loadAt ?? 0) ? "(before load)" : "(after load)");
  for (const r of failed) console.log("  failed:", r.type, redact(r.url), r.status ?? "", r.failed ?? "");
  for (const e of [...new Set(errors)]) console.log("  console error:", e);
  if (opts.verbose) {
    console.log("  api:", all.filter((r) => r.url.includes("/api/")).map((r) => `${r.url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]} ${r.status ?? "-"}`).join(", "));
    const byType = {}; for (const r of all) { const k = r.type + (r.url.includes("/assets/avatar-") ? ":avatar" : ""); byType[k] = (byType[k] || 0) + 1; }
    console.log("  by type:", JSON.stringify(byType));
    await page.screenshot({ path: `/tmp/load-${label.replace(/\W+/g, "-")}${path.replace(/\W+/g, "-")}.png` });
  }
  await page.close();
  return { loadAt, usableAt };
}

try {
  for (const [vp, w, h, mobile] of [["desktop", 1366, 900, false], ["phone", 390, 844, true]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile,
      userAgent: mobile ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" : undefined });
    if (session) { const p = await ctx.newPage(); await p.goto(base + "/favicon.png"); await signIn(p); await p.close(); }
    for (const path of paths) {
      await measure(ctx, path, `${session ? "signed-in" : "signed-out"} ${vp} cold`);
      await measure(ctx, path, `${session ? "signed-in" : "signed-out"} ${vp} warm`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await cleanup();
}
