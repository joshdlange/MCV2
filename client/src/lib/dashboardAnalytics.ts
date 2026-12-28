import type { ReviewStage } from "@shared/nativeReviewEvents";
import { createContext, useContext } from "react";
import { Capacitor } from "@capacitor/core";
import { auth } from "./firebase";
import { createApiHeaders } from "./authHeaders";
import type { MissionVariant } from "./dailyMission";

/**
 * Lightweight first-party dashboard analytics.
 *
 * - Events are queued and sent in small batches; nothing is awaited by the UI
 *   and every failure is swallowed.
 * - Views and mission impressions are sent at most once per dashboard visit
 *   (client guard here + a unique index on the server).
 * - Only allowlisted element names and mission ids are sent — never search
 *   text, card ids or images.
 * - Outcome attribution: the last navigational dashboard click is kept in
 *   sessionStorage for 30 minutes and cleared on the next dashboard visit. A
 *   card add / scan / share within that window is reported against it; the
 *   server stores it only if that click exists.
 */

export type DashboardElement =
  | "mission_cta"
  | "add_cards"
  | "scan"
  | "my_collection"
  | "share_vault"
  | "tile_cards"
  | "tile_value"
  | "tile_wishlist"
  | "tile_powers"
  | "xp_details"
  | "trending_card"
  | "search_submit"
  | "search_set_filter"
  | "onboarding_add_cards"
  | "onboarding_explore_sets"
  | "intel_cta"
  | "intel_prev"
  | "intel_next"
  /** A card search run on the Card Search page (activation funnel only). */
  | "card_search_run";

/** Vault Intel insight types (must match the server allowlist). */
export type IntelType =
  | "set_completion"
  | "valuable_card"
  | "rare_owned"
  | "missing_images"
  | "milestone"
  | "new_catalog_cards"
  | "latest_addition";

type Variant = MissionVariant | IntelType;

export type DashboardOutcome = "card_added" | "scan_completed" | "share_completed";

type QueuedEvent = {
  type: "view" | "mission_impression" | "intel_impression" | "click" | "outcome" | "native_review";
  viewId: string;
  element?: DashboardElement | ReviewStage | "intel_featured" | "intel_browse";
  missionVariant?: Variant;
  outcome?: DashboardOutcome;
};

/** Clicks that open/start something an outcome can follow. */
const NAVIGATIONAL: ReadonlySet<DashboardElement> = new Set<DashboardElement>([
  "mission_cta", "add_cards", "scan", "my_collection", "share_vault",
  "tile_cards", "tile_value", "tile_wishlist", "tile_powers",
  "trending_card", "search_submit", "onboarding_add_cards", "onboarding_explore_sets",
  "intel_cta",
]);

/** Bump when the dashboard layout changes so engagement can be compared by layout. */
export const DASHBOARD_LAYOUT_VERSION = "2026-12-vault-intel";

const SOURCE_KEY = "mcv.dashboardSource";
const ATTRIBUTION_MS = 30 * 60 * 1000;
const FLUSH_DELAY_MS = 1500;
const MAX_QUEUE = 50;

const PLATFORM = (() => {
  try { return Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web"; } catch { return "web"; }
})();

/** The current dashboard visit; null outside the dashboard (tracking is then a no-op). */
export const DashboardViewContext = createContext<string | null>(null);
export const useDashboardViewId = () => useContext(DashboardViewContext);

export function newDashboardViewId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* fall through */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> = Promise.resolve();
const sentOnce = new Set<string>();

function enqueue(event: QueuedEvent, immediate = false) {
  try {
    if (queue.length >= MAX_QUEUE) return;
    queue.push(event);
    if (immediate) { flushDashboardEvents(); return; }
    if (!timer) timer = setTimeout(flushDashboardEvents, FLUSH_DELAY_MS);
  } catch { /* analytics must never break the app */ }
}

/** Sends queued events. Batches are chained so the server sees them in order. */
export function flushDashboardEvents(): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const batch = queue.splice(0, 20);
  inflight = inflight.then(async () => {
    try {
      const user = (auth as any)?.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      await fetch("/api/dashboard-events", {
        method: "POST",
        headers: createApiHeaders(token, PLATFORM),
        body: JSON.stringify({ events: batch, layoutVersion: DASHBOARD_LAYOUT_VERSION }),
        credentials: "include",
        keepalive: true,
      });
    } catch { /* silent */ }
  });
  if (queue.length) flushDashboardEvents();
}

