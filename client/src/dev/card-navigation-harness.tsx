// Standalone phone-preview fixture. No app routes, auth changes or server writes.
import { useState, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAppStore } from "@/lib/store";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import { SharedWishlistCardDialog } from "@/components/sharing/shared-wishlist-card-dialog";
import type { CardWithSet } from "@shared/schema";
import { valueFixtureCards } from "./value-fixtures";

import { Router, Route } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { CardGrid } from "@/components/cards/card-grid";
import MyCollection from "@/pages/my-collection";
import Wishlist from "@/pages/wishlist";
import SharedWishlist from "@/pages/shared-wishlist";
import SharedPcBinder from "@/pages/shared-pc-binder";
import SharedBinder from "@/pages/shared-binder";
import PcBinderDetail from "@/pages/pc-binder-detail";
import { RecentCards } from "@/components/dashboard/recent-cards";

const mode = new URLSearchParams(location.search).get("view");
// Simulate a touch-primary tablet in desktop screenshot browsers.
if (mode === "tablet" || mode === "tablet-test") {
  const match = window.matchMedia.bind(window);
  window.matchMedia = (query) =>
    match(query.includes("(pointer: coarse)") ? "all" : query);
}
const cards = valueFixtureCards.slice(0, 5).map(
  (row, i) =>
    ({
      ...row,
      name: ["Wolverine", "Spider-Man", "Storm", "Silver Surfer", "Deadpool"][i],
      frontImageUrl: `/vault-updating/card-${[2, 1, 8, 4, 5][i]}.webp`,
      backImageUrl: valueFixtureCards[i + 1].frontImageUrl,
      setName: row.set.name,
      estimatedValue: "12.50",
    }) as unknown as CardWithSet & { setName: string },
);
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let owned = [{ id: 22, cardId: 102, quantity: 2 }];
let wishes: { id: number; cardId: number }[] = [];
const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: Infinity,
      queryFn: ({ queryKey }) => {
        if (queryKey[0] === "/api/collection") return owned;
        if (queryKey[0] === "/api/wishlist") return wishes;
        return [];
      },
    },
  },
});
// The simulated viewer lives only in this document, never in the persisted store.
useAppStore.persist.setOptions({
  storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});
useAppStore.setState({
  isAdminMode: false,
  currentUser: {
    id: -1,
    name: "Example",
    email: "",
    avatar: "",
    isAdmin: false,
    imageAdmin: false,
    plan: mode === "lists" ? "SUPER_HERO" : "SIDE_KICK",
    subscriptionStatus: "",
    onboardingComplete: true,
    totalLogins: 1,
  },
});
document.documentElement.classList.add("mcv-collector");
window.fetch = async (input, init) => {
  const url = String(input),
    method = init?.method;
  const data = JSON.parse(String(init?.body || "{}"));
  if (url.startsWith("/api/card-pricing/") && method === "GET") {
    const id = Number(url.split("/").pop());
    await delay(id === 101 ? 65 : 1);
    return Response.json({
      avgPrice: id - 89.5,
      salesCount: 3,
      lastFetched: "2026-12-28T18:00:00Z",
    });
  }
  if (url.startsWith("/api/cards/") && method === "GET") {
    const row = cards.find((c) => url === `/api/cards/${c.id}`);
    await delay(row?.id === 104 ? 50 : 2);
    if (row) return Response.json(row);
  }
  await delay(16);
  if (url === "/api/collection" && method === "POST") {
    const item = { id: 33, cardId: data.cardId, quantity: 1 };
    owned = [...owned, item];
    return Response.json(item);
  }
  if (url === "/api/collection/33" && method === "PATCH") {
    owned = owned.map((item) => (item.id === 33 ? { ...item, ...data } : item));
    return Response.json(owned.at(-1));
  }
  if (url === "/api/wishlist" && method === "POST") {
    wishes = [{ id: 81, cardId: data.cardId }];
    return Response.json(wishes[0]);
  }
  if (url === "/api/wishlist/81" && method === "DELETE") {
    wishes = [];
    return Response.json({});
  }
  return new Response("Fixture only", { status: 403 });
};
export function CardPreview() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (mode === "test" || mode === "tablet-test") void exercise();
  }, []);
  if (lists)
    return (
      <QueryClientProvider client={client}>
        <ListChecks />
      </QueryClientProvider>
    );
  return (
    <QueryClientProvider client={client}>
      <button className="p-4" onClick={() => setOpen(true)}>
        Card navigation · Reopen simulation
      </button>
      {open &&
        (mode === "public" ? (
          <SharedWishlistCardDialog
            card={cards[1]}
            sequence={cards}
            onClose={() => setOpen(false)}
          />
        ) : (
          <CardDetailModal
            card={cards[1]}
            isOpen
            onClose={() => setOpen(false)}
            sequence={cards.slice(0, 3)}
            pagination={{
              total: 5,
              load: async () => ({ rows: [103, 104, 105], more: false }),
            }}
          />
        ))}
    </QueryClientProvider>
  );
}

