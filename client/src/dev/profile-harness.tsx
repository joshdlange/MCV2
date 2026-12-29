import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Router, Route, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { AppLayout, AppRoutes } from "@/App";
import { AuthContext } from "@/contexts/AuthContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import CollectorProfile from "@/pages/CollectorProfile";
import Dashboard from "@/pages/dashboard";
import Social from "@/pages/Social";
import { RecentCards } from "@/components/dashboard/recent-cards";
import { RecentCards as LegacyRecentCards } from "./recent-cards-legacy";
import "@/styles/command-center.css";
import { queryClient } from "@/lib/queryClient";
import { useAppStore } from "@/lib/store";
import { computeXpProgress } from "@shared/xp";
import { VAULT_COVERS } from "@shared/vaultCovers";
import type { ValueCard } from "@/lib/collectionValue";
import { VAULT_COVERS_QUERY_KEY } from "@/lib/vaultCovers";
import realCards from "./profile-fixtures.json";

// DEV-ONLY preview mounted from main.tsx at /__dev/profile (eliminated from the
// published build). Renders the REAL CollectorProfile with SAMPLE data: the
// profile's auth-gated queries are seeded into the query cache and other GET
// requests are answered locally. No auth bypass; nothing touches the server.
//   ?scenario=owner | visitor | locked-values | new | max | huge
//   &settled → end state (static screenshots)   &missing → cards 5–7 have no image / placeholder / broken URL
//   &dash&recent=N → the dashboard instead, with N Recent Additions   &long → long name + very large stats (overflow test)
//   &social&tab=friends|messages|badges[&user=ID] → Social Hub (real page, browser URL under /__dev/profile)
//   &social&quiet → no unread messages/notifications   &nonotif → empty notification list
const params = new URLSearchParams(window.location.search);
const scenario = params.get("scenario") ?? "owner";
const isOwner = scenario === "owner" || scenario === "new" || scenario === "max" || scenario === "huge";
const empty = scenario === "new";
const USERNAME = empty ? "fresh-recruit" : scenario === "visitor" || scenario === "locked-values" ? "inkvault" : "sample-collector";
// Real badge artwork is served by the app server (port 5000), not the Vite dev server.
const ART = `${window.location.protocol}//${window.location.hostname}:5000`;

const xpTotal = scenario === "max" ? 70_000 : empty ? 0 : scenario === "huge" ? 41_250 : scenario === "visitor" ? 3_410 : 8_782;
const BADGES: Array<[number, string, string, number, string]> = [
  [32, "Rookie Collector", "bronze", 10, "/uploads/badges/rookie.png"],
  [33, "Hundred Club", "silver", 25, "/uploads/badges/hundredclub.png"],
  [34, "Insert Hunter", "gold", 50, "/uploads/badges/inserthunter.png"],
  [35, "Set Completer", "gold", 75, "/uploads/badges/setcompletor.png"],
  [36, "Master Collector", "platinum", 150, "/uploads/badges/master-collector.png"],
  [37, "Vault Guardian", "platinum", 200, "/uploads/badges/vaultguardian.png"],
  [38, "Friendly Face", "bronze", 15, "/uploads/badges/friendly-face.png"],
  [40, "Squad Assembled", "silver", 40, "/uploads/badges/squad-assembled.png"],
  [43, "7-Day Streak", "silver", 30, "/uploads/badges/7-day-streak.png"],
  [44, "Curator", "gold", 65, "/uploads/badges/curator.png"],
  [47, "Night Owl", "bronze", 20, "/uploads/badges/night-owl.png"],
  [49, "Spidey Fan", "gold", 100, "/uploads/badges/spiderman-day.png"],
  [51, "Early Bird", "gold", 150, "/uploads/badges/early-riser.png"],
  [54, "Loyalist", "silver", 25, "/badge_images/loyalist.png"],
  [55, "Annual Avenger", "gold", 50, "/badge_images/annual_avenger.png"],
  [56, "Price Checker", "bronze", 10, "/badge_images/price_checker.png"],
  [59, "Completionist", "platinum", 100, "/badge_images/completionist.png"],
  [62, "Friendship is Magic", "silver", 30, "/badge_images/friendship_is_magic.png"],
  [67, "Binder Builder", "silver", 25, "/uploads/badges/binder-builder.png"],
  [68, "Binder Boss", "gold", 50, "/uploads/badges/binder-boss.png"],
  [71, "Contributor", "silver", 25, "/badge_images/contributor.png"],
  [72, "Round 50", "bronze", 15, "/badge_images/round_50.png"],
];
const badgeCount = empty ? 0 : scenario === "visitor" ? 7 : BADGES.length;
const badges = BADGES.slice(0, badgeCount).map(([id, name, rarity, points, icon], i) => ({
  id: 9000 + i, badgeId: id, earnedAt: new Date(Date.UTC(2026, 10, 28 - i)).toISOString(),
  badge: { id, name, description: `${name} — sample description for preview.`, iconUrl: `${ART}${icon}`, category: "Collection", rarity, points },
}));

