// Dev-only browser QA for My Collection favorites using a real temporary collector.
// Needs the dev server (:5000) and Vite preview harness (:5173: npx vite --port 5173).
// Creates a Firebase + dev DB collector with 4 cards across 3 subsets, drives the
// real UI (API calls carry the collector's real ID token), then removes everything.
// Usage: node scripts/dev/favorites-ui-qa.mjs
import admin from "firebase-admin";
import pg from "pg";
import { chromium } from "playwright-core";

const results = [];
const check = (name, cond, extra = "") => results.push(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const stamp = Date.now().toString(36);
const uid = `qa-favui-${stamp}`;
let userId;
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });

try {
  const custom = await admin.auth().createCustomToken(uid);
  const { idToken } = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${process.env.VITE_FIREBASE_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }),
  })).json();
  userId = (await db.query("INSERT INTO users (firebase_uid, username, email, onboarding_complete) VALUES ($1,$2,$3,true) RETURNING id",
    [uid, `qa_favui_${stamp}`.slice(0, 20), `${uid}@example.invalid`])).rows[0].id;
  // Three subsets with images: two cards in the first, one in each other.
  const sets = (await db.query(`SELECT cs.id, cs.name, (array_agg(c.id ORDER BY c.id))[1:2] ids FROM card_sets cs JOIN cards c ON c.set_id = cs.id
    WHERE c.archived_at IS NULL AND c.front_image_url IS NOT NULL AND cs.archived_at IS NULL AND cs.main_set_id IS NOT NULL
    GROUP BY cs.id HAVING count(*) >= 2 ORDER BY cs.id LIMIT 3`)).rows;
  const cardIds = [sets[0].ids[0], sets[0].ids[1], sets[1].ids[0], sets[2].ids[0]];
  for (const [i, id] of cardIds.entries()) await db.query("INSERT INTO user_collections (user_id, card_id, condition, quantity) VALUES ($1,$2,'Near Mint',$3)", [userId, id, i === 0 ? 3 : 1]);
  const before = (await db.query("SELECT card_id, quantity FROM user_collections WHERE user_id=$1 ORDER BY card_id", [userId])).rows;

  for (const [label, width] of [["phone", 390], ["desktop", 1280]]) {
    await db.query("DELETE FROM user_favorite_sets WHERE user_id=$1", [userId]);
    await db.query("UPDATE user_collections SET is_favorite=false WHERE user_id=$1", [userId]);
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    await ctx.route("http://127.0.0.1:5173/**", (r) => {
      const u = r.request().url();
      if (!/:5173\/(api|uploads|badge_images)\//.test(u)) return r.continue();
      return r.continue({ url: u.replace(":5173/", ":5000/"), headers: { ...r.request().headers(), authorization: `Bearer ${idToken}` } });
    });
    const page = await ctx.newPage();
    const open = async () => { await page.goto("http://127.0.0.1:5173/__dev/profile?page=/my-collection&live", { waitUntil: "networkidle", timeout: 90000 }).catch(() => {}); await page.waitForTimeout(3000); };
    const tileStars = () => page.locator('button[aria-label*="favorite subsets"]');
    const order = async () => (await tileStars().evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))));
    const favBtn = page.getByTestId("button-favorites-filter");
    await open();
    const first = await order();
    check(`[${label}] overview shows 3 subsets`, first.length === 3, String(first.length));
    // Favorite the subset currently shown last.
    const last = tileStars().nth(2);
    const lastLabel = await last.getAttribute("aria-label");
    let req = page.waitForResponse((r) => r.url().includes("/api/favorite-sets/") && r.request().method() === "PUT");
    await last.click(); const put = await req;
    await page.waitForTimeout(800);
    const after = await order();
    check(`[${label}] favorite saved to account`, put.status() < 300, String(put.status()));
    check(`[${label}] favorited subset moves to top without refresh`, after[0]?.startsWith("Remove") && after[0].includes(lastLabel.replace(/^Add | to favorite subsets$/g, "")), after[0]);
    check(`[${label}] subset star turns gold`, (await tileStars().first().getAttribute("class")).includes("bg-yellow-500"));
    check(`[${label}] subset favorite did not favorite cards`, Number((await db.query("SELECT count(*) FROM user_collections WHERE user_id=$1 AND is_favorite", [userId])).rows[0].count) === 0);
    // Favorites filter.
    await favBtn.click(); await page.waitForTimeout(600);
    check(`[${label}] filter on: button pressed`, (await favBtn.getAttribute("aria-pressed")) === "true");
    const bg = await favBtn.evaluate((e) => getComputedStyle(e).backgroundColor + " " + getComputedStyle(e).borderColor);
    check(`[${label}] filter on: gold active state`, /rgb\((2[0-5]\d), (1[5-9]\d|2\d\d), (\d{1,2}|1[0-4]\d)\)/.test(bg), bg);
    check(`[${label}] filter on: only favorited subset`, (await order()).length === 1);
    check(`[${label}] filter on: count summary`, (await page.getByTestId("text-favorites-summary").innerText()).includes("Showing 1 favorite subset"));
    await favBtn.click(); await page.waitForTimeout(600);
    check(`[${label}] filter off: full collection restored`, (await order()).length === 3);
    // Persistence across a fresh session.
    await open();
    check(`[${label}] favorite persists after reload`, (await order())[0]?.startsWith("Remove"));
    // Unfavorite -> empty state with filter on.
    req = page.waitForResponse((r) => r.url().includes("/api/favorite-sets/") && r.request().method() === "DELETE");
    await tileStars().first().click(); await req; await page.waitForTimeout(600);
    await favBtn.click(); await page.waitForTimeout(600);
    check(`[${label}] no favorites: empty state shown`, (await page.locator('[data-testid^="empty-favorites"]').count()) === 1);
    await favBtn.click(); await page.waitForTimeout(400);
    // Card favorites inside the 2-card subset.
    // Open the subset tile that holds 2 owned cards (tile text includes its owned count).
    const tiles = page.locator('div.cursor-pointer:has(button[aria-label*="favorite subsets"])');
    const texts = await tiles.allInnerTexts();
    const idx = texts.findIndex((t) => /(^|\D)2\s*(\/|of|cards|owned)/i.test(t));
    if (idx < 0) console.log("tile texts:", JSON.stringify(texts));
    await tiles.nth(Math.max(idx, 0)).locator("img, span").first().click({ timeout: 8000 });
    await page.waitForTimeout(2500);
    await page.locator('button[aria-label="Grid view"]').click(); await page.waitForTimeout(1500);
    const cardStars = page.locator('button[aria-label="Add card to favorites"]:visible');
    check(`[${label}] subset opens with its 2 cards`, (await cardStars.count()) === 2, String(await cardStars.count()));
    await cardStars.first().click(); await page.waitForTimeout(1500);
    check(`[${label}] card favorite shows immediately`, (await page.locator('button[aria-label="Remove card from favorites"]:visible').count()) === 1);
    await favBtn.click(); await page.waitForTimeout(800);
    check(`[${label}] card filter shows only the favorite card`, (await page.locator('button[aria-label*="card from favorites"]:visible').count()) === 1);
    check(`[${label}] card filter count`, (await page.getByTestId("text-favorites-summary").innerText().catch(() => "")).includes("Showing 1 favorite card"));
    const favName = (await page.locator('button[aria-label="Remove card from favorites"]:visible').first().locator("xpath=ancestor::div[contains(@class,'rounded')][.//h3 or .//p][1]").innerText().catch(() => "")).split("\n").find((t) => t.trim().length > 2) || "";
    const search = page.getByPlaceholder(/Search your collection/);
    await search.fill("zzzz-no-match"); await page.waitForTimeout(1200);
    check(`[${label}] favorites + search with no match shows nothing`, (await page.locator('button[aria-label*="card from favorites"]:visible').count()) === 0);
    await search.fill(favName.trim().slice(0, 6)); await page.waitForTimeout(1200);
    check(`[${label}] favorites + search finds the favorite card`, (await page.locator('button[aria-label="Remove card from favorites"]:visible').count()) === 1, favName.trim().slice(0, 6));
    await search.fill(""); await page.waitForTimeout(800);
    check(`[${label}] card favorite did not favorite the subset`, Number((await db.query("SELECT count(*) FROM user_favorite_sets WHERE user_id=$1", [userId])).rows[0].count) === 0);
    await page.screenshot({ path: `/tmp/favorites-ui-${label}.png` });
    await ctx.close();
  }
  const afterRows = (await db.query("SELECT card_id, quantity FROM user_collections WHERE user_id=$1 ORDER BY card_id", [userId])).rows;
  check("ownership and quantities unchanged", JSON.stringify(before) === JSON.stringify(afterRows));
} catch (e) {
  check("script ran", false, e.message.split("\n")[0]);
} finally {
  await browser.close();
  if (userId) { await db.query("DELETE FROM user_favorite_sets WHERE user_id=$1", [userId]); await db.query("DELETE FROM user_collections WHERE user_id=$1", [userId]); await db.query("DELETE FROM users WHERE id=$1", [userId]); }
  await admin.auth().deleteUser(uid).catch(() => {});
  await db.end();
  console.log(results.join("\n"));
  console.log(`${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
  process.exit(0);
}
