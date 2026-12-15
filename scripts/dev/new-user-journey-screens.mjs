// Dev-only: walk the REAL new-collector journey on the built app (:5000) with a
// temporary email/password account, capturing desktop + phone screenshots.
// Runs against the dev database; welcome emails are skipped outside production.
// Removes the temporary Firebase accounts and dev DB rows afterwards.
// Usage: node scripts/dev/new-user-journey-screens.mjs [outDir]
import admin from "firebase-admin";
import pg from "pg";
import fs from "node:fs";
import { chromium } from "playwright-core";

const OUT = process.argv[2] || "generated-artifacts/new-user-journey";
fs.mkdirSync(OUT, { recursive: true });
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const BASE = "http://127.0.0.1:5000";
const notes = [];
const note = (s) => { notes.push(s); console.log(s); };
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });
const created = [];

async function journey(label, viewport, isMobile) {
  const stamp = Date.now().toString(36);
  const email = `qa-journey-${label}-${stamp}@example.com`;
  created.push(email);
  const ctx = await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", (r) => { if (r.url().includes("/api/") && r.method() !== "GET") requests.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  let n = 0;
  const shot = async (name, full = false) => {
    await page.waitForTimeout(1200);
    const file = `${OUT}/${label}-${String(++n).padStart(2, "0")}-${name}.png`;
    await page.screenshot({ path: file, fullPage: full });
    note(`[${label}] ${name}: ${page.url().replace(BASE, "")}`);
  };
  const t0 = Date.now();
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="tab-signup"]', { timeout: 60000 });
  await shot("signed-out-landing");
  await page.click('[data-testid="tab-signup"]');
  await page.fill('[data-testid="input-signup-name"]', "Peter Parker");
  await page.fill('[data-testid="input-signup-email"]', email);
  await page.fill('[data-testid="input-signup-password"]', "QaJourney!2026");
  await page.fill('[data-testid="input-signup-confirm-password"]', "QaJourney!2026");
  await shot("create-account-form");
  await page.click('[data-testid="checkbox-tos"]');
  await page.click('[data-testid="button-signup"]');
  await page.waitForSelector('[data-testid="input-username"]', { timeout: 60000 });
  await shot("account-setup", true);
  await page.fill('[data-testid="input-username"]', `qa_${label}_${stamp}`.slice(0, 20));
  await page.click('[data-testid="button-complete"]');
  await page.waitForTimeout(4000);
  await shot("after-setup");
  // Record any follow-up prompts (tour, heard-about, popups) as they appear.
  for (let i = 0; i < 4; i++) {
    const dialog = page.locator('[role="dialog"], [role="alertdialog"]').first();
    if (!(await dialog.isVisible().catch(() => false))) break;
    const text = (await dialog.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    note(`[${label}] popup ${i + 1}: ${text}`);
    await shot(`popup-${i + 1}`);
    const close = dialog.locator('button:has-text("Skip"), button:has-text("Maybe later"), button:has-text("Not now"), button:has-text("Close"), button[aria-label="Close"], button:has-text("Got it"), button:has-text("Continue")').first();
    if (await close.isVisible().catch(() => false)) await close.click(); else await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
  }
  await shot("empty-dashboard", true);
  const bodyText = (await page.innerText("body")).replace(/\s+/g, " ");
  note(`[${label}] dashboard text: ${bodyText.slice(0, 1500)}`);

  await page.goto(`${BASE}/browse`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(4000);
  await shot("browse-cards", true);
  note(`[${label}] browse text: ${(await page.innerText("body")).replace(/\s+/g, " ").slice(0, 1200)}`);

  const search = page.locator('input[type="search"], input[placeholder*="earch" i]').first();
  await search.waitFor({ timeout: 20000 });
  note(`[${label}] search placeholder: ${await search.getAttribute("placeholder")}`);
  await search.click();
  await search.fill("Spider-Man");
  await page.waitForTimeout(2500);
  await shot("search-typed");
  await search.press("Enter");
  await page.waitForTimeout(5000);
  await shot("search-results", true);
  note(`[${label}] search results url/text: ${page.url().replace(BASE, "")} ${(await page.innerText("body")).replace(/\s+/g, " ").slice(0, 1000)}`);

  fs.writeFileSync(`${OUT}/${label}-search.html`, await page.content());
  return { page, ctx, shot, requests, email, t0 };
}

try {
  for (const [label, viewport, isMobile] of [["desktop", { width: 1280, height: 860 }, false], ["phone", { width: 390, height: 844 }, true]]) {
    const r = await journey(label, viewport, isMobile).catch(async (e) => { note(`[${label}] ERROR ${e.message.split("\n")[0]}`); return null; });
    if (r) { note(`[${label}] writes so far: ${r.requests.join(", ")}`); await r.ctx.close(); }
  }
} finally {
  fs.writeFileSync(`${OUT}/notes.txt`, notes.join("\n"));
  await browser.close();
  fs.writeFileSync(`${OUT}/accounts.json`, JSON.stringify(created));
  // Keep dev DB rows until the add-card stage is captured; part 2 removes them.
  await db.end();
}
