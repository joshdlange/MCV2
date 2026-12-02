// Dev-only layout check: reports text that spills out of, is clipped by, or is squeezed inside its box.
// Needs the Vite dev server on :5173 (npx vite --port 5173) and the /__dev/profile preview harness.
// Collector profile: use an empty route, e.g. {"p":"","q":"scenario=owner"} (page=/collectors/... shows "not found").
// Usage: node scripts/dev/text-overflow-check.mjs '{"routes":[{"p":"/browse","q":"","clicks":["text=..."]}],"widths":[320,390,768,1024,1280,1440]}'
import { chromium } from "playwright-core";
const { routes, widths } = JSON.parse(process.argv[2]);
const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });
for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, reducedMotion: "reduce", hasTouch: w < 640 });
  for (const pre of ["uploads", "badge_images", "api"]) await ctx.route(`http://127.0.0.1:5173/${pre}/**`, (r) => r.continue({ url: r.request().url().replace(":5173/", ":5000/") }));
  for (const j of routes) {
    const page = await ctx.newPage();
    try {
    await page.goto((j.p ? `http://127.0.0.1:5173/__dev/profile?page=${encodeURIComponent(j.p)}${j.q ? "&" + j.q : ""}` : `http://127.0.0.1:5173/__dev/profile?${j.q ?? ""}`), { waitUntil: "networkidle", timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(j.wait ?? 2500);
    for (const c of j.clicks ?? []) { try { await page.click(c, { timeout: 6000 }); } catch { } await page.waitForTimeout(900); }
    const issues = await page.evaluate(() => {
      document.querySelectorAll(".bg-amber-300.fixed").forEach((x) => x.remove());
      const out = [];
      const vw = document.documentElement.clientWidth;
      const boxy = (cs) => { const m = cs.backgroundColor.match(/[\d.]+/g); const bg = (m && (m[3] === undefined || +m[3] > 0.05)) || cs.backgroundImage !== "none"; const bd = parseFloat(cs.borderLeftWidth) > 0 || parseFloat(cs.borderRightWidth) > 0; return bg || bd; };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const seen = new Set();
      while (walker.nextNode()) {
        const t = walker.currentNode; if (!t.textContent.trim()) continue;
        const el = t.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
        if (el.closest("[aria-hidden=true],.sr-only,script,style,svg,[data-spill-ok]")) continue;
        const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0) continue;
        const r = document.createRange(); r.selectNodeContents(t); const tr = r.getBoundingClientRect();
        if (tr.width < 2 || tr.height < 2) continue;
        if (el.closest("[style*='transform'],.animate-marquee")) {}
        // text clipped by its own element without ellipsis
        let p = el, reason = null, box = null;
        while (p && p !== document.body) {
          const pcs = getComputedStyle(p);
          if (/(auto|scroll)/.test(pcs.overflowX)) break; // intentional scroller
          if (pcs.textOverflow === "ellipsis" || pcs.webkitLineClamp !== "none" && pcs.webkitLineClamp) break;
          const pr = p.getBoundingClientRect();
          if (p !== el || boxy(pcs) || /(hidden|clip)/.test(pcs.overflowX)) {
            if (boxy(pcs) || /(hidden|clip)/.test(pcs.overflowX)) {
              const pad = 0.5;
              if (tr.left < pr.left - pad || tr.right > pr.right + pad || tr.top < pr.top - 6 || tr.bottom > pr.bottom + 6) {
                reason = /(hidden|clip)/.test(pcs.overflowX) ? "clipped" : "spills"; box = p;
              }
              break;
            }
          }
          p = p.parentElement;
        }
        const fsz = parseFloat(cs.fontSize) || 14;
        const tops = new Set([...r.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top)));
        const txt = t.textContent.trim();
        if (!reason && tops.size >= 3 && tr.width < fsz * 3.2 && txt.length > 4) { reason = "squeezed"; }
        const er = el.getBoundingClientRect();
        if (!reason && cs.textOverflow === "ellipsis" && er.width < fsz * 3 && txt.length > 4) { reason = "squeezed"; }
        if (!reason && (er.right > vw + 1 || er.left < -1) && er.right > 0 && er.left < vw && !el.closest("[role=dialog]") && !(() => { for (let q = el.parentElement; q; q = q.parentElement) if (/(auto|scroll)/.test(getComputedStyle(q).overflowX)) return true; return false; })()) reason = "offscreen";
        if (reason) {
          const d = (box ?? el).getBoundingClientRect();
          // ignore content hidden off-canvas (closed drawers, carousels)
          if (d.right < 0 || d.left > vw) continue;
          out.push(`${reason} "${t.textContent.trim().slice(0, 28)}" in ${(box ?? el).tagName}.${String((box ?? el).className).slice(0, 60)} by L${Math.round(d.left - tr.left)} R${Math.round(tr.right - d.right)} T${Math.round(d.top - tr.top)} B${Math.round(tr.bottom - d.bottom)} @${Math.round(d.width)}w`);
        }
      }
      return [...new Set(out)];
    });
    console.log(`${w} ${j.p}${j.q ? "?" + j.q : ""}${j.clicks ? " +" + j.clicks.join(",") : ""}: ${issues.length}`);
    for (const i of issues.slice(0, 15)) console.log("    " + i);
    } catch (e) { console.log(`${w} ${j.p}: ERROR ${String(e).slice(0, 80)}`); }
    await page.close().catch(() => {});
  }
  await ctx.close();
}
await browser.close();