const cardCount = empty ? 0 : scenario === "visitor" ? 3 : realCards.length;
const valueCards: ValueCard[] = (realCards as any[]).slice(0, cardCount).map((c, i) => {
  const marketValue = Number((412.5 * Math.pow(0.86, i) + 1.25).toFixed(2));
  return {
    id: c.id, collectionItemId: 5000 + i, quantity: 1, marketValue, lineTotal: marketValue,
    priceUpdatedAt: "2026-11-30T09:00:00Z", name: c.name, cardNumber: c.cardNumber, setId: 1,
    isInsert: c.isInsert, frontImageUrl: params.has("missing") && i === 4 ? null : params.has("missing") && i === 5 ? "https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png" : params.has("missing") && i === 6 ? "https://res.cloudinary.com/dgu7hjfvn/image/upload/does-not-exist.jpg" : c.frontImageUrl, backImageUrl: null, rarity: "Rare", estimatedValue: null as any,
    set: { id: 1, name: c.setName, year: c.setYear, mainSetId: 1 },
  };
});
const valueResponse = (search: URLSearchParams) => {
  const offset = Number(search.get("offset") ?? 0), limit = Number(search.get("limit") ?? 25);
  const sorted = [...valueCards].sort((a, b) => (search.get("order") === "asc" ? 1 : -1) * (a.marketValue - b.marketValue));
  return {
    cards: sorted.slice(offset, offset + limit), total: sorted.length, hasMore: offset + limit < sorted.length,
    summary: { totalValue: Number(valueCards.reduce((s, c) => s + c.lineTotal, 0).toFixed(2)), pricedCards: valueCards.length, unpricedCards: 12, pricedCopies: valueCards.length, pricesUpdatedAt: "2026-11-30T09:00:00Z" },
  };
};

const wish = empty ? [] : (realCards as any[]).slice(10, scenario === "visitor" ? 12 : 21).map((c, i) => ({
  id: 7000 + i, cardId: c.id, priority: i % 4 === 0 ? "high" : "medium", cardName: c.name, cardNumber: c.cardNumber,
  setName: c.setName, rarity: "Rare", frontImageUrl: c.frontImageUrl, estimatedValue: i % 3 === 0 ? 18.5 + i : undefined,
}));

