import { sql } from "drizzle-orm";
import { db } from "../db";
import { badgeService } from "../badge-service";
import { holidayName, inChristmas } from "../../shared/holiday";

let ready: Promise<number> | undefined;
export function ensureHolidayBadge() {
  return (ready ??= db
    .transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(261224500)`);
      await tx.execute(sql`insert into badges(name,description,icon_url,category,requirement,rarity,points,unlock_hint)
      values (${holidayName},'Even heroes take time to celebrate.','/email-assets/holiday-2026.png','Event',
      '{"type":"christmas_2026","edition":"Christmas 2026"}','special',500,'Christmas 2026 • Visit on December 24 or 25 (Central time)') on conflict(name) do nothing`);
      const {
        rows: [badge],
      } = await tx.execute(
        sql`select id from badges where name=${holidayName} and points=500`,
      );
      if (!badge) throw Error("Holiday badge configuration mismatch");
      return Number(badge.id);
    })
    .catch((error) => {
      ready = undefined;
      throw error;
    }));
}

// Server-timestamped visit evidence only. last_login can skip same-day opens;
// a dashboard view or recorded native launch independently proves presence.
export async function catchUpChristmas() {
  if (!inChristmas()) return;
  const id = await ensureHolidayBadge();
  await db.execute(sql`with visits as (
    select id as user_id,last_login as visited from users
    union all select user_id,created_at from dashboard_events where event_type='view'
    union all select user_id,created_at from native_mobile_login_events
  ) insert into user_badges(user_id,badge_id,earned_at,retro)
    select v.user_id,${id},min(v.visited),true from visits v join users u on u.id=v.user_id
    where u.firebase_uid <> 'SYSTEM_USER_MCV' and v.visited >= timestamp '2026-12-24 06:00:00'
    and v.visited <= (now() at time zone 'UTC') and v.visited < timestamp '2026-12-26 06:00:00'
    and (clock_timestamp() at time zone 'America/Chicago')::date in (date '2026-12-24',date '2026-12-25')
    group by v.user_id on conflict(user_id,badge_id) do nothing`);
}
export async function checkChristmas(userId: number) {
  if (!inChristmas()) return false;
  const id = await ensureHolidayBadge();
  if (!inChristmas() || (await badgeService.hasUserEarnedBadge(userId, id)))
    return false;
  return badgeService.awardBadge(userId, id, true);
}
