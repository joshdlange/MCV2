import { reviewStages } from "../shared/nativeReviewEvents";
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
  "intel_cta",
  "intel_prev",
  "intel_next",
  // Not a dashboard control: a card search actually run on the Card Search
  // page (any entry point). Used only for the activation funnel.
  "card_search_run",
] as const;

export const MISSION_VARIANTS = [
  "build_your_vault",
  "show_off_your_pc",
  "power_the_archive",
  "start_your_wishlist",
  "level_up",
] as const;

/** Vault Intel insight types; stored in mission_variant for intel events. */
export const INTEL_TYPES = [
  "set_completion",
  "valuable_card",
  "rare_owned",
  "missing_images",
  "milestone",
  "new_catalog_cards",
  "latest_addition",
] as const;
const INTEL_ELEMENTS = ["intel_cta", "intel_prev", "intel_next"] as const;
/** How an insight came into view: today's featured pick or manual browsing. */
const INTEL_SOURCES = ["intel_featured", "intel_browse"] as const;

export const DASHBOARD_OUTCOMES = ["card_added", "scan_completed", "share_completed"] as const;

const EVENT_TYPES = ["view", "mission_impression", "intel_impression", "click", "outcome", "native_review"] as const;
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
  const variant = r.missionVariant;
  const missionVariant = variant == null ? null : isOneOf(MISSION_VARIANTS, variant) ? variant : undefined;
  const intelType = variant == null ? null : isOneOf(INTEL_TYPES, variant) ? variant : undefined;
  if (missionVariant === undefined && intelType === undefined) return null;
  const isIntelElement = isOneOf(INTEL_ELEMENTS, r.element);
  // Variant belonging to the element's family (Mission CTA or Vault Intel), else null.
  const variantFor = (element: unknown) =>
    element === "mission_cta" ? missionVariant ?? null : isOneOf(INTEL_ELEMENTS, element) ? intelType ?? null : null;

  switch (r.type) {
    case "native_review":
      if (!isOneOf(reviewStages, r.element) || variant != null || r.outcome != null) return null;
      return { type: r.type, viewId: r.viewId, element: r.element, missionVariant: null, outcome: null };
    case "view":
      return { type: "view", viewId: r.viewId, element: null, missionVariant: null, outcome: null };
    case "mission_impression":
      if (!missionVariant) return null;
      return { type: "mission_impression", viewId: r.viewId, element: null, missionVariant, outcome: null };
    case "intel_impression":
      if (!intelType || !isOneOf(INTEL_SOURCES, r.element)) return null;
      return { type: "intel_impression", viewId: r.viewId, element: r.element, missionVariant: intelType, outcome: null };
    case "click":
      if (!isOneOf(DASHBOARD_ELEMENTS, r.element)) return null;
      if ((r.element === "mission_cta" || isIntelElement) && !variantFor(r.element)) return null;
      return { type: "click", viewId: r.viewId, element: r.element, missionVariant: variantFor(r.element), outcome: null };
    case "outcome":
      if (!isOneOf(DASHBOARD_ELEMENTS, r.element) || !isOneOf(DASHBOARD_OUTCOMES, r.outcome)) return null;
      return { type: "outcome", viewId: r.viewId, element: r.element, missionVariant: variantFor(r.element), outcome: r.outcome };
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
    if (e.type === "native_review" && platform !== "ios" && platform !== "android") continue;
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

  const intelTypes = sql.join(INTEL_TYPES.map((t) => sql`${t}`), sql`, `);
  const [totalsR, windowsR, dailyR, platformR, missionR, elementsR, outcomesR, firstR, layoutR, intelR, intelTotalsR, reviews] = await Promise.all([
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
      FROM dashboard_events WHERE event_type = 'click' AND created_at >= ${since} AND element <> 'card_search_run'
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
    db.execute(sql`
      SELECT mission_variant AS type,
             count(*) FILTER (WHERE event_type = 'intel_impression' AND element = 'intel_featured') AS featured,
             count(*) FILTER (WHERE event_type = 'intel_impression' AND element = 'intel_browse') AS browsed,
             count(DISTINCT view_id) FILTER (WHERE event_type = 'intel_impression') AS seen_views,
             count(DISTINCT user_id) FILTER (WHERE event_type = 'intel_impression') AS viewers,
             count(*) FILTER (WHERE event_type = 'click' AND element IN ('intel_prev', 'intel_next')) AS navigated_to,
             count(*) FILTER (WHERE event_type = 'click' AND element = 'intel_cta') AS cta_clicks,
             count(DISTINCT user_id) FILTER (WHERE event_type = 'click' AND element = 'intel_cta') AS clickers,
             count(DISTINCT view_id) FILTER (WHERE event_type = 'click' AND element = 'intel_cta') AS clicked_views
      FROM dashboard_events
      WHERE created_at >= ${since} AND mission_variant IN (${intelTypes})
        AND (event_type = 'intel_impression' OR (event_type = 'click' AND element IN ('intel_cta', 'intel_prev', 'intel_next')))
      GROUP BY 1 ORDER BY 2 DESC, 3 DESC`),
    db.execute(sql`
      SELECT count(DISTINCT view_id) FILTER (WHERE event_type = 'intel_impression') AS views_with_intel,
             count(DISTINCT view_id) FILTER (WHERE event_type = 'click' AND element IN ('intel_prev', 'intel_next')) AS views_browsed,
             count(*) FILTER (WHERE event_type = 'click' AND element = 'intel_prev') AS prev_clicks,
             count(*) FILTER (WHERE event_type = 'click' AND element = 'intel_next') AS next_clicks,
             count(DISTINCT view_id) FILTER (WHERE event_type = 'click' AND element = 'intel_cta') AS views_with_cta
      FROM dashboard_events
      WHERE created_at >= ${since} AND (event_type = 'intel_impression' OR element IN ('intel_cta', 'intel_prev', 'intel_next'))`),
    db.execute(sql`
      SELECT coalesce(platform,'all') AS platform, element, count(distinct user_id)::int AS collectors
      FROM dashboard_events WHERE event_type='native_review' AND platform in ('ios','android')
        AND created_at >= ${since} GROUP BY GROUPING SETS ((platform,element),(element))`),
  ]);

  const t = totalsR.rows[0] as any;
  const views = num(t?.views);
  const impressions = num(t?.impressions);
  const w = windowsR.rows[0] as any;

  return {
    days,
    nativeReviews: reviews.rows,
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
    intel: (() => {
      const it = intelTotalsR.rows[0] as any;
      const viewsWithIntel = num(it?.views_with_intel);
      return {
        viewsWithIntel,
        viewsBrowsed: num(it?.views_browsed),
        prevClicks: num(it?.prev_clicks),
        nextClicks: num(it?.next_clicks),
        // Share of dashboard visits showing Vault Intel that used prev/next, or its action.
        browseRate: rate(num(it?.views_browsed), viewsWithIntel),
        ctaRate: rate(num(it?.views_with_cta), viewsWithIntel),
        byType: (intelR.rows as any[]).map((r) => ({
          type: r.type,
          featured: num(r.featured),
          browsed: num(r.browsed),
          viewers: num(r.viewers),
          navigatedTo: num(r.navigated_to),
          ctaClicks: num(r.cta_clicks),
          clickers: num(r.clickers),
          // Share of visits where this insight was seen that led to its action.
          ctr: rate(num(r.clicked_views), num(r.seen_views)),
        })),
      };
    })(),
  };
}

