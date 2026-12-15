// Dev-only QA of the improved new-collector journey (desktop + phone) on :5000.
// Fresh temporary accounts; a "next day" visit is simulated by moving the dev
// DB last_login back two days. Everything is deleted afterwards.
// Usage: node scripts/dev/new-user-journey-qa.mjs [outDir]
import admin from "firebase-admin";
import pg from "pg";
import fs from "node:fs";
import { chromium } from "playwright-core";

const OUT = process.argv[2] || "generated-artifacts/new-user-journey-v2";
fs.mkdirSync(OUT, { recursive: true });
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const BASE = "http://127.0.0.1:5000";
const PASSWORD = "QaJourney!2026";
const results = [];
const check = (label, name, ok, detail = "") => { results.push({ label, name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} [${label}] ${name}${detail ? ` — ${detail}` : ""}`); };
const created = [];
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });
const text = async (loc) => (await loc.innerText().catch(() => "")).replace(/\s+/g, " ").trim();

async function dialogs(page) {
  const out = [];
  for (let i = 0; i < 4; i++) {
    const d = page.locator('[role="dialog"], [role="alertdialog"]').first();
    if (!(await d.isVisible().catch(() => false))) break;
    out.push((await text(d)).slice(0, 120));
    await page.keyboard.press("Escape"); await page.waitForTimeout(1000);
  }
  return out;
}

async function journey(label, viewport, isMobile) {
  const stamp = Date.now().toString(36);
  const email = `qa-journey-${label}-${stamp}@example.com`;
  const username = `qa_${label}_${stamp}`.slice(0, 20);
  created.push(email);
  const ctx = await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  let n = 0;
  const shot = async (name, full = false) => {
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${OUT}/${label}-${String(++n).padStart(2, "0")}-${name}.png`, fullPage: full });
  };

  // 1. Create account + setup
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="tab-signup"]', { timeout: 60000 });
  await page.click('[data-testid="tab-signup"]');
  await page.fill('[data-testid="input-signup-name"]', "Peter Parker");
  await page.fill('[data-testid="input-signup-email"]', email);
  await page.fill('[data-testid="input-signup-password"]', PASSWORD);
  await page.fill('[data-testid="input-signup-confirm-password"]', PASSWORD);
  await page.click('[data-testid="checkbox-tos"]');
  await shot("create-account");
  await page.click('[data-testid="button-signup"]');
  await page.waitForSelector('[data-testid="input-username"]', { timeout: 60000 });
  await page.fill('[data-testid="input-username"]', username);
  await page.waitForTimeout(1500);
  await shot("account-setup");
  await page.click('[data-testid="button-complete"]');
  await page.waitForSelector('[data-testid="text-welcome-heading"]', { timeout: 60000 });
  await page.waitForTimeout(6000); // the old popup appeared ~2.5 s after setup

  // 2. Empty dashboard: no popup, greeting, distinct actions
  const popups = await dialogs(page);
  check(label, "no popup during first session", popups.length === 0, popups.join(" | "));
  await shot("empty-dashboard");
  const heading = await text(page.locator('[data-testid="text-welcome-heading"]'));
  check(label, "first-day greeting says Welcome with username", heading === `WELCOME, ${username.toUpperCase()}.`, heading);
  const recentEmpty = await text(page.locator('section:has-text("Recent Additions")').last());
  check(label, "Recent Additions has no duplicate add button", !/Add Your First Card/i.test(recentEmpty), recentEmpty.slice(0, 80));
  await page.click('[data-testid="button-add-first-cards"]');
  await page.waitForURL(/\/card-search/, { timeout: 15000 });
  check(label, "Add Your First Cards opens Card Search", true, page.url().replace(BASE, ""));
  await shot("add-first-cards-card-search");
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="link-explore-sets"]', { timeout: 30000 });
  await page.click('[data-testid="link-explore-sets"]');
  await page.waitForURL(/\/browse/, { timeout: 15000 });
  check(label, "Explore sets first opens Browse Cards", true, page.url().replace(BASE, ""));

  // 3. Browse Cards set search visible (incl. phone)
  const setSearch = page.locator('input[placeholder="Search sets by name or year..."]');
  await setSearch.waitFor({ timeout: 30000 }).catch(() => {});
  check(label, "Browse set search is visible", await setSearch.isVisible().catch(() => false));
  await setSearch.fill("Spider-Man").catch(() => {});
  await page.waitForTimeout(3000);
  await shot("browse-set-search");

  // 4. Dashboard quick search carries the term through
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  const quick = page.locator('input[aria-label="Quick search cards"]');
  await quick.waitFor({ timeout: 30000 });
  await quick.fill("Spider-Man");
  await quick.press("Enter");
  await page.waitForURL(/\/card-search\?search=/, { timeout: 15000 });
  await page.waitForTimeout(6000);
  const field = await page.inputValue('input[placeholder="e.g. Spider-Man, Hulk"]').catch(() => "");
  check(label, "search term is filled in on Card Search", field === "Spider-Man", JSON.stringify(field));
  const resultsText = await text(page.locator("body"));
  const relevant = /Spider-Man/i.test(resultsText) && /Wall-Crawling/.test(resultsText);
  check(label, "Card Search shows Spider-Man results immediately", relevant, resultsText.slice(0, 160));
  await shot("dashboard-search-results");

  // 5. Add the first card
  await page.getByText("Wall-Crawling", { exact: true }).first().click({ timeout: 15000 });
  await page.waitForSelector('[data-testid="button-add-to-collection"]', { timeout: 20000 });
  await page.click('[data-testid="button-add-to-collection"]');
  await page.waitForTimeout(2500);
  const toasts = await page.locator('li[role="status"]').allInnerTexts().catch(() => []);
  check(label, "first card added", toasts.some((t) => /Added to collection/i.test(t)), JSON.stringify(toasts));
  await shot("after-add");
  await dialogs(page);

  // 6. Dashboard after the first card: Recent Additions image
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="recent-additions-grid"]', { timeout: 30000 });
  const afterPopups = await dialogs(page);
  check(label, "no popup right after first card (same day)", afterPopups.length === 0, afterPopups.join(" | "));
  await shot("dashboard-after-first-card");
  const grid = page.locator('[data-testid="recent-additions-grid"]');
  await grid.scrollIntoViewIfNeeded();
  await page.waitForTimeout(3500);
  const imgOk = await grid.locator("img").first().evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false);
  check(label, "Recent Additions shows the card image", imgOk);
  await shot("recent-additions");

  // 7. Next-day visit: Welcome back + Vault Covers popup now allowed
  await db.query("UPDATE users SET last_login = now() - interval '2 days' WHERE email=$1", [email]);
  await ctx.clearCookies();
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); indexedDB.databases?.().then((dbs) => dbs.forEach((d) => indexedDB.deleteDatabase(d.name))); });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);
  if (await page.locator('[data-testid="input-signin-email"]').isVisible().catch(() => false)) {
    await page.fill('[data-testid="input-signin-email"]', email);
    await page.fill('[data-testid="input-signin-password"]', PASSWORD);
    await page.click('[data-testid="button-signin"]');
  }
  await page.waitForSelector('[data-testid="text-welcome-heading"]', { timeout: 60000 });
  await page.waitForTimeout(7000);
  const back = await text(page.locator('[data-testid="text-welcome-heading"]'));
  check(label, "next-day greeting says Welcome back", back === `WELCOME BACK, ${username.toUpperCase()}.`, back);
  const covers = await page.locator('[data-testid="vault-covers-announcement"]').isVisible().catch(() => false);
  const coversText = covers ? await text(page.locator('[data-testid="vault-covers-announcement"]')) : "";
  check(label, "Vault Covers popup appears on a later visit", covers, coversText.slice(0, 140));
  const lvl = (await page.locator('[data-testid="text-welcome-subline"]').innerText().catch(() => "")).match(/Level (\d+)/);
  const expected = lvl ? Number(lvl[1]) - 2 : null; // level-earned covers beyond the original
  const shown = coversText.match(/unlocked (\d+) Vault Cover/);
  check(label, "Vault Covers count matches level-earned covers", !!shown && Number(shown[1]) === expected, `shown ${shown?.[1]} expected ${expected}`);
  await shot("next-day-vault-covers");
  await dialogs(page);

  const ev = (await db.query("SELECT element FROM dashboard_events d JOIN users u ON u.id=d.user_id WHERE u.email=$1 AND event_type='click'", [email])).rows.map((r) => r.element);
  check(label, "card search recorded for activation", ev.includes("card_search_run"), ev.join(","));
  await ctx.close();
}