const totalCards = empty ? 0 : scenario === "huge" ? 184_532 : scenario === "visitor" ? 412 : 2922;
const totalValue = scenario === "locked-values" ? null : empty ? 0 : scenario === "huge" ? 2_486_913.4 : scenario === "visitor" ? 1288.4 : 34548.83;
const profile = {
  user: {
    id: isOwner ? 1 : 2, username: USERNAME, displayName: USERNAME,
    bio: empty ? undefined : "Chasing every 90s Marvel insert I can find. Masterpieces, Flair Powerblast and anything Spider-Man.",
    location: empty ? undefined : "Chicago, IL", website: empty ? undefined : "https://example.com/vault",
    instagramUrl: empty ? undefined : "https://instagram.com/sample", whatnotUrl: undefined,
    isAdmin: false, plan: scenario === "visitor" || empty || params.has("sidekick") ? "SIDE_KICK" : "SUPER_HERO", createdAt: "2025-03-14T00:00:00Z",
    collectorAvatarKey: null, photoURL: undefined,
    collectorFocus: empty ? null : "1990s Marvel inserts and Spider-Man",
    vaultCoverId: params.get("cover") ?? (empty ? null : scenario === "visitor" ? "electric-surge" : scenario === "max" ? "cosmic-power" : "crimson-city"),
  },
  stats: { totalCards, totalValue, wishlistItems: wish.length + (empty ? 0 : 27), friendsCount: 4, badgesCount: badges.length },
  xp: computeXpProgress(xpTotal),
  isOwnProfile: isOwner,
  canViewCollection: true,
  canViewTopCards: scenario !== "locked-values",
  canViewWishlist: true,
  friendStatus: "none",
  friendRequestId: null,
  approvedContributions: empty ? 0 : scenario === "huge" ? 1248 : 17,
};
const follow = {
  followerCount: empty ? 0 : scenario === "huge" ? 12_408 : 38, followingCount: empty ? 1 : 51, friendCount: empty ? 0 : 4,
  isFollowing: scenario === "visitor", followsYou: scenario === "visitor", isFriend: scenario === "visitor", canFollow: !isOwner,
};
const binders = empty ? [] : (realCards as any[]).slice(3, 6).map((c, i) => ({
  id: 300 + i, name: ["Spider-Man PC", "90s Inserts", "Masterpieces Run"][i], description: i === 1 ? "Every insert from 1990–1999 I own." : null,
  category: ["character", "era", "set"][i], createdAt: "2026-06-01T00:00:00Z", totalCards: [48, 212, 90][i], coverImageUrl: c.frontImageUrl,
}));

const recentN = Number(params.get("recent") ?? 24);
const recent = (realCards as any[]).slice(0, Math.min(recentN, realCards.length)).map((c, i) => ({
  id: i + 1, cardId: c.id, cardName: c.name, cardNumber: c.cardNumber, frontImageUrl: c.frontImageUrl, setName: c.setName, isInsert: c.isInsert, acquiredDate: "2026-11-30", condition: "Near Mint",
}));

