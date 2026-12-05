import express, { type Express } from "express";
import fs from "fs";
import path from "path";

// Shown while a new instance finishes starting (for example during a publish).
// Self-contained apart from a few small images and fonts in client/public/vault-updating,
// which the gate itself serves before startup completes. The page polls /health and
// reloads only once this instance is ready, so the animation never restarts;
// <noscript> keeps the old 3-second refresh as a fallback.
const CARD_COUNT = 8;
const cards = Array.from({ length: CARD_COUNT }, (_, i) => `
          <div class="card" style="--i:${i}">
            <img class="face" src="/vault-updating/card-${i + 1}.webp" alt="" width="220" height="308" decoding="async" onerror="this.remove()" />
            <div class="back"><img src="/vault-updating/mark.webp" alt="" /></div>
          </div>`).join("");

export const STARTUP_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
    <noscript><meta http-equiv="refresh" content="3" /></noscript>
    <meta name="theme-color" content="#08080a" />
    <title>Marvelous Card Vault is updating</title>
    <style>
      /* Self-hosted (latin subset, SIL OFL — see /vault-updating/fonts/LICENSE-*.txt); swap keeps text visible meanwhile. */
      @font-face { font-family: 'Bebas Neue'; font-style: normal; font-weight: 400; font-display: swap; src: url(/vault-updating/fonts/bebas-neue-latin.woff2) format('woff2'); }
      @font-face { font-family: 'Inter'; font-style: normal; font-weight: 400 700; font-display: swap; src: url(/vault-updating/fonts/inter-latin.woff2) format('woff2'); }
      :root { color-scheme: dark; --red: #ef2b2b; --gold: #fbbf24; --r: 330px; --cw: 112px; }
      * { box-sizing: border-box; }
      html, body { height: 100%; }
      body {
        margin: 0; min-height: 100vh; min-height: 100dvh; overflow: hidden;
        display: grid; place-items: center;
        font-family: Inter, ui-sans-serif, system-ui, sans-serif; color: #f5f5f7;
        background:
          radial-gradient(60rem 30rem at 50% 38%, rgba(239, 43, 43, .22), transparent 65%),
          radial-gradient(40rem 22rem at 50% 100%, rgba(251, 191, 36, .07), transparent 70%),
          #08080a;
        padding: env(safe-area-inset-top) 1rem env(safe-area-inset-bottom);
      }
      body::before {
        content: ""; position: fixed; inset: 0; pointer-events: none;
        background-image: linear-gradient(rgba(255,255,255,.025) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.025) 1px, transparent 1px);
        background-size: 44px 44px;
        mask-image: radial-gradient(ellipse at 50% 40%, #000 20%, transparent 70%);
      }
      main { position: relative; width: min(46rem, 100%); text-align: center; }

      /* Card carousel: eight cards on a slowly turning ring around the MCV mark. */
      .stage { height: 360px; perspective: 1300px; perspective-origin: 50% 20%; display: grid; place-items: center; }
      .scene { position: relative; width: var(--cw); height: calc(var(--cw) * 1.4); transform-style: preserve-3d; transform: translateY(-14px) rotateX(-14deg); }
      .ring { position: absolute; inset: 0; transform-style: preserve-3d; animation: spin 30s linear infinite; }
      .card {
        position: absolute; inset: 0; transform-style: preserve-3d;
        transform: rotateY(calc(var(--i) * 45deg)) translateZ(var(--r));
      }
      .face, .back {
        position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 7px;
        backface-visibility: hidden; -webkit-backface-visibility: hidden;
        box-shadow: 0 10px 30px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.12);
      }
      .face { object-fit: cover; background: #15151c; }
      .back {
        transform: rotateY(180deg); display: grid; place-items: center;
        background: radial-gradient(circle at 50% 40%, #3a0d0d, #160606 70%), #160606;
        box-shadow: 0 10px 30px rgba(0,0,0,.6), inset 0 0 0 4px #0b0b0f, inset 0 0 0 5px rgba(239,43,43,.55);
      }
      .back img { width: 46%; opacity: .55; }
      /* Front fallback if a card image cannot load: a sealed vault card. */
      .card::before {
        content: ""; position: absolute; inset: 0; border-radius: 7px;
        backface-visibility: hidden; -webkit-backface-visibility: hidden;
        background: radial-gradient(circle at 50% 40%, #3a0d0d, #160606 70%);
        box-shadow: inset 0 0 0 4px #0b0b0f, inset 0 0 0 5px rgba(239,43,43,.55);
      }
      /* Foil glint travelling across each front. */
      .card::after {
        content: ""; position: absolute; inset: 0; border-radius: 7px; pointer-events: none;
        backface-visibility: hidden; -webkit-backface-visibility: hidden;
        background: linear-gradient(115deg, transparent 35%, rgba(255,255,255,.28) 48%, transparent 60%);
        background-size: 250% 100%; animation: glint 5s ease-in-out infinite; animation-delay: calc(var(--i) * -.62s);
        mix-blend-mode: screen;
      }
      .core {
        position: absolute; left: 50%; top: 50%; width: 132px; height: 132px; margin: -66px 0 0 -66px;
        transform: translateY(-34px) rotateX(16deg) translateZ(-40px); border-radius: 50%; display: grid; place-items: center;
        background: radial-gradient(circle at 50% 40%, #2a0a0a, #0b0b0f 70%);
        box-shadow: 0 0 0 2px rgba(239,43,43,.75), 0 0 46px rgba(239,43,43,.55), inset 0 0 26px rgba(239,43,43,.35);
      }
      .core::before {
        content: ""; position: absolute; inset: -12px; border-radius: 50%;
        background: repeating-conic-gradient(rgba(251,191,36,.75) 0 2deg, transparent 2deg 15deg);
        -webkit-mask: radial-gradient(circle, transparent 69px, #000 70px, #000 75px, transparent 76px);
                mask: radial-gradient(circle, transparent 69px, #000 70px, #000 75px, transparent 76px);
        animation: dial 12s linear infinite reverse;
      }
      .core img { width: 74%; filter: drop-shadow(0 0 10px rgba(239,43,43,.6)); animation: pulse 2.6s ease-in-out infinite; }
      .floor {
        width: min(520px, 90%); height: 40px; margin: -24px auto 0; border-radius: 50%;
        background: radial-gradient(ellipse, rgba(239,43,43,.35), transparent 70%); filter: blur(6px);
      }

      h1 {
        margin: 1.9rem 0 0; font-family: 'Bebas Neue', Impact, 'Arial Narrow', sans-serif; font-weight: 400;
        font-size: clamp(2.2rem, 7vw, 3.4rem); letter-spacing: .04em; line-height: 1;
        transform: skewX(-5deg); text-shadow: 0 0 28px rgba(239,43,43,.45);
      }
      h1 span { color: var(--red); }
      .status { min-height: 1.6em; margin: .8rem 0 0; font-weight: 600; color: var(--gold); letter-spacing: .02em; transition: opacity .35s ease; }
      .status.fade { opacity: 0; }
      .note { margin: .45rem auto 0; max-width: 30rem; color: rgba(255,255,255,.72); line-height: 1.5; font-size: .95rem; }
      .bar { position: relative; width: min(16rem, 70%); height: 5px; margin: 1.35rem auto 0; overflow: hidden; border-radius: 99px; background: rgba(255,255,255,.08); }
      .bar::after {
        content: ""; position: absolute; inset: 0 auto 0 0; width: 40%; border-radius: inherit;
        background: linear-gradient(90deg, transparent, var(--red), var(--gold));
        animation: load 1.6s ease-in-out infinite;
      }

      @keyframes spin { to { transform: rotateY(-360deg); } }
      @keyframes dial { to { transform: rotate(360deg); } }
      @keyframes pulse { 50% { transform: scale(1.06); filter: drop-shadow(0 0 18px rgba(239,43,43,.85)); } }
      @keyframes glint { 0%, 60% { background-position: 150% 0; } 100% { background-position: -100% 0; } }
      @keyframes load { from { transform: translateX(-100%); } to { transform: translateX(250%); } }

      @media (max-width: 640px) { :root { --r: 150px; --cw: 72px; } h1 { margin-top: 1.1rem; } .stage { height: 250px; perspective: 1000px; perspective-origin: 50% 0%; } .scene { transform: translateY(18px) rotateX(-16deg); } .core { width: 104px; height: 104px; margin: -52px 0 0 -52px; }
        .core::before { -webkit-mask: radial-gradient(circle, transparent 55px, #000 56px, #000 60px, transparent 61px); mask: radial-gradient(circle, transparent 55px, #000 56px, #000 60px, transparent 61px); } }
      @media (max-width: 360px) { :root { --r: 124px; --cw: 60px; } }
      @media (prefers-reduced-motion: reduce) {
        .ring, .core::before, .core img, .card::after, .bar::after { animation: none; }
        .ring { transform: rotateY(-22deg); }
        .bar::after { width: 100%; background: linear-gradient(90deg, var(--red), var(--gold)); }
        .status { transition: none; }
      }
    </style>
  </head>
  <body>
    <main>
      <div class="stage" aria-hidden="true">
        <div class="scene">
          <div class="ring">${cards}
          </div>
          <div class="core"><img src="/vault-updating/mark.webp" alt="" onerror="this.remove()" /></div>
        </div>
      </div>
      <div class="floor" aria-hidden="true"></div>
      <h1>The Vault is <span>Updating</span></h1>
      <p class="status" id="status" role="status" aria-live="polite">Polishing the holofoils&hellip;</p>
      <p class="note" id="note">A fresh version of Marvelous Card Vault is coming online. Your collection is safe, and this page reconnects on its own.</p>
      <div class="bar" role="progressbar" aria-label="Updating"></div>
    </main>
    <script>
      (function () {
        var lines = ["Polishing the holofoils\u2026", "Sleeving fresh inserts\u2026", "Sorting the checklists\u2026", "Re-counting every card\u2026", "Dusting off the binders\u2026", "Waking up the vault guards\u2026"];
        var el = document.getElementById("status"), i = 0;
        var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        setInterval(function () {
          i = (i + 1) % lines.length;
          if (still) { el.textContent = lines[i]; return; }
          el.classList.add("fade");
          setTimeout(function () { el.textContent = lines[i]; el.classList.remove("fade"); }, 350);
        }, 3200);
        var started = Date.now();
        setTimeout(function () {
          document.getElementById("note").textContent = "This one is a bigger update than usual. Thanks for hanging in there \u2014 your collection is safe, and this page reconnects on its own.";
        }, 60000);
        if (location.pathname.indexOf("/__dev/") === 0) return; // development preview: no reconnect
        function check() {
          fetch("/health", { cache: "no-store" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (b) { if (b && b.startupComplete) location.reload(); else schedule(); })
            .catch(schedule);
        }
        function schedule() { setTimeout(check, Date.now() - started > 120000 ? 4000 : 2000); }
        schedule();
      })();
    </script>
  </body>
</html>`;

export interface StartupGate {
  markReady(): void;
  isReady(): boolean;
}

interface StartupGateOptions {
  checkDependencies?: () => Promise<boolean>;
}

export function installStartupGate(
  app: Express,
  { checkDependencies = async () => true }: StartupGateOptions = {},
): StartupGate {
  let ready = false;

  // Images and fonts for the update page must load while everything else is gated.
  // Production build: dist/public/vault-updating; development: client/public.
  const pageAssets = [
    path.resolve(import.meta.dirname, "public", "vault-updating"),
    path.resolve(process.cwd(), "client", "public", "vault-updating"),
  ].find((dir) => fs.existsSync(dir));
  if (pageAssets) {
    app.use("/vault-updating", express.static(pageAssets, { maxAge: "1d" }));
    app.use("/vault-updating", (_req, res) => { res.sendStatus(404); });
  }

  app.get("/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      status: "alive",
      startupComplete: ready,
      message: ready
        ? "Marvelous Card Vault API is running"
        : "Marvelous Card Vault is starting",
      timestamp: new Date().toISOString(),
      version: "1.0.0",
    });
  });

  // Development-only preview of the update page (no reconnect loop).
  if (process.env.NODE_ENV !== "production") {
    app.get("/__dev/vault-updating", (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.status(200).type("html").send(STARTUP_PAGE);
    });
  }

  app.get("/ready", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const dependenciesReady = ready ? await checkDependencies() : false;
    const fullyReady = ready && dependenciesReady;
    res.status(fullyReady ? 200 : 503).json({ ready: fullyReady });
  });

  app.get("/", (_req, res, next) => {
    if (ready) return next();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", "2");
    return res.status(200).type("html").send(STARTUP_PAGE);
  });

  app.use("/api", (_req, res, next) => {
    if (ready) return next();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", "2");
    return res.status(503).json({
      message: "The Vault is updating. Please retry in a moment.",
      code: "APP_STARTING",
    });
  });

  // Browser deep links (for example /feed or /collection) must receive the
  // same handoff as /. Without this gate, Express can finish the request with
  // a plain 404 before the SPA catch-all is registered.
  app.use((req, res, next) => {
    if (ready) return next();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", "2");

    if ((req.method === "GET" || req.method === "HEAD") && req.accepts("html")) {
      return res.status(200).type("html").send(STARTUP_PAGE);
    }

    return res.status(503).json({
      message: "The Vault is updating. Please retry in a moment.",
      code: "APP_STARTING",
    });
  });

  return {
    markReady() {
      ready = true;
    },
    isReady() {
      return ready;
    },
  };
}