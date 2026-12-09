import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { AppLayout } from "@/App";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import Dashboard from "@/pages/dashboard";
import { queryClient } from "@/lib/queryClient";
import { useAppStore } from "@/lib/store";
import { computeXpProgress } from "@shared/xp";
import trending from "./dashboard-fixtures.json";
import { vaultIntelPreview } from "./vault-intel-fixtures";
import intelFacts from "./vault-intel-facts.json";

// DEV-ONLY preview mounted from main.tsx at /__dev/dashboard (eliminated from
// the published build, like /__dev/vault). Renders the REAL dashboard components with
// SAMPLE data by answering its GET requests locally; no auth bypass.
//   ?scenario=default | empty | max | huge | slow   (+ &settled)
//   &path=/browse renders the same page under another route to show the
//   regular (light) header is unchanged outside the dashboard.
//   &facts=large | milestone | single | none   real Vault Intel facts (catalog
//   data captured read-only from production) served as /api/vault-intel.
const params = new URLSearchParams(window.location.search);
const scenario = params.get("scenario") ?? "default";

const xpTotal = scenario === "max" ? 70_000 : scenario === "empty" ? 0 : scenario === "huge" ? 41_250 : scenario === "starter" ? 1_140 : 8_782;
const xp = {
  ...computeXpProgress(xpTotal),
  breakdown: { badgeXp: Math.round(xpTotal * 0.3), imageXp: Math.round(xpTotal * 0.2), cardXp: Math.round(xpTotal * 0.45), shareXp: Math.round(xpTotal * 0.05), totalXp: xpTotal },
  recentXpEvents: [],
};
const stats =
  scenario === "empty" ? { totalCards: 0, totalValue: 0, wishlistCount: 0 }
  : scenario === "huge" ? { totalCards: 184_532, totalValue: 2_486_913.4, wishlistCount: 12_408 }
  : scenario === "starter" ? { totalCards: 94, totalValue: 412.6, wishlistCount: 3 }
  : { totalCards: 2922, totalValue: 34548.83, wishlistCount: 36 };
const badges = Array.from({ length: scenario === "empty" ? 0 : scenario === "huge" ? 142 : scenario === "starter" ? 6 : 29 }, (_, i) => ({ id: i }));
const recent = (trending as any[]).slice(0, 6).map((c, i) => ({ id: i + 1, cardId: c.id, cardName: c.name, cardNumber: c.cardNumber, frontImageUrl: c.frontImageUrl, setName: c.setName, isInsert: c.isInsert }));

const routes: Record<string, unknown> = {
  "/api/stats": stats,
  "/api/user/xp-summary": xp,
  "/api/social/user-badges": badges,
  "/api/trending-cards": trending,
  "/api/recent-cards": scenario === "empty" ? [] : recent,
  "/api/collection": [],
  "/api/wishlist": [],
  "/api/vault-intel": (intelFacts as any)[params.get("facts") ?? "large"] ?? { day: "2026-12-09", insights: [] },
  "/api/card-sets": [{ id: 1, name: "1992 Marvel Masterpieces" }, { id: 2, name: "1995 Flair Marvel Annual" }],
};

const realFetch = window.fetch.bind(window);
const previewFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, window.location.origin).pathname;
  if (path in routes) {
    if (scenario === "slow") await new Promise((r) => setTimeout(r, 2500));
    return new Response(JSON.stringify(routes[path]), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (path.startsWith("/api/")) return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  return realFetch(input as any, init);
};

export function mountDashboardPreview() {
  window.fetch = previewFetch as typeof window.fetch;
  // The power-up plays on every mount; ?settled shows the end state at once.
  if (params.has("settled")) (window as any).__mcvSettledPreview = true;
  // ?intel=<insight type>|single swaps Today's Mission for the Vault Intel design preview.
  if (params.get("intel")) (window as any).__mcvVaultIntelPreview = vaultIntelPreview(params.get("intel")!, scenario);
  const { hook } = memoryLocation({ path: params.get("path") ?? "/" });
  useAppStore.setState({ currentUser: { id: 1, name: "Josh Sample", username: "sample-collector", email: "", avatar: "", isAdmin: false, imageAdmin: false, plan: "SUPER_HERO", subscriptionStatus: "active", onboardingComplete: false, totalLogins: 6 } as any });
  createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={queryClient}><TooltipProvider>
      <Router hook={hook}>
        <AppLayout>
          <Dashboard />
        </AppLayout>
        <div className="fixed bottom-0 right-0 z-[60] bg-amber-300 text-black text-[10px] font-semibold px-2 py-0.5 pointer-events-none">PREVIEW · sample data · dev only</div>
      </Router><Toaster />
    </TooltipProvider></QueryClientProvider>,
  );
}