if (typeof window !== "undefined") {
  // Deliver pending events if the app is backgrounded or the tab is closed.
  window.addEventListener("pagehide", () => flushDashboardEvents());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushDashboardEvents();
  });
}

function storage(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}

/** A new dashboard visit. Clears any earlier click attribution. */
export function trackDashboardView(viewId: string): void {
  const key = `${viewId}:view`;
  if (sentOnce.has(key)) return;
  sentOnce.add(key);
  try { storage()?.removeItem(SOURCE_KEY); } catch { /* ignore */ }
  enqueue({ type: "view", viewId });
}

export function trackMissionImpression(viewId: string | null, missionVariant: MissionVariant): void {
  if (!viewId) return;
  const key = `${viewId}:mission_impression`;
  if (sentOnce.has(key)) return;
  sentOnce.add(key);
  enqueue({ type: "mission_impression", viewId, missionVariant });
}

/**
 * A Vault Intel insight came into view: today's featured pick, or one reached
 * with previous/next. Sent at most once per insight type per dashboard visit.
 */
export function trackIntelImpression(viewId: string | null, type: IntelType, source: "featured" | "browse"): void {
  if (!viewId) return;
  const key = `${viewId}:intel:${type}`;
  if (sentOnce.has(key)) return;
  sentOnce.add(key);
  enqueue({ type: "intel_impression", viewId, element: source === "featured" ? "intel_featured" : "intel_browse", missionVariant: type });
}

export function trackDashboardClick(viewId: string | null, element: DashboardElement, missionVariant?: Variant): void {
  if (!viewId) return;
  try {
    if (NAVIGATIONAL.has(element)) {
      storage()?.setItem(SOURCE_KEY, JSON.stringify({ viewId, element, missionVariant, at: Date.now() }));
    }
  } catch { /* ignore */ }
  // Navigational clicks are flushed straight away so a following outcome finds them.
  enqueue({ type: "click", viewId, element, missionVariant }, NAVIGATIONAL.has(element));
}

/** Report a completed action if it follows a recent dashboard click. */
export function recordDashboardOutcome(outcome: DashboardOutcome): void {
  try {
    const raw = storage()?.getItem(SOURCE_KEY);
    if (!raw) return;
    const src = JSON.parse(raw) as { viewId?: string; element?: DashboardElement; missionVariant?: Variant; at?: number };
    if (!src.viewId || !src.element || typeof src.at !== "number" || Date.now() - src.at > ATTRIBUTION_MS) {
      storage()?.removeItem(SOURCE_KEY);
      return;
    }
    enqueue({ type: "outcome", viewId: src.viewId, element: src.element, missionVariant: src.missionVariant, outcome }, true);
  } catch { /* silent */ }
}

/** POST endpoints whose success means a card was added to the collection. */
const CARD_ADD_PATHS = /^\/api\/(collection|collection\/add-set|cards\/scan\/collection)(\?|$)/;
const SHARE_PATHS = /^\/api\/share-links\/\d+\/shared(\?|$)/;

/** Called by apiRequest after a successful response. */
export function noteApiSuccess(method: string, url: string): void {
  if (method !== "POST") return;
  if (CARD_ADD_PATHS.test(url)) recordDashboardOutcome("card_added");
  else if (SHARE_PATHS.test(url)) recordDashboardOutcome("share_completed");
}

// Separate from click attribution. One event per stage per dashboard visit.
export function trackNativeReview(viewId: string | null, element: ReviewStage) {
  if (!viewId || (PLATFORM !== 'ios' && PLATFORM !== 'android')) return;
  const key = `${viewId}:review:${element}`;
  if (sentOnce.has(key)) return;
  sentOnce.add(key);
  enqueue({ type: 'native_review', viewId, element }, ['attempt','resolved','failed'].includes(element));
}