// ── Social Hub sample data ─────────────────────────────────────────
const LONG = params.has("long");
const people = [
  ["Captain Cardboard", "captaincardboard"], [LONG ? "Maximilianus Wolfeschlegelsteinhausenberger the Third" : "Ink Vault", "inkvault"],
  ["Sam Slabs", "samslabs"], ["Hero Hoarder", "herohoarder"], ["PC Pam", "pcpam"], ["Holo Hank", "holohank"],
].map(([displayName, username], i) => ({
  id: i + 2, username: LONG && i === 1 ? "maximilianus_wolfeschlegelsteinhausenberger" : username, displayName,
  photoURL: null, collectorAvatarKey: null, isFollowing: i < 4 || i === 5, followsYou: i < 5, isFriend: i < 4,
}));
const quiet = params.has("quiet");
const threadText = [
  LONG ? "Did you ever track down that 1992 Marvel Masterpieces Wolverine battle spectra parallel with the misprinted back? I have a lead on two copies at the Saturday show." : "Got the Wolverine spectra! Want to see it?",
  "Thanks for the follow — love your binder layout.", "Trade still on for the Venom insert?", "lol that pull was ridiculous", "See you at the show",
];
const threads = people.slice(0, 5).map((u, i) => ({
  user: u, unreadCount: quiet ? 0 : [2, 1, 0, 0, 0][i],
  lastMessage: { content: threadText[i], createdAt: new Date(Date.UTC(2026, 11, 2, 15 - i * 3)).toISOString(), senderId: i === 2 ? 1 : u.id },
}));
const convo = (otherId: number) => {
  const other = people.find((p) => p.id === otherId)!;
  const lines: Array<[number, string]> = [
    [otherId, "Hey! Saw your Command Center — that 1990 base set is almost complete."],
    [1, "Thanks! Missing #34 and #117 still."],
    [otherId, LONG ? "I have a spare #117 Spider-Man 2099 that I could part with — it came out of a sealed wax box from a long-lost collection and it is honestly sharp, centering is about 55/45. https://example.com/a-really-long-link-that-should-wrap-without-breaking-the-layout-at-all-anywhere" : "I have a spare #117. Want it?"],
    [1, "Absolutely. What do you need?"],
    [otherId, threadText[otherId - 2] ?? "Talk soon"],
  ];
  return lines.map(([senderId, content], i) => ({
    id: otherId * 100 + i, senderId, recipientId: senderId === 1 ? otherId : 1, content, imageUrl: null, isRead: true,
    createdAt: new Date(Date.UTC(2026, 11, 2, 10, i * 7)).toISOString(),
    sender: senderId === 1 ? { id: 1, username: "sample-collector", displayName: "Josh Sample" } : other,
  }));
};
const LOCKED: Array<[number, string, string]> = [
  [80, "Set Completionist", "Complete any base set."], [81, "Night Owl", "Add a card after midnight."],
  [82, "Trade Master", LONG ? "Complete twenty-five trades with other collectors who have verified collections and active profiles." : "Complete 25 trades."],
  [83, "Vault Legend", "Reach collector level 30."],
];
const allBadges = [...badges.map((b) => b.badge), ...LOCKED.map(([id, name, hint]) => ({ id, name, description: hint, unlockHint: hint, category: "Collection", rarity: "gold", points: 50, iconUrl: null }))];
const notifs = params.has("nonotif") ? [] : [
  { id: 1, type: "badge_earned", title: "New Super Power: Binder Boss", message: "You earned Binder Boss for building 10 PC binders.", isRead: false, createdAt: new Date(Date.now() - 36e5).toISOString() },
  { id: 2, type: "new_follower", title: "New follower", message: LONG ? "maximilianus_wolfeschlegelsteinhausenberger started following your collection and wants to see your Marvel Masterpieces binder." : "inkvault started following you.", isRead: false, createdAt: new Date(Date.now() - 5 * 36e5).toISOString() },
  { id: 3, type: "new_friend", title: "You're now friends with Sam Slabs", message: "You follow each other, so you can message any time.", isRead: quiet, createdAt: new Date(Date.now() - 26 * 36e5).toISOString() },
  { id: 4, type: "image_approved", title: "Image approved", message: "Your photo of 1992 Marvel Masterpieces #45 is now live.", isRead: true, createdAt: new Date(Date.now() - 3 * 864e5).toISOString() },
  { id: 5, type: "vault_cover_unlocked", title: "Vault Cover unlocked", message: "Level 12 reached — a new profile cover is ready.", data: JSON.stringify({ highlight: "skyline" }), isRead: true, createdAt: new Date(Date.now() - 6 * 864e5).toISOString() },
  { id: 6, type: "sale_made", title: "Legacy notification", message: "Older notification types keep the plain bell icon.", isRead: true, createdAt: new Date(Date.now() - 12 * 864e5).toISOString() },
];

const routes: Record<string, unknown> = {
  "/api/stats": params.has("long") ? { totalCards: 128_406, totalValue: 9_876_543.21, wishlistCount: 12_840 } : { totalCards: 2922, totalValue: 34548.83, wishlistCount: 36 },
  "/api/user/xp-summary": { ...computeXpProgress(8782), breakdown: { badgeXp: 2600, imageXp: 1800, cardXp: 4000, shareXp: 382, totalXp: 8782 }, recentXpEvents: [] },
  "/api/social/user-badges": badges,
  "/api/trending-cards": [],
  "/api/collection": [],
  "/api/wishlist": [],
  "/api/card-sets": [],
  "/api/recent-cards": recent,
  "/api/notifications": notifs,
  "/api/notifications/unread-count": { count: notifs.filter((n) => !n.isRead).length },
  "/api/social/unread-count": { count: quiet ? 0 : 3 },
};

