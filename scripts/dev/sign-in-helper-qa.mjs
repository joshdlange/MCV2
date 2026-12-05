// Dev-only browser QA for auth start-up and Google/Apple web sign-in when Google's optional
// sign-in helper (apis.google.com/js/api.js) is slow, blocked, never answers, or arrives late.
// Runs against the app on :5000 in Chromium with an iPhone Safari identity (where Firebase loads
// the helper at start-up) and a desktop Chrome identity. Creates temporary dev collectors
// (Firebase + dev DB) and removes them afterwards. Real Safari/WebKit and native apps are NOT covered.
// Usage: node scripts/dev/sign-in-helper-qa.mjs
import admin from "firebase-admin";
import pg from "pg";
import { chromium } from "playwright-core";

if (process.env.DATABASE_URL === process.env.NEON_DATABASE_URL) throw new Error("refusing: production DB");
const base = "http://127.0.0.1:5000";
const apiKey = process.env.VITE_FIREBASE_API_KEY;
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" };
const DESKTOP = { viewport: { width: 1280, height: 900 } };
const results = [];
const check = (name, cond, extra = "") => { results.push(`${cond ? "PASS" : "FAIL"} ${name}${extra !== "" ? " — " + extra : ""}`); console.log(results.at(-1)); };

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const stamp = Date.now().toString(36);
const created = []; // firebase uids
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });

