import type { Express, RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";

/**
 * First-party dashboard interaction analytics.
 *
 * Collectors' clients batch small events (view, mission impression, clicks,
 * attributed outcomes) to POST /api/dashboard-events. Only allowlisted values
 * are stored — never search text, card ids or images. Admins read aggregates
 * from GET /api/admin/dashboard-analytics.
 */

export const DASHBOARD_ELEMENTS = [
  "mission_cta",
  "add_cards",
  "scan",
  "my_collection",
  "share_vault",
  "tile_cards",
  "tile_value",
  "tile_wishlist",
  "tile_powers",
  "xp_details",
  "trending_card",
  "search_submit",
  "search_set_filter",
  "onboarding_add_cards",
  "onboarding_explore_sets",
] as const;

export const MISSION_VARIANTS = [
  "build_your_vault",
  "show_off_your_pc",
  "power_the_archive",
  "start_your_wishlist",
  "level_up",
] as const;

export const DASHBOARD_OUTCOMES = ["card_added", "scan_completed", "share_completed"] as const;

const EVENT_TYPES = ["view", "mission_impression", "click", "outcome"] as const;
const PLATFORMS = ["web", "ios", "android"];

/** Outcomes count only when they follow a click from the same view within this window. */
export const ATTRIBUTION_WINDOW_MINUTES = 30;
const MAX_EVENTS_PER_REQUEST = 20;
const MAX_EVENTS_PER_USER_PER_HOUR = 600;
const VIEW_ID = /^[A-Za-z0-9-]{8,64}$/;
const LAYOUT_VERSION = /^[a-z0-9][a-z0-9.-]{0,31}$/;

/** Short layout tag sent by the client (e.g. "2026-12-compact"); anything else → null. */
export function parseLayoutVersion(raw: unknown): string | null {
  return typeof raw === "string" && LAYOUT_VERSION.test(raw) ? raw : null;
}

export interface DashboardEventInput {
  type: (typeof EVENT_TYPES)[number];
  viewId: string;
  element: string | null;
  missionVariant: string | null;
  outcome: string | null;
}

const isOneOf = <T extends readonly string[]>(list: T, v: unknown): v is T[number] =>
  typeof v === "string" && (list as readonly string[]).includes(v);

/** Validate one client event. Returns null for anything malformed or not allowlisted. */
export function parseDashboardEvent(raw: unknown): DashboardEventInput | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isOneOf(EVENT_TYPES, r.type)) return null;
  if (typeof r.viewId !== "string" || !VIEW_ID.test(r.viewId)) return null;
  const missionVariant = r.missionVariant == null ? null : isOneOf(MISSION_VARIANTS, r.missionVariant) ? r.missionVariant : undefined;
  if (missionVariant === undefined) return null;

  switch (r.type) {
    case "view":
      return { type: "view", viewId: r.viewId, element: null, missionVariant: null, outcome: null };
    case "mission_impression":
      if (!missionVariant) return null;
      return { type: "mission_impression", viewId: r.viewId, element: null, missionVariant, outcome: null };
    case "click":
      if (!isOneOf(DASHBOARD_ELEMENTS, r.element)) return null;
      if (r.element === "mission_cta" && !missionVariant) return null;
      return { type: "click", viewId: r.viewId, element: r.element, missionVariant: r.element === "mission_cta" ? missionVariant : null, outcome: null };
    case "outcome":
      if (!isOneOf(DASHBOARD_ELEMENTS, r.element) || !isOneOf(DASHBOARD_OUTCOMES, r.outcome)) return null;
      return { type: "outcome", viewId: r.viewId, element: r.element, missionVariant: r.element === "mission_cta" ? missionVariant : null, outcome: r.outcome };
  }
  return null;
}

let tableReady: Promise<void> | null = null;
export function ensureDashboardEventsTable(): Promise<void> {
  tableReady ??= (async () => {
    const exists = await db.execute(sql`SELECT to_regclass('dashboard_events') IS NOT NULL AS ok`);
    if ((exists.rows[0] as any)?.ok !== true) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS dashboard_events (
          id serial PRIMARY KEY,
          user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          view_id text NOT NULL,
          event_type text NOT NULL,
          element text,
          mission_variant text,
          outcome text,
          platform text,
          layout_version text,
          created_at timestamp NOT NULL DEFAULT now()
        )
      `);
    }
    const col = await db.execute(sql`
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'dashboard_events' AND column_name = 'layout_version'`);
    if (!col.rows.length) await db.execute(sql`ALTER TABLE dashboard_events ADD COLUMN IF NOT EXISTS layout_version text`);
    const idx = await db.execute(sql`
      SELECT to_regclass('dashboard_events_created_at_idx') IS NOT NULL AS a,
             to_regclass('dashboard_events_view_once_idx') IS NOT NULL AS b`);
    const row = idx.rows[0] as any;
    if (!row?.a) await db.execute(sql`CREATE INDEX IF NOT EXISTS dashboard_events_created_at_idx ON dashboard_events (created_at)`);
    if (!row?.b) {
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS dashboard_events_view_once_idx
        ON dashboard_events (user_id, view_id, event_type)
        WHERE event_type IN ('view', 'mission_impression')`);
    }
  })().catch((err) => {
    tableReady = null; // allow a later retry
    throw err;
  });
  return tableReady;
}