// ── App-mode sample data (signed-in collector pages) ───────────────
const setIds = new Map<string, number>();
const setOf = (c: any) => {
  if (!setIds.has(c.setName)) setIds.set(c.setName, 9000 + setIds.size);
  const id = setIds.get(c.setName)!;
  return { id, name: c.setName, slug: `sample-set-${id}`, year: c.setYear ?? 2025, description: null, imageUrl: null, totalCards: 100, mainSetId: null, createdAt: "2026-01-01T00:00:00Z" };
};
const cardOf = (c: any, i: number) => ({
  id: c.id, setId: setOf(c).id, cardNumber: c.cardNumber, name: c.name, variation: null, isInsert: c.isInsert, frontImageUrl: c.frontImageUrl, backImageUrl: null,
  description: null, rarity: "Common", estimatedValue: String((40 - i) * 7.5), createdAt: "2026-01-01T00:00:00Z", set: setOf(c),
});
const sampleCollection = (realCards as any[]).map((c, i) => ({
  id: 7000 + i, userId: 1, cardId: c.id, condition: "Near Mint", quantity: i % 5 === 0 ? 2 : 1, acquiredDate: "2026-11-30T00:00:00Z", personalValue: null,
  salePrice: null, isForSale: false, serialNumber: null, notes: null, isFavorite: i < 3, purchasePrice: i % 4 === 0 ? String(12 + i) : null, card: cardOf(c, i),
}));
const sampleWishlist = (realCards as any[]).slice(10, 22).map((c, i) => ({ id: 8000 + i, userId: 1, cardId: c.id, priority: 1, maxPrice: null, addedDate: "2026-11-20T00:00:00Z", card: cardOf(c, i) }));
const sampleBinders = (realCards as any[]).slice(3, 7).map((c, i) => ({
  id: 300 + i, name: ["Spider-Man PC", "90s Inserts", "Masterpieces Run", "Wolverine Vol. 2"][i], description: i === 1 ? "Every insert from 1990–1999 I own." : null,
  category: ["character", "era", "set", "character"][i], createdAt: "2026-06-01T00:00:00Z", totalCards: [48, 212, 90, 9][i], ownedCards: [31, 212, 44, 2][i], coverImageUrl: c.frontImageUrl,
}));
const sampleUser = {
  id: 1, username: "sample-collector", email: "sample@example.com", displayName: "Josh Sample", photoURL: null, bio: "Chasing every 90s Marvel insert.", location: "Chicago, IL", website: null,
  shippingAddressJson: null, isAdmin: false, imageAdmin: false, plan: "SUPER_HERO", subscriptionStatus: "active", hasStripeCustomer: true, hasAppleSubscription: false,
  showEmail: false, showCollection: true, showWishlist: true, showImageAttribution: true, emailUpdates: true, priceAlerts: true, friendActivity: true, marketingOptIn: false,
  pushEnabled: false, profileVisibility: "public", collectorAvatarKey: null, collectorFocus: "Spider-Man", allowFollowers: true, showActivityInFeed: true, onboardingComplete: true,
};
const feedUser = (i: number) => ({ id: i + 2, username: people[i].username, displayName: people[i].displayName, photoURL: null, collectorAvatarKey: null, collectorLevel: 12 - i });
const sampleFeed = {
  nextCursor: null,
  events: [
    { id: 1, eventType: "collection_milestone", title: "reached 500 cards", metadata: { milestone: 500 }, previewImages: (realCards as any[]).slice(0, 4).map((c) => c.frontImageUrl) },
    { id: 2, eventType: "badge_earned", title: "earned the Set Finisher badge", metadata: { badgeName: "Set Finisher", rarity: "gold" } },
    { id: 3, eventType: "level_milestone", title: "reached Level 10", metadata: { level: 10 } },
    { id: 4, eventType: "binder_created", title: "created a new PC binder", metadata: { binderName: "Spider-Man PC" }, relatedType: "binder", relatedId: 300, previewImages: (realCards as any[]).slice(4, 7).map((c) => c.frontImageUrl) },
    { id: 5, eventType: "set_completed", title: "completed 1992 Marvel Masterpieces", metadata: { setName: "1992 Marvel Masterpieces" }, image: (realCards as any[])[8]?.frontImageUrl },
  ].map((e: any, i) => ({ relatedType: null, relatedId: null, previewImages: null, image: null, ...e, createdAt: new Date(Date.UTC(2026, 11, 2, 15 - i * 3)).toISOString(), user: feedUser(i % 5), reactions: { fire: 3 - (i % 3) }, myReaction: i === 1 ? "fire" : null })),
};
const appRoutes: Record<string, unknown> = {
  "/api/user/profile": sampleUser,
  "/api/collection": sampleCollection,
  "/api/wishlist": sampleWishlist,
  "/api/pc-binders": sampleBinders,
  "/api/feed": sampleFeed,
  "/api/feed/following": { viewerId: 1, ids: [2, 3, 4] },
};

