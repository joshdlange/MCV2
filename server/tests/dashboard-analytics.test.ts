import { test, after } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "../db";
import {
  parseDashboardEvent,
  recordDashboardEvents,
  getDashboardAnalyticsReport,
  ensureDashboardEventsTable,
  parseLayoutVersion,
} from "../dashboardAnalytics";

const tag = `t${Date.now().toString(36)}`;
const viewA = `${tag}-view-a`;
const viewB = `${tag}-view-b`;

after(async () => {
  await db.execute(sql`DELETE FROM dashboard_events WHERE view_id LIKE ${tag + "%"}`).catch(() => {});
  await pool.end().catch(() => {});
});

test("only allowlisted, well-formed events are accepted", () => {
  assert.deepEqual(parseDashboardEvent({ type: "view", viewId: viewA }), { type: "view", viewId: viewA, element: null, missionVariant: null, outcome: null });
  assert.equal(parseDashboardEvent({ type: "view", viewId: "x" }), null, "short view id");
  assert.equal(parseDashboardEvent({ type: "click", viewId: viewA, element: "delete_everything" }), null);
  assert.equal(parseDashboardEvent({ type: "click", viewId: viewA, element: "mission_cta" }), null, "mission click needs a variant");
  assert.equal(parseDashboardEvent({ type: "mission_impression", viewId: viewA, missionVariant: "free_money" }), null);
  assert.equal(parseDashboardEvent({ type: "outcome", viewId: viewA, element: "add_cards", outcome: "bought_house" }), null);
  // Free-form fields such as search text are never carried through.
  const click = parseDashboardEvent({ type: "click", viewId: viewA, element: "search_submit", query: "spider-man" } as any);
  assert.deepEqual(click, { type: "click", viewId: viewA, element: "search_submit", missionVariant: null, outcome: null });
  // Non-mission clicks drop any variant.
  assert.equal(parseDashboardEvent({ type: "click", viewId: viewA, element: "add_cards", missionVariant: "level_up" })?.missionVariant, null);
});

test("views and impressions are stored once; outcomes need a matching click", async () => {
  await ensureDashboardEventsTable();
  const user = (await db.execute(sql`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0] as any;
  assert.ok(user?.id, "development database needs at least one user");
  const userId = Number(user.id);
  const P = (raw: any) => parseDashboardEvent(raw)!;

  // Rerenders / retries send the same view and impression repeatedly.
  for (let i = 0; i < 3; i++) {
    await recordDashboardEvents(userId, "web", [
      P({ type: "view", viewId: viewA }),
      P({ type: "mission_impression", viewId: viewA, missionVariant: "level_up" }),
    ]);
  }
  // Outcome with no prior click in this view → dropped.
  await recordDashboardEvents(userId, "web", [P({ type: "outcome", viewId: viewA, element: "add_cards", outcome: "card_added" })]);
  // Mission click then outcome → kept, distinguishable from Continue Building.
  await recordDashboardEvents(userId, "ios", [
    P({ type: "click", viewId: viewA, element: "mission_cta", missionVariant: "level_up" }),
    P({ type: "outcome", viewId: viewA, element: "mission_cta", missionVariant: "level_up", outcome: "card_added" }),
  ]);
  // A second visit with a Continue Building click.
  await recordDashboardEvents(userId, "android", [
    P({ type: "view", viewId: viewB }),
    P({ type: "click", viewId: viewB, element: "add_cards" }),
    P({ type: "outcome", viewId: viewB, element: "add_cards", outcome: "card_added" }),
  ], parseLayoutVersion("2026-12-compact"));

  const rows = (await db.execute(sql`
    SELECT event_type, element, mission_variant, outcome, platform, layout_version
    FROM dashboard_events WHERE view_id LIKE ${tag + "%"} ORDER BY id`)).rows as any[];
  const count = (pred: (r: any) => boolean) => rows.filter(pred).length;
  assert.equal(count((r) => r.event_type === "view"), 2);
  assert.equal(count((r) => r.event_type === "mission_impression"), 1);
  assert.equal(count((r) => r.event_type === "outcome"), 2);
  assert.equal(count((r) => r.event_type === "outcome" && r.element === "mission_cta" && r.mission_variant === "level_up"), 1);
  assert.equal(count((r) => r.event_type === "outcome" && r.element === "add_cards"), 1);
  assert.deepEqual([...new Set(rows.map((r) => r.platform))].sort(), ["android", "ios", "web"]);
  assert.equal(count((r) => r.layout_version === "2026-12-compact"), 3);
  assert.equal(parseLayoutVersion("<script>"), null);

  const report = await getDashboardAnalyticsReport(1);
  const mission = report.elements.find((e) => e.element === "mission_cta");
  assert.equal(mission?.denominator, "mission_impressions");
  assert.ok(report.missions.some((m) => m.variant === "level_up" && m.impressions >= 1 && m.clicks >= 1));
  assert.ok(report.outcomes.some((o) => o.element === "add_cards" && o.outcome === "card_added"));
});

test('native review stages are allowlisted, deduplicated across devices, never clicks', async()=>{
  const viewId = `${tag}-review`;
  const parse=(element:string)=>parseDashboardEvent({type:'native_review',element,viewId});
  assert.equal(parse('clicked'),null);
  assert.equal(parse('submitted'),null);
  const userId=Number((await db.execute(sql`select id from users order by id limit 1`)).rows[0].id);
  const before=await getDashboardAnalyticsReport(1);
  await recordDashboardEvents(userId,'web',[parse('failed')!]);
  await recordDashboardEvents(userId,'ios',[parse('attempt')!,parse('attempt')!,parse('resolved')!]);
  await recordDashboardEvents(userId,'android',[parse('attempt')!,parse('unavailable')!]);
  const after=await getDashboardAnalyticsReport(1);
  for (const platform of ['ios','android','all']) {
    const n=(rows:typeof after.nativeReviews)=>Number(rows.find(r=>r.platform===platform && r.element==='attempt')?.collectors??0);
    assert.equal(n(after.nativeReviews),n(before.nativeReviews)+1);
  }
  assert.deepEqual(after.elements,before.elements);
  assert.equal((await db.execute(sql`select id from dashboard_events where view_id=${viewId} and platform='web'`)).rows.length,0);
});
