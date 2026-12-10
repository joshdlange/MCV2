import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router, Route } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import SharedWishlist from "@/pages/shared-wishlist";
import realWishlist from "./wishlist-share-fixture.json";

// DEV-ONLY preview mounted from main.tsx at /__dev/wishlist-share (eliminated
// from the published build). Renders the REAL shared Wishlist page with a
// read-only snapshot of a live shared wishlist; nothing touches the server.
//   ?scenario=real | single | edge (no images, alphanumeric, many parallels) | large | revoked
//   &card=ID → open that card's details
const params = new URLSearchParams(window.location.search);
const scenario = params.get("scenario") ?? "real";
const TOKEN = "PREVIEW";

type Fixture = typeof realWishlist;
function build(): Fixture | null {
  const cards = realWishlist.cards;
  if (scenario === "revoked") return null;
  if (scenario === "single") return { ...realWishlist, cards: cards.slice(0, 1), stats: { totalCards: 1 } };
  if (scenario === "edge") {
    const edge = cards.filter((c) => c.setName?.includes("Carved") || c.mainSetName?.startsWith("2022"))
      .map((c, i) => (i % 4 === 0 ? { ...c, frontImageUrl: null } : c));
    const extra = ["AU-24", "AU-3", "A1-11", "A1-2"].map((n, i) => ({
      ...cards[0], id: 900000 + i, cardNumber: n, name: `Sample Autograph ${n}`, frontImageUrl: null,
      setName: "1993 SkyBox Marvel Masterpieces - Autographs", year: 1993, mainSetName: "1993 SkyBox Marvel Masterpieces",
    }));
    const all = [...edge, ...extra];
    return { ...realWishlist, cards: all, stats: { totalCards: all.length } };
  }
  if (scenario === "large") {
    const all = Array.from({ length: 6 }, (_, k) => cards.map((c) => ({ ...c, id: c.id * 10 + k, year: (c.year ?? 2000) - k * 3, mainSetName: `${c.mainSetName} ${k ? `Vol ${k}` : ""}`.trim() }))).flat();
    return { ...realWishlist, cards: all, stats: { totalCards: all.length } };
  }
  return realWishlist;
}

export function mountWishlistSharePreview() {
  const data = build();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryDefaults([`/api/wishlist-share/${TOKEN}`], {
    queryFn: async () => {
      if (!data) throw Object.assign(new Error("410: This share link has been revoked"), { status: 410 });
      return data;
    },
  });
  const { hook } = memoryLocation({ path: `/wishlist-share/${TOKEN}` });
  createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={client}>
      <Router hook={hook}>
        <Route path="/wishlist-share/:token" component={SharedWishlist} />
      </Router>
    </QueryClientProvider>,
  );
  const open = params.get("card");
  if (open) {
    const click = () => {
      const el = document.querySelector<HTMLElement>(`[data-testid="shared-wishlist-card-${open}"]`);
      if (el) el.click(); else setTimeout(click, 100);
    };
    setTimeout(click, 300);
  }
}