// App mode: any collector route under /__dev/profile/<route> (e.g. ?page=/browse).
// Unknown API reads go to the real dev server (the screenshot script forwards
// them to port 5000), so public catalog data is real; signed-in data is sample.
const APP_MODE = !params.has("social") && !window.location.pathname.startsWith("/__dev/profile/social") && (params.has("page") || window.location.pathname.length > "/__dev/profile".length + 1);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const realFetch = window.fetch.bind(window);
// Sample account favorite subsets, kept in localStorage so reloads behave like
// a real account. ?favfail makes every write fail (error-path checks).
const FAV_STORE = "__dev_account_favorite_sets";
const previewFavoriteSets = (url: URL, init?: RequestInit) => {
  const method = (init?.method ?? "GET").toUpperCase();
  const read = (): number[] => { try { return JSON.parse(localStorage.getItem(FAV_STORE) || "[]"); } catch { return []; } };
  const save = (ids: number[]) => localStorage.setItem(FAV_STORE, JSON.stringify(ids));
  if (method !== "GET" && params.has("favfail")) return new Response(JSON.stringify({ message: "Preview failure" }), { status: 500, headers: { "Content-Type": "application/json" } });
  const ids = read();
  if (url.pathname === "/api/favorite-sets/import") {
    const incoming: number[] = JSON.parse(String(init?.body ?? "{}")).setIds ?? [];
    save([...ids, ...incoming.filter((id) => !ids.includes(id))]);
    return json({ imported: incoming.filter((id) => !ids.includes(id)).length, setIds: read() });
  }
  const setId = Number(url.pathname.split("/").pop());
  if (method === "PUT") { if (!ids.includes(setId)) save([...ids, setId]); return json({ setId, isFavorite: true }); }
  if (method === "DELETE") { save(ids.filter((id) => id !== setId)); return json({ setId, isFavorite: false }); }
  return json({ setIds: ids });
};
const previewFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // ?live: no sample data at all; every request reaches the dev server (the
  // QA script attaches a real collector's token), for functional tests.
  if (APP_MODE && params.has("live")) return realFetch(input as any, init);
  if (!APP_MODE && url.pathname === "/api/vault-covers") return json(queryClient.getQueryData(VAULT_COVERS_QUERY_KEY));
  if (url.pathname.endsWith("/top-cards") || url.pathname === "/api/collection/value") return json(valueResponse(url.searchParams));
  if (APP_MODE && url.pathname === "/api/card-sets") return realFetch(input as any, init);
  if (APP_MODE && url.pathname.startsWith("/api/favorite-sets")) return previewFavoriteSets(url, init);
  if (APP_MODE && !params.has("empty") && url.pathname in appRoutes) return json(appRoutes[url.pathname]);
  if (url.pathname in routes) return json(routes[url.pathname]);
  if (url.pathname.startsWith("/api/") && !APP_MODE) return json({});
  return realFetch(input as any, init);
};