async function exercise() {
  const el = (id: string) =>
    document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const img = () => el("card-detail-image") as HTMLImageElement;
  const arrow = (side: string) =>
    document.querySelector<HTMLButtonElement>(`[aria-label="${side} card"]`)!;
  const mobile =
    window.innerWidth <= 640 || matchMedia("(pointer: coarse)").matches;
  const step = (side: string) => {
    if (!mobile) return arrow(side).click();
    const target =
      img() || document.querySelector<HTMLElement>("[role=dialog]")!;
    key(side === "Next" ? "ArrowRight" : "ArrowLeft", target);
  };
  const key = (key: string, target: HTMLElement = img()) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  const wait = async (check: () => boolean) => {
    for (let i = 0; i < 60; i++) {
      if (check()) return;
      await delay(4);
    }
    throw Error("timeout");
  };
  const checks: string[] = [];
  const check = (name: string, ok: boolean) => {
    if (!ok) throw Error(name);
    checks.push(name);
  };
  function touch(x: number, y: number, x2: number, y2: number, n = 1) {
    for (const type of ["touchstart", "touchmove", "touchend"]) {
      const finger = {
        clientX: type === "touchstart" ? x : x2,
        clientY: type === "touchstart" ? y : y2,
        identifier: 1,
      };
      img().dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), {
          touches: type === "touchend" ? [] : Array(n).fill(finger),
          changedTouches: [finger],
        }),
      );
    }
  }
  let error = "";
  try {
    await wait(() => !!img());
    check("position", document.body.textContent!.includes("2 of 5"));
    check(
      "width",
      document.documentElement.scrollWidth <= innerWidth &&
        el("card-detail-scroll")!.scrollWidth <=
          el("card-detail-scroll")!.clientWidth,
    );
    check(
      "layout",
      mobile
        ? !arrow("Next") &&
            !arrow("Previous") &&
            document
              .querySelector("[data-peek=previous] img")
              ?.getAttribute("src") === cards[0].frontImageUrl &&
            document
              .querySelector("[data-peek=next] img")
              ?.getAttribute("src") === cards[2].frontImageUrl
        : !!arrow("Next") && !document.querySelector("[data-peek]"),
    );
    el("button-flip-card")!.click();
    await delay(5);
    check("flip", img().alt.endsWith("back"));
    touch(180, 180, 172, 185);
    touch(180, 180, 120, 280);
    touch(180, 180, 80, 180, 2);
    touch(5, 180, 130, 180);
    await delay(5);
    check("tap, scroll, pinch, edge ignored", img().alt.endsWith("back"));
    if (mobile) touch(120, 180, 230, 180);
    else arrow("Previous").click();
    await delay(6);
    check("right and front reset", img().alt === "Wolverine");
    check(
      "first bound",
      mobile
        ? !document.querySelector("[data-peek=previous]") &&
            !!document.querySelector("[data-peek=next]")
        : arrow("Previous").getAttribute("aria-disabled") === "true",
    );
    key("ArrowRight");
    await delay(5);
    check("keyboard", img().alt === "Spider-Man");
    const field = document.createElement("input");
    el("card-detail-scroll")!.append(field);
    check("text input", key("ArrowLeft", field));
    field.remove();
    el("card-detail-scroll")!.scrollTop = 85;
    check("scrollable", el("card-detail-scroll")!.scrollTop > 0);
    if (mobile) touch(230, 180, 120, 184);
    else arrow("Next").click();
    await delay(6);
    check("left", img().alt === "Storm");
    el("button-add-to-collection")!.click();
    await delay(5);
    key("ArrowLeft");
    await wait(
      () =>
        !!el("button-quantity-increase") &&
        el("card-detail-actions")?.getAttribute("aria-busy") === "false",
    );
    check(
      "add and lock",
      owned.at(-1)?.cardId === 103 && img().alt === "Storm",
    );
    el("button-quantity-increase")!.click();
    await wait(() => el("text-quantity")?.innerText === "2");
    check("quantity", owned[1].quantity === 2 && owned[0].quantity === 2);
    el("button-add-to-wishlist")!.click();
    await wait(() => !!el("button-remove-from-wishlist"));
    check("wish add", wishes[0]?.cardId === 103);
    el("button-remove-from-wishlist")!.click();
    await wait(() => !!el("button-add-to-wishlist"));
    check("wish remove", !wishes.length);
    check("late price isolated", document.body.innerText.includes("$13.50"));
    el("button-remove-from-collection")!.click();
    await delay(6);
    const cancel = document.querySelector<HTMLElement>(
      "[role=alertdialog] button",
    )!;
    key("ArrowLeft", cancel);
    await delay(5);
    check("nested dialog", img().alt === "Storm");
    cancel.click();
    await delay(10);
    step("Next");
    await delay(8);
    check(
      "bounded page",
      document.body.textContent!.includes("4 of 5") && !img(),
    );
    step("Next");
    await wait(() => img()?.alt === "Deadpool");
    await delay(56);
    check(
      "race and end",
      img().alt === "Deadpool" &&
        (mobile
          ? !document.querySelector("[data-peek=next]") &&
            !!document.querySelector("[data-peek=previous]")
          : arrow("Next").getAttribute("aria-disabled") === "true"),
    );
    key("ArrowLeft");
    await wait(() => img()?.alt === "Silver Surfer");
    check("previous", img().alt === "Silver Surfer");
    el("button-close-modal")!.click();
    await delay(8);
    check("close", !img());
  } catch (e) {
    error = String(e);
  }
  const output = document.createElement("div");
  output.style.cssText =
    "position:fixed;top:0;left:0;z-index:99999;color:white;background:#111;padding:15px";
  output.innerText = `${checks.length} passed. ${error || "OK"}\n${checks.join(", ")}`;
  document.body.append(output);
}
// Seed component queries only. Public previews have no link token (so no referral attribution).
const lists = mode === "lists" || mode === "shares";
const { hook } = memoryLocation({ path: "/pc-binders/1" });
const rows = [cards[2], cards[1], cards[0]];
const binder = {
  id: 1,
  name: "Fixture",
  category: "Other",
  cards: rows.map((c) => ({ ...c, owned: c.id !== 102 })),
  totalCards: 3,
  ownedCards: 2,
  missingCards: 1,
  completionPct: 67,
};
if (lists) {
  const items = rows.map((card, i) => ({
    id: 21 + i,
    cardId: card.id,
    card,
    quantity: 1,
    cardName: card.name,
    cardNumber: card.cardNumber,
    frontImageUrl: card.frontImageUrl,
    setName: card.set.name,
  }));
  const share = {
    sharerName: "Example",
    binder,
    stats: { totalCards: 3, ownedCount: 3 },
    cards: rows,
    ownedCardIds: [101, 102, 103],
    setInfo: cards[0].set,
  };
  for (const path of ["share", "pc-share", "wishlist-share"])
    client.setQueryData([`/api/${path}/undefined`], share);
  client.setQueryData(["/api/pc-binders", "1"], binder);
  client.setQueryData(["/api/collection"], items);
  client.setQueryData(["/api/recent-cards"], items);
  client.setQueryData(["/api/wishlist"], items);
  client.setQueryData(["/api/card-sets"], [cards[0].set]);
  client.setQueryData(["/api/sets/7/cards", "all-pages"], rows);
  client.setQueryData(["/api/cards?search=test"], { items: rows });
}
const cases =
  mode === "shares"
    ? ([
        [
          "Public binder",
          <SharedBinder />,
          'button[aria-label*="Spider-Man"]',
          "Storm",
        ],
        [
          "Shared wishlist",
          <SharedWishlist />,
          "[data-testid=shared-wishlist-card-102]",
          "Storm",
        ],
        [
          "Public PC",
          <SharedPcBinder />,
          'button img[alt="Spider-Man"]',
          "Wolverine",
        ],
      ] as const)
    : ([
        ["Browse", <CardGrid filters={{ setId: 7 }} />, ".card-hover", "Storm"],
        [
          "Search",
          <CardGrid filters={{ search: "test" }} />,
          ".card-hover",
          "Storm",
        ],
        [
          "PC binder",
          <Route path="/pc-binders/:id" component={PcBinderDetail} />,
          "[data-testid=card-binder-card-102]",
          "Wolverine",
        ],
        ["Wishlist", <Wishlist />, ".cursor-pointer.group", "Wolverine"],
        [
          "Recent",
          <RecentCards />,
          "[data-testid=recent-additions-grid] > div",
          "Wolverine",
        ],
        [
          "My Collection",
          <MyCollection />,
          "[data-testid=binder-slot-2]",
          "Storm",
        ],
      ] as const);