/**
 * New-collector activation funnel, built from existing data: account rows,
 * the setup-complete stamp, card-search events and collection rows. Cohort =
 * accounts created in the window, grouped by signup week (Central time).
 * Card-search tracking only exists from its release onward; earlier cohorts
 * show it as not tracked rather than zero.
 */
export async function getActivationReport(days: number) {
  await ensureDashboardEventsTable();
  const r = await db.execute(sql`
    WITH cohort AS (
      SELECT u.id, u.created_at, u.onboarding_complete,
        date_trunc('week', u.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago')::date AS week
      FROM users u
      WHERE u.created_at >= now() - make_interval(days => ${days}) AND coalesce(u.is_admin, false) = false
    ), first_card AS (
      SELECT uc.user_id, min(uc.acquired_date) AS at
      FROM user_collections uc JOIN cohort c ON c.id = uc.user_id
      GROUP BY 1
    ), first_search AS (
      SELECT e.user_id, min(e.created_at) AS at
      FROM dashboard_events e JOIN cohort c ON c.id = e.user_id
      WHERE e.event_type = 'click' AND e.element IN ('search_submit', 'card_search_run')
      GROUP BY 1
    ), joined AS (
      SELECT c.*, fc.at AS card_at, fs.at AS search_at,
        extract(epoch FROM (fc.at - c.created_at)) / 60.0 AS minutes_to_card
      FROM cohort c LEFT JOIN first_card fc ON fc.user_id = c.id LEFT JOIN first_search fs ON fs.user_id = c.id
    )
    SELECT week::text AS week,
      count(*)::int AS signups,
      count(*) FILTER (WHERE onboarding_complete)::int AS setup_complete,
      count(*) FILTER (WHERE search_at IS NOT NULL)::int AS searched,
      count(*) FILTER (WHERE card_at IS NOT NULL)::int AS added_card,
      count(*) FILTER (WHERE card_at IS NOT NULL AND minutes_to_card <= 1440)::int AS added_within_24h,
      count(*) FILTER (WHERE created_at <= now() - interval '24 hours')::int AS signups_24h_old,
      count(*) FILTER (WHERE created_at <= now() - interval '24 hours' AND card_at IS NOT NULL AND minutes_to_card <= 1440)::int AS added_within_24h_mature,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes_to_card) FILTER (WHERE card_at IS NOT NULL)::float AS median_minutes_to_card
    FROM joined GROUP BY 1 ORDER BY 1 DESC`);
  const first = await db.execute(sql`
    SELECT min(created_at) AS first FROM dashboard_events WHERE event_type = 'click' AND element = 'card_search_run'`);
  const searchTrackedSince = (first.rows[0] as any)?.first ?? null;
  const weeks = (r.rows as any[]).map((w) => ({
    week: w.week,
    signups: num(w.signups),
    setupComplete: num(w.setup_complete),
    searched: num(w.searched),
    addedCard: num(w.added_card),
    // Only accounts at least a day old can be judged on the 24-hour goal.
    within24h: { eligible: num(w.signups_24h_old), added: num(w.added_within_24h_mature), rate: rate(num(w.added_within_24h_mature), num(w.signups_24h_old)) },
    medianMinutesToFirstCard: w.median_minutes_to_card == null ? null : Math.round(Number(w.median_minutes_to_card)),
  }));
  return { days, searchTrackedSince, weeks };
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

  app.get("/api/admin/activation", authenticateUser, async (req: any, res) => {
    if (!req.user?.isAdmin) return res.status(403).json({ message: "Admin access required" });
    const requested = Number(req.query.days);
    const days = [30, 60, 90].includes(requested) ? requested : 60;
    try {
      res.set("Cache-Control", "no-store");
      res.json(await getActivationReport(days));
    } catch (err) {
      console.error("[Activation] report failed:", err);
      res.status(500).json({ message: "Failed to load activation report" });
    }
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