export function mountProfilePreview() {
  window.fetch = previewFetch as typeof window.fetch;
  if (params.has("settled")) (window as any).__mcvSettledPreview = true;
  // Seed the profile's auth-gated queries (enabled only with a Firebase user,
  // which this preview deliberately does not have).
  const k = (...rest: unknown[]) => ["/api/collectors", USERNAME, ...rest];
  queryClient.setQueryData(k({ viewerId: undefined }), profile);
  queryClient.setQueryData(k("badges"), badges);
  queryClient.setQueryData(k("wishlist"), { cards: wish, private: false });
  queryClient.setQueryData(k("pc-binders"), { binders, private: false });
  queryClient.setQueryData(k("trade-block"), { cards: [], total: 0 });
  queryClient.setQueryData(k("contributions"), { approved: profile.approvedContributions, pending: isOwner && !empty ? 3 : 0, xpEarned: profile.approvedContributions * 50, showAttribution: true });
  queryClient.setQueryData(k("follow-info"), follow);
  queryClient.setQueryData(["/api/badges/unlock-stats"], Object.fromEntries(BADGES.map(([id], i) => [id, { earnedCount: 40 - i, percent: 62 - i * 2 }])));
  const covers = VAULT_COVERS.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, description: c.description, level: c.level, focal: c.focal, swatch: c.swatch, unlock: c.unlock, unlocked: c.unlock === "super_hero" ? profile.user.plan === "SUPER_HERO" : c.unlock === "first_card" ? !empty : c.level <= profile.xp.level }));
  queryClient.setQueryData(VAULT_COVERS_QUERY_KEY, {
    level: profile.xp.level, selectedCoverId: profile.user.vaultCoverId ?? "original", covers,
    unlockedCount: covers.filter((c) => !c.unlock && c.unlocked).length, totalCount: covers.filter(c=>!c.unlock).length, nextUnlock: null, announcementPending: false, galleryNew: true,
  });

  const social = params.has("social") || window.location.pathname.startsWith("/__dev/profile/social");
  if (social) {
    queryClient.setQueryData(["social/relationships"], { friends: people.filter((p) => p.isFriend), followers: people.filter((p) => p.followsYou), following: people.filter((p) => p.isFollowing) });
    queryClient.setQueryData(["social/message-threads"], params.has("nomsg") ? [] : threads);
    for (const p of people) queryClient.setQueryData(["social/messages", p.id], convo(p.id));
    queryClient.setQueryData(["social/user-badges"], badges);
    queryClient.setQueryData(["badges"], allBadges);
    queryClient.setQueryData(["/api/social/unread-count"], { count: quiet ? 0 : 3 });
    if (!window.location.pathname.startsWith("/__dev/profile/social")) {
      const q = new URLSearchParams();
      q.set("tab", params.get("tab") ?? "friends");
      if (params.get("user")) q.set("user", params.get("user")!);
      window.history.replaceState(null, "", `/__dev/profile/social?${q}`);
    }
  }
  const dash = params.has("dash");
  useAppStore.setState({ currentUser: { id: 1, name: params.has("long") ? "Maximilianus Wolfeschlegelstein" : "Josh Sample", username: "sample-collector", email: "", avatar: "", isAdmin: false, imageAdmin: false, plan: params.has("sidekick") ? "SIDE_KICK" : "SUPER_HERO", subscriptionStatus: "active", onboardingComplete: true, totalLogins: 6 } as any });
  const { hook } = memoryLocation({ path: dash ? "/" : `/collectors/${USERNAME}` });
  if (params.get("page") && !social) window.history.replaceState(null, "", `/__dev/profile${params.get("page")}`);
  const routerProps = APP_MODE || social ? { base: "/__dev/profile" } : { hook };
  // Sample signed-in identity for app-mode previews (no Firebase session).
  const previewAuth = {
    user: APP_MODE && !params.has("signedout") ? ({ uid: "preview-uid", displayName: "Josh Sample", email: "sample@example.com", photoURL: null, emailVerified: true, getIdToken: async () => "preview" } as any) : null,
    loading: false, syncError: null, refreshUser: async () => true, retrySync: async () => {}, signOutAfterSyncError: async () => {},
  };
  createRoot(document.getElementById("root")!).render(
    <AuthContext.Provider value={previewAuth}><QueryClientProvider client={queryClient}><TooltipProvider>
      <Router {...routerProps}>
        <AppLayout>
          {APP_MODE ? <AppRoutes /> : <Switch>
            <Route path="/social" component={Social} />
            <Route path="/collectors/:username" component={CollectorProfile} />
            <Route path="/">{params.has("legacy") ? <div className="cc-root min-h-screen p-6"><LegacyRecentCards /></div> : params.has("recentOnly") ? <div className="cc-root min-h-screen p-6"><RecentCards /></div> : <Dashboard />}</Route>
          </Switch>}
        </AppLayout>
        <div className="fixed bottom-0 right-0 z-[60] bg-amber-300 text-black text-[10px] font-semibold px-2 py-0.5 pointer-events-none">PREVIEW · sample data · dev only</div>
      </Router><Toaster />
    </TooltipProvider></QueryClientProvider></AuthContext.Provider>,
  );
}
