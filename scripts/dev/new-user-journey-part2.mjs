// Dev-only part 2 of the new-collector journey: sign back in with the temporary
// accounts from part 1, search from the dashboard, open a card, add it, return to
// the dashboard. With --cleanup, deletes the Firebase accounts and dev DB users.
import admin from "firebase-admin";
import pg from "pg";
import fs from "node:fs";
import { chromium } from "playwright-core";

const OUT = "generated-artifacts/new-user-journey";
const accounts = JSON.parse(fs.readFileSync(`${OUT}/accounts.json`, "utf8"));
const BASE = "http://127.0.0.1:5000";
const notes = [];
const note = (s) => { notes.push(s); console.log(s); };

if (process.argv.includes("--cleanup")) {
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  for (const email of accounts) {
    try { const u = await admin.auth().getUserByEmail(email); await admin.auth().deleteUser(u.uid); console.log("deleted firebase", email); } catch (e) { console.log("firebase", email, e.code); }
    const rows = (await db.query("SELECT id FROM users WHERE email=$1", [email])).rows;
    for (const { id } of rows) {
      for (const t of ["user_collections", "user_wishlists", "notifications", "user_badges", "xp_events", "dashboard_events", "user_platforms"]) {
        await db.query(`DELETE FROM ${t} WHERE user_id=$1`, [id]).catch(() => {});
      }
      await db.query("DELETE FROM messages WHERE sender_id=$1 OR recipient_id=$1", [id]).catch((e) => console.log("messages", e.message));
      await db.query("DELETE FROM friends WHERE requester_id=$1 OR recipient_id=$1", [id]).catch((e) => console.log("friends", e.message));
      await db.query("DELETE FROM follows WHERE follower_user_id=$1 OR following_user_id=$1", [id]).catch((e) => console.log("follows", e.message));
      await db.query("DELETE FROM users WHERE id=$1", [id]).then(() => console.log("deleted db user", id)).catch((e) => console.log("user delete", id, e.message));
    }
  }
  await db.end();
  process.exit(0);
}

const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });
try {
  for (const [i, [label, viewport, isMobile]] of [["desktop", { width: 1280, height: 860 }, false], ["phone", { width: 390, height: 844 }, true]].entries()) {
    const ctx = await browser.newContext({ viewport, isMobile, hasTouch: isMobile });
    const page = await ctx.newPage();
    let n = 60;
    const shot = async (name, full = false) => {
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `${OUT}/${label}-${++n}-${name}.png`, fullPage: full });
      note(`[${label}] ${name}: ${page.url().replace(BASE, "")}`);
    };
    try {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="input-signin-email"]', { timeout: 60000 });
      await page.fill('[data-testid="input-signin-email"]', accounts[i]);
      await page.fill('[data-testid="input-signin-password"]', "QaJourney!2026");
      await page.click('[data-testid="button-signin"]');
      await page.waitForSelector('input[aria-label="Quick search cards"]', { timeout: 60000 });
      await page.waitForTimeout(2500);
      for (let k = 0; k < 3; k++) {
        const d = page.locator('[role="dialog"], [role="alertdialog"]').first();
        if (!(await d.isVisible().catch(() => false))) break;
        note(`[${label}] popup on return visit: ${(await d.innerText()).replace(/\s+/g, " ").slice(0, 160)}`);
        await shot(`return-popup-${k + 1}`);
        await page.keyboard.press("Escape"); await page.waitForTimeout(1000);
      }
      const search = page.locator('input[aria-label="Quick search cards"]');
      await search.fill("Spider-Man");
      await shot("dashboard-search-typed");
      await search.press("Enter");
      await page.waitForTimeout(6000);
      await shot("card-search-results");
      note(`[${label}] card-search text: ${(await page.innerText("body")).replace(/\s+/g, " ").slice(0, 900)}`);
      // The typed text was not carried over; retype it on the Card Search page.
      await page.fill('input[placeholder="e.g. Spider-Man, Hulk"]', "Spider-Man");
      await page.click('button:has-text("Search Cards")');
      await page.waitForTimeout(6000);
      await shot("card-search-retyped");
      note(`[${label}] retyped results: ${(await page.innerText("main").catch(() => page.innerText("body"))).replace(/\s+/g, " ").slice(0, 600)}`);
      const tile = page.getByText('Wall-Crawling', { exact: true }).first();
      await tile.click({ timeout: 15000 });
      await page.waitForSelector('[data-testid="button-add-to-collection"]', { timeout: 20000 });
      await shot("card-detail");
      await page.click('[data-testid="button-add-to-collection"]');
      await page.waitForTimeout(2500);
      await shot("after-add");
      note(`[${label}] after add text: ${(await page.locator('[role="dialog"]').first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300)}`);
      const toasts = await page.locator('[data-state="open"][role="status"], li[role="status"]').allInnerTexts().catch(() => []);
      note(`[${label}] toasts: ${JSON.stringify(toasts)}`);
      for (let k = 0; k < 3; k++) {
        const d = page.locator('[role="dialog"], [role="alertdialog"]').first();
        if (!(await d.isVisible().catch(() => false))) break;
        await page.keyboard.press("Escape"); await page.waitForTimeout(1000);
      }
      await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(6000);
      for (let k = 0; k < 3; k++) {
        const d = page.locator('[role="dialog"], [role="alertdialog"]').first();
        if (!(await d.isVisible().catch(() => false))) break;
        note(`[${label}] popup after first card: ${(await d.innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
        await shot(`post-add-popup-${k + 1}`);
        await page.keyboard.press("Escape"); await page.waitForTimeout(1000);
      }
      await shot("dashboard-after-first-card", true);
      note(`[${label}] dashboard after: ${(await page.innerText("body")).replace(/\s+/g, " ").slice(0, 1400)}`);
    } catch (e) {
      note(`[${label}] ERROR ${e.message.split("\n")[0]}`);
      await shot("error-state");
    }
    await ctx.close();
  }
} finally {
  fs.appendFileSync(`${OUT}/notes.txt`, "\n" + notes.join("\n"));
  await browser.close();
}