try {
  for (const [label, viewport, isMobile] of [["desktop", { width: 1280, height: 860 }, false], ["phone", { width: 390, height: 844 }, true]]) {
    await journey(label, viewport, isMobile).catch((e) => check(label, "journey completed", false, e.message.split("\n")[0]));
  }
} finally {
  await browser.close();
  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
  for (const email of created) {
    try { const u = await admin.auth().getUserByEmail(email); await admin.auth().deleteUser(u.uid); } catch {}
    for (const { id } of (await db.query("SELECT id FROM users WHERE email=$1", [email])).rows) {
      for (const t of ["user_collections", "user_wishlists", "notifications", "user_badges", "xp_events", "dashboard_events", "user_platforms"]) await db.query(`DELETE FROM ${t} WHERE user_id=$1`, [id]).catch(() => {});
      await db.query("DELETE FROM messages WHERE sender_id=$1 OR recipient_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM friends WHERE requester_id=$1 OR recipient_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM follows WHERE follower_user_id=$1 OR following_user_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM users WHERE id=$1", [id]).catch((e) => console.log("user delete", id, e.message));
    }
  }
  const left = (await db.query("SELECT count(*) FROM users WHERE email = ANY($1)", [created])).rows[0].count;
  console.log("temporary accounts left in dev DB:", left);
  await db.end();
}