/** Insert validated events. Duplicate views/impressions and unbacked outcomes are dropped. */
export async function recordDashboardEvents(userId: number, platform: string | null, events: DashboardEventInput[], layoutVersion: string | null = null): Promise<void> {
  await ensureDashboardEventsTable();
  for (const e of events) {
    if (e.type === "outcome") {
      // Only keep an outcome when this user really clicked that element in
      // that dashboard view within the attribution window.
      await db.execute(sql`
        INSERT INTO dashboard_events (user_id, view_id, event_type, element, mission_variant, outcome, platform, layout_version)
        SELECT ${userId}, ${e.viewId}, 'outcome', ${e.element}, ${e.missionVariant}, ${e.outcome}, ${platform}, ${layoutVersion}
        WHERE EXISTS (
          SELECT 1 FROM dashboard_events c
          WHERE c.user_id = ${userId} AND c.view_id = ${e.viewId}
            AND c.event_type = 'click' AND c.element = ${e.element}
            AND c.created_at >= now() - make_interval(mins => ${ATTRIBUTION_WINDOW_MINUTES})
        )`);
    } else {
      await db.execute(sql`
        INSERT INTO dashboard_events (user_id, view_id, event_type, element, mission_variant, outcome, platform, layout_version)
        VALUES (${userId}, ${e.viewId}, ${e.type}, ${e.element}, ${e.missionVariant}, null, ${platform}, ${layoutVersion})
        ON CONFLICT DO NOTHING`);
    }
  }
}