function ListChecks() {
  const [index, setIndex] = useState(0);
  const [report, setReport] = useState<string[]>([]);
  const probe = cases[index];
  useEffect(() => {
    if (!probe) return;
    const [name, , selector, expected] = probe;
    async function run() {
      const until = async <T,>(check: () => T) => {
        for (let n = 0; n < 20; n++) {
          const val = check();
          if (val) return val;
          await delay(4);
        }
        throw Error("missing element");
      };
      let stage = "open";
      try {
        const tiles = document.querySelectorAll<HTMLElement>(selector);
        const tile = tiles.length === 3 ? tiles[1] : tiles[0];
        tile.click();
        stage = "middle";
        const dialog = await until<HTMLElement | null | undefined>(() =>
          document
            .querySelector<HTMLElement>("[role=dialog]")
            ?.innerText.includes("2 of 3")
            ? document.querySelector<HTMLElement>("[role=dialog]")
            : null,
        );
        if (
          mode === "shares" &&
          dialog.querySelector("[data-testid=card-detail-actions]")
        )
          throw Error("private controls");
        stage = "next";
        dialog.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
            cancelable: true,
          }),
        );
        await until(
          () =>
            dialog.innerText.includes("3 of 3") &&
            dialog.innerText.toLowerCase().includes(expected.toLowerCase()),
        );
        if (name === "PC binder") {
          stage = "removed neighbor";
          client.setQueryData(["/api/pc-binders", "1"], {
            ...binder,
            cards: binder.cards.filter((c) => c.id !== 102),
          });
          await until(() => dialog.innerText.includes("2 of 2"));
          dialog.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "ArrowLeft",
              bubbles: true,
              cancelable: true,
            }),
          );
          await until(() => dialog.innerText.toLowerCase().includes("storm"));
        }
        stage = "return";
        dialog.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
        await until(
          () =>
            !document.querySelector("[role=dialog]") &&
            !!document.querySelector(
              name === "PC binder"
                ? "[data-testid=card-binder-card-103]"
                : selector,
            ) &&
            (name !== "PC binder" || !document.querySelector(selector)),
        );
        setReport((r) => [...r, `${name} OK`]);
      } catch (e) {
        setReport((r) => [...r, `${name} failed: ${stage} ${String(e)}`]);
      }
      setIndex((n) => n + 1);
    }
    const timer = setTimeout(run, 12);
    return () => clearTimeout(timer);
  }, [index]);
  return (
    <Router hook={hook}>
      <div key={index}>{probe?.[1]}</div>
      <div className="fixed top-0 left-0 z-[9999] p-3 bg-black text-white">
        {report.map((text) => (
          <p key={text}>{text}</p>
        ))}
        {probe?.[0] ?? "Finished"}
      </div>
    </Router>
  );
}