async function makeCollector(tag, { password } = {}) {
  const email = `qa-helper-${tag}-${stamp}@example.invalid`;
  const fb = await admin.auth().createUser({ email, password: password || undefined, displayName: `QA Helper ${tag.toUpperCase()}` });
  created.push(fb.uid);
  await db.query("INSERT INTO users (firebase_uid, username, display_name, email, onboarding_complete, profile_customization_completed_at) VALUES ($1,$2,$3,$4,true,now())",
    [fb.uid, `qa_h${tag}_${stamp}`.slice(0, 20), `QA Helper ${tag.toUpperCase()}`, email]);
  return { uid: fb.uid, email, password };
}
async function tokensFor(uid) {
  const r = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: await admin.auth().createCustomToken(uid), returnSecureToken: true }) })).json();
  return { idToken: r.idToken, refreshToken: r.refreshToken, expiresIn: Number(r.expiresIn) };
}
// Writes the same record the Firebase SDK keeps in IndexedDB for a signed-in user.
async function storeSession(ctx, s) {
  const p = await ctx.newPage(); await p.goto(base + "/favicon.png");
  await p.evaluate(async (s) => {
    const user = { uid: s.uid, email: null, emailVerified: false, isAnonymous: false, providerData: [], apiKey: s.apiKey, appName: "[DEFAULT]",
      stsTokenManager: { refreshToken: s.refreshToken, accessToken: s.idToken, expirationTime: s.exp }, createdAt: String(Date.now()), lastLoginAt: String(Date.now()) };
    await new Promise((res, rej) => { const req = indexedDB.open("firebaseLocalStorageDb", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("firebaseLocalStorage", { keyPath: "fbase_key" });
      req.onsuccess = () => { const tx = req.result.transaction("firebaseLocalStorage", "readwrite");
        tx.objectStore("firebaseLocalStorage").put({ fbase_key: `firebase:authUser:${s.apiKey}:[DEFAULT]`, value: user }); tx.oncomplete = res; tx.onerror = rej; };
      req.onerror = rej; });
  }, { ...s, apiKey });
  await p.close();
}
// mode: "normal" | "hang" | "abort" | {delayMs}
async function helperRoute(ctx, mode) {
  await ctx.unroute(/apis\.google\.com/).catch(() => {});
  if (mode === "normal") return;
  await ctx.route(/apis\.google\.com/, async (route) => {
    if (mode === "hang") return new Promise(() => {});
    if (mode === "abort") return route.abort("connectionrefused");
    await new Promise((r) => setTimeout(r, mode.delayMs));
    return route.continue().catch(() => {});
  });
}
// Signed-in app shell: the dashboard/app has rendered real content and the sign-in screen is gone.
const signedInView = (page) => page.waitForFunction(() => {
  const t = document.getElementById("root")?.innerText || "";
  return t.length > 80 && !t.includes("Sign in with Google") && /Dashboard|Welcome|Collection/i.test(t);
}, null, { timeout: 12000 }).then(() => true).catch(() => false);
const loginView = (page) => page.waitForSelector("text=Sign in with Google", { timeout: 12000 }).then(() => true).catch(() => false);
const spinnerOnly = (page) => page.evaluate(() => (document.getElementById("root")?.innerText || "").trim().length < 5).catch(() => true);

async function tapProvider(page, ctx, label, { waitMs = 14000 } = {}) {
  let popup = null; const onPage = (p) => { popup = p; }; ctx.on("page", onPage);
  const t0 = Date.now();
  await page.click(`text=Sign in with ${label}`);
  const err = page.locator(`text=/${label} sign-in is temporarily unavailable/`);
  let errorAt = null;
  while (Date.now() - t0 < waitMs && !popup) {
    if (!errorAt && (await err.count()) > 0) { errorAt = Date.now() - t0; break; }
    await page.waitForTimeout(200);
  }
  ctx.off("page", onPage);
  return { popup, errorAt, popupUrl: popup ? popup.url() : null, ctxOnPage: () => {} };
}

try {
  const A = await makeCollector("a", { password: "Qa-helper-pass-1!" });
  const B = await makeCollector("b", { password: "Qa-helper-pass-2!" });

  for (const [label, device] of [["iphone", IPHONE], ["desktop", DESKTOP]]) {
    // 1. Existing signed-in collector, helper never answers.
    for (const mode of ["hang", "abort", { delayMs: 6000 }, "normal"]) {
      const name = typeof mode === "string" ? mode : `slow ${mode.delayMs}ms`;
      const ctx = await browser.newContext(device);
      const t = await tokensFor(A.uid);
      await storeSession(ctx, { uid: A.uid, ...t, exp: Date.now() + t.expiresIn * 1000 });
      await helperRoute(ctx, mode);
      const page = await ctx.newPage(); const t0 = Date.now();
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      const ok = await signedInView(page);
      check(`[${label}] signed-in collector reaches the app, helper ${name}`, ok, `${Date.now() - t0}ms`);
      await ctx.close();
    }

    // 2. Signed-out: login page renders and email sign-in works with the helper hung.
    {
      const ctx = await browser.newContext(device);
      await helperRoute(ctx, "hang");
      const page = await ctx.newPage();
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      check(`[${label}] signed-out login page renders, helper hung`, await loginView(page));
      await page.fill('[data-testid="input-signin-email"]', A.email);
      await page.fill('[data-testid="input-signin-password"]', A.password);
      await page.click('[data-testid="button-signin"]');
      check(`[${label}] email/password sign-in works, helper hung`, await signedInView(page));
      if (label === "desktop") check(`[${label}] signed in as the right collector`, (await page.locator("text=QA Helper A").count()) > 0);
      await ctx.close();
    }

    // 3. Google and Apple taps: hung helper → clear message, no popup; late arrival opens nothing.
    for (const provider of ["Google", "Apple"]) {
      const ctx = await browser.newContext(device);
      let release; const gate = new Promise((r) => { release = r; });
      await ctx.route(/apis\.google\.com/, async (route) => { await gate; return route.continue().catch(() => {}); });
      const page = await ctx.newPage();
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      await loginView(page);
      const r1 = await tapProvider(page, ctx, provider);
      check(`[${label}] ${provider} tap with hung helper shows message within bound`, r1.errorAt !== null && r1.errorAt <= 11500 && !r1.popup, `${r1.errorAt}ms`);
      check(`[${label}] ${provider} button usable again after message`, await page.locator(`text=Sign in with ${provider}`).isEnabled());
      // Helper arrives late: no popup, redirect or sign-in should happen by itself.
      let latePopup = null; const onLate = (p) => { latePopup = p; }; ctx.on("page", onLate);
      const urlBefore = page.url();
      release(); await page.waitForTimeout(6000);
      ctx.off("page", onLate);
      check(`[${label}] ${provider} late helper arrival opens nothing and keeps page`, !latePopup && page.url() === urlBefore && (await loginView(page)));
      // Recovery: tapping again now opens the provider popup.
      const r2 = await tapProvider(page, ctx, provider, { waitMs: 8000 });
      check(`[${label}] ${provider} retry after helper arrives opens popup`, !!r2.popup, r2.popupUrl ? new URL(r2.popupUrl).hostname : String(r2.errorAt));
      if (r2.popup) await r2.popup.close().catch(() => {});
      await ctx.close();
    }

    // 4. Blocked helper (fails fast) → message; connectivity returns → retry opens popup.
    {
      const ctx = await browser.newContext(device);
      await helperRoute(ctx, "abort");
      const page = await ctx.newPage();
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      await loginView(page);
      const r1 = await tapProvider(page, ctx, "Google");
      check(`[${label}] Google tap with blocked helper shows message`, r1.errorAt !== null && !r1.popup, `${r1.errorAt}ms`);
      await helperRoute(ctx, "normal");
      const r2 = await tapProvider(page, ctx, "Google", { waitMs: 12000 });
      check(`[${label}] Google retry after connectivity returns opens popup`, !!r2.popup, r2.popupUrl ? new URL(r2.popupUrl).hostname : String(r2.errorAt));
      if (r2.popup) await r2.popup.close().catch(() => {});
      await ctx.close();
    }

    // 5. Normal network: Google tap opens the popup straight away (no regression).
    {
      const ctx = await browser.newContext(device);
      const page = await ctx.newPage();
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      await loginView(page); await page.waitForTimeout(1500);
      const r = await tapProvider(page, ctx, "Google", { waitMs: 8000 });
      check(`[${label}] Google tap opens popup on a normal network`, !!r.popup, r.popupUrl ? new URL(r.popupUrl).hostname : String(r.errorAt));
      if (r.popup) await r.popup.close().catch(() => {});
      await ctx.close();
    }

    // 6. Expired access token with valid refresh token → refreshed; revoked/bogus → signed out.
    {
      const ctx = await browser.newContext(device);
      const t = await tokensFor(A.uid);
      await storeSession(ctx, { uid: A.uid, ...t, exp: Date.now() - 60_000 });
      await helperRoute(ctx, "hang");
      const page = await ctx.newPage();
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      check(`[${label}] expired session refreshes and stays signed in, helper hung`, await signedInView(page));
      await ctx.close();
      const ctx2 = await browser.newContext(device);
      await storeSession(ctx2, { uid: A.uid, idToken: t.idToken, refreshToken: "invalid-refresh-token", exp: Date.now() - 60_000 });
      await helperRoute(ctx2, "hang");
      const p2 = await ctx2.newPage();
      await p2.goto(base + "/", { waitUntil: "domcontentloaded" });
      check(`[${label}] invalid session is NOT treated as signed in`, (await loginView(p2)) && !(await spinnerOnly(p2)));
      await ctx2.close();
    }
  }

  // 7. Logout and account switching (desktop sidebar), helper hung.
  {
    const ctx = await browser.newContext(DESKTOP);
    await helperRoute(ctx, "hang");
    const page = await ctx.newPage();
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await loginView(page);
    await page.fill('[data-testid="input-signin-email"]', A.email);
    await page.fill('[data-testid="input-signin-password"]', A.password);
    await page.click('[data-testid="button-signin"]');
    await signedInView(page);
    await page.click('button[title="Sign out"]');
    check("[desktop] logout returns to sign-in", await loginView(page));
    await page.fill('[data-testid="input-signin-email"]', B.email);
    await page.fill('[data-testid="input-signin-password"]', B.password);
    await page.click('[data-testid="button-signin"]');
    await signedInView(page); await page.waitForTimeout(1500);
    check("[desktop] switched account shows collector B, not A", (await page.locator("text=QA Helper B").count()) > 0 && (await page.locator("text=QA Helper A").count()) === 0);
    await ctx.close();
  }

  // 8. New collector registration (email) with the helper hung, on iPhone.
  {
    const ctx = await browser.newContext(IPHONE);
    await helperRoute(ctx, "hang");
    const page = await ctx.newPage();
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await loginView(page);
    const email = `qa-helper-new-${stamp}@example.invalid`;
    await page.click('[data-testid="tab-signup"]');
    await page.fill('[data-testid="input-signup-name"]', "QA Helper New");
    await page.fill('[data-testid="input-signup-email"]', email);
    await page.fill('[data-testid="input-signup-password"]', "Qa-helper-pass-3!");
    await page.fill('[data-testid="input-signup-confirm-password"]', "Qa-helper-pass-3!");
    await page.click('[data-testid="checkbox-tos"]').catch(() => {});
    const sync = page.waitForResponse((r) => r.url().includes("/api/auth/sync"), { timeout: 20000 }).catch(() => null);
    await page.click('[data-testid="button-signup"]');
    const res = await sync;
    const fbUser = await admin.auth().getUserByEmail(email).catch(() => null);
    if (fbUser) created.push(fbUser.uid);
    check("[iphone] new collector registration creates one account, helper hung", !!fbUser && res?.status() === 200 &&
      Number((await db.query("SELECT count(*) FROM users WHERE email=$1", [email])).rows[0].count) === 1, String(res?.status()));
    await ctx.close();
  }

  // 9. Password reset request (unknown address, so nothing is emailed), helper hung.
  {
    const ctx = await browser.newContext(IPHONE);
    await helperRoute(ctx, "hang");
    const page = await ctx.newPage();
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await loginView(page);
    await page.click('[data-testid="link-forgot-password"]');
    await page.fill('[data-testid="input-reset-email"]', `qa-helper-nobody-${stamp}@example.invalid`);
    await page.click('[data-testid="button-send-reset"]');
    check("[iphone] password reset request completes, helper hung", await page.waitForSelector("text=/reset email sent/i", { timeout: 10000 }).then(() => true).catch(() => false));
    await ctx.close();
  }
} catch (e) {
  check("script ran", false, e.message.split("\n")[0]);
} finally {
  await browser.close();
  for (const uid of created) {
    const ids = (await db.query("SELECT id FROM users WHERE firebase_uid=$1", [uid])).rows.map((r) => r.id);
    for (const id of ids) {
      for (const t of ["user_favorite_sets", "user_collections", "user_wishlists", "user_badges", "notifications", "user_platforms", "xp_events", "analytics_events", "email_logs"]) await db.query(`DELETE FROM ${t} WHERE user_id=$1`, [id]).catch(() => {});
      // Registration auto-adds a welcome friendship, follow and message; remove them too.
      await db.query("DELETE FROM messages WHERE sender_id=$1 OR recipient_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM friends WHERE requester_id=$1 OR recipient_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM follows WHERE follower_user_id=$1 OR following_user_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM users WHERE id=$1", [id]).catch((e) => console.log("cleanup:", e.message));
    }
    await admin.auth().deleteUser(uid).catch(() => {});
  }
  await db.end();
  console.log(`\n${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
  process.exit(0);
}