const hourlyCounts = new Map<number, { count: number; resetAt: number }>();
function allowEvents(userId: number, n: number): boolean {
  const now = Date.now();
  const hit = hourlyCounts.get(userId);
  if (!hit || now > hit.resetAt) {
    if (hourlyCounts.size > 20_000) hourlyCounts.clear(); // memory guard
    hourlyCounts.set(userId, { count: n, resetAt: now + 60 * 60 * 1000 });
    return true;
  }
  if (hit.count + n > MAX_EVENTS_PER_USER_PER_HOUR) return false;
  hit.count += n;
  return true;
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

export async function getDashboardAnalyticsReport(days: number) {
  await ensureDashboardEventsTable();
  const since = sql`now() - make_interval(days => ${days})`;

  const [totalsR, windowsR, dailyR, platformR, missionR, elementsR, outcomesR, firstR, layoutR] = await Promise.all([
    db.execute(sql`
      SELECT count(*) FILTER (WHERE event_type = 'view') AS views,
             count(DISTINCT user_id) FILTER (WHERE event_type = 'view') AS viewers,
             count(*) FILTER (WHERE event_type = 'mission_impression') AS impressions
      FROM dashboard_events WHERE created_at >= ${since}`),
    db.execute(sql`
      SELECT count(DISTINCT user_id) FILTER (WHERE created_at >= now() - interval '1 day') AS d1,
             count(DISTINCT user_id) FILTER (WHERE created_at >= now() - interval '7 days') AS d7,
             count(DISTINCT user_id) FILTER (WHERE created_at >= now() - interval '30 days') AS d30
      FROM dashboard_events WHERE event_type = 'view' AND created_at >= now() - interval '30 days'`),
    db.execute(sql`
      SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago'), 'YYYY-MM-DD') AS day,
             count(*) AS views, count(DISTINCT user_id) AS viewers
      FROM dashboard_events WHERE event_type = 'view' AND created_at >= ${since}
      GROUP BY 1 ORDER BY 1`),
    db.execute(sql`
      SELECT coalesce(platform, 'unknown') AS platform, count(*) AS views, count(DISTINCT user_id) AS viewers
      FROM dashboard_events WHERE event_type = 'view' AND created_at >= ${since}
      GROUP BY 1 ORDER BY 2 DESC`),
    db.execute(sql`
      SELECT mission_variant AS variant,
             count(*) FILTER (WHERE event_type = 'mission_impression') AS impressions,
             count(DISTINCT user_id) FILTER (WHERE event_type = 'mission_impression') AS viewers,
             count(*) FILTER (WHERE event_type = 'click') AS clicks,
             count(DISTINCT user_id) FILTER (WHERE event_type = 'click') AS clickers,
             count(DISTINCT view_id) FILTER (WHERE event_type = 'click') AS clicked_views
      FROM dashboard_events
      WHERE created_at >= ${since} AND mission_variant IS NOT NULL
        AND (event_type = 'mission_impression' OR (event_type = 'click' AND element = 'mission_cta'))
      GROUP BY 1 ORDER BY 2 DESC`),
    db.execute(sql`
      SELECT element, count(*) AS clicks, count(DISTINCT user_id) AS clickers, count(DISTINCT view_id) AS clicked_views
      FROM dashboard_events WHERE event_type = 'click' AND created_at >= ${since}
      GROUP BY 1 ORDER BY 2 DESC`),
    db.execute(sql`
      SELECT element, outcome, count(*) AS outcomes, count(DISTINCT user_id) AS users
      FROM dashboard_events WHERE event_type = 'outcome' AND created_at >= ${since}
      GROUP BY 1, 2 ORDER BY 3 DESC`),
    db.execute(sql`SELECT min(created_at) AS first FROM dashboard_events`),
    db.execute(sql`
      SELECT coalesce(layout_version, 'original') AS layout, count(*) AS views, count(DISTINCT user_id) AS viewers
      FROM dashboard_events WHERE event_type = 'view' AND created_at >= ${since}
      GROUP BY 1 ORDER BY 2 DESC`),
  ]);

  const t = totalsR.rows[0] as any;
  const views = num(t?.views);
  const impressions = num(t?.impressions);
  const w = windowsR.rows[0] as any;

  return {
    days,
    trackingSince: (firstR.rows[0] as any)?.first ?? null,
    attributionWindowMinutes: ATTRIBUTION_WINDOW_MINUTES,
    totals: { views, uniqueViewers: num(t?.viewers), missionImpressions: impressions },
    uniqueViewers: { last1Day: num(w?.d1), last7Days: num(w?.d7), last30Days: num(w?.d30) },
    daily: (dailyR.rows as any[]).map((r) => ({ day: r.day, views: num(r.views), viewers: num(r.viewers) })),
    byPlatform: (platformR.rows as any[]).map((r) => ({ platform: r.platform, views: num(r.views), viewers: num(r.viewers) })),
    byLayout: (layoutR.rows as any[]).map((r) => ({ layout: r.layout, views: num(r.views), viewers: num(r.viewers) })),
    missions: (missionR.rows as any[]).map((r) => ({
      variant: r.variant,
      impressions: num(r.impressions),
      viewers: num(r.viewers),
      clicks: num(r.clicks),
      clickers: num(r.clickers),
      // Share of mission impressions that led to at least one CTA click.
      ctr: rate(num(r.clicked_views), num(r.impressions)),
    })),
    elements: (elementsR.rows as any[]).map((r) => {
      const denom = r.element === "mission_cta" ? impressions : views;
      return {
        element: r.element,
        clicks: num(r.clicks),
        clickers: num(r.clickers),
        denominator: r.element === "mission_cta" ? "mission_impressions" : "dashboard_views",
        // Share of dashboard views (or mission impressions) with at least one click on this element.
        ctr: rate(num(r.clicked_views), denom),
      };
    }),
    outcomes: (outcomesR.rows as any[]).map((r) => ({ element: r.element, outcome: r.outcome, count: num(r.outcomes), users: num(r.users) })),
  };
}

export function registerDashboardAnalyticsRoutes(app: Express, authenticateUser: RequestHandler) {
  ensureDashboardEventsTable().catch((err) => console.error("[DashboardAnalytics] table setup failed:", err));

  app.post("/api/dashboard-events", authenticateUser, async (req: any, res) => {
    // Never let analytics affect the collector: always answer 204, even on failure.
    // The insert is awaited so a client's sequential batches land in order
    // (an outcome must find the click it follows).
    const list = Array.isArray(req.body?.events) ? req.body.events.slice(0, MAX_EVENTS_PER_REQUEST) : [];
    const events = list.map(parseDashboardEvent).filter((e: DashboardEventInput | null): e is DashboardEventInput => e !== null);
    if (events.length && req.user?.id && allowEvents(req.user.id, events.length)) {
      const header = req.headers["x-app-platform"];
      const platform = typeof header === "string" && PLATFORMS.includes(header) ? header : null;
      await recordDashboardEvents(req.user.id, platform, events, parseLayoutVersion(req.body?.layoutVersion)).catch((err) =>
        console.error("[DashboardAnalytics] record failed:", err?.message ?? err));
    }
    res.status(204).end();
  });

  app.get("/api/admin/dashboard-analytics", authenticateUser, async (req: any, res) => {
    if (!req.user?.isAdmin) return res.status(403).json({ message: "Admin access required" });
    const requested = Number(req.query.days);
    const days = [1, 7, 30, 90].includes(requested) ? requested : 30;
    try {
      res.set("Cache-Control", "no-store");
      res.json(await getDashboardAnalyticsReport(days));
    } catch (err) {
      console.error("[DashboardAnalytics] report failed:", err);
      res.status(500).json({ message: "Failed to load dashboard analytics" });
    }
  });
}
