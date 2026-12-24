import { sql } from "drizzle-orm";
import { db } from "../db";
import { computeUserXp } from "../services/xpService";
import type { Community, Recap } from "./template";

export async function community(): Promise<Community> {
  const {
    rows: [row],
  } =
    await db.execute(sql`with collectors as (select id,is_admin from users where firebase_uid<>'SYSTEM_USER_MCV')
 select count(*)::int catalog,count(distinct s.id)::int subsets,count(distinct m.id)::int sets,
 (select count(*)::int from collectors) collectors,
 (select coalesce(sum(quantity),0)::int from user_collections join collectors u on u.id=user_id where quantity>0) copies,
 (select count(*)::int from user_badges join collectors u on u.id=user_id) badges,
 (select count(*)::int from pending_card_images join collectors u on u.id=user_id where not u.is_admin and status='approved' and (front_image_url is not null or back_image_url is not null)) uploads
 from cards c join card_sets s on s.id=c.set_id left join main_sets m on s.main_set_id=m.id
 where c.archived_at is null and s.is_active and s.archived_at is null and m.archived_at is null and coalesce(m.is_active,true)`);
  return row as Community;
}
export async function recap(userId: number): Promise<Recap> {
  const {
    rows: [row],
  } = await db.execute(sql`
    with owned as materialized (
      select card_id, sum(quantity) as copies from user_collections
      where user_id=${userId} and quantity>0 group by card_id
    ), represented as (
      select distinct m.id from owned o join cards c on c.id=o.card_id
      join card_sets s on s.id=c.set_id join main_sets m on m.id=s.main_set_id
      where c.archived_at is null and s.is_active and s.archived_at is null
        and m.is_active and m.archived_at is null
    )
    select (select coalesce(sum(copies),0)::int from owned) copies,
      (select count(*)::int from user_badges where user_id=${userId}) badges,
      count(*)::int sets,
      count(*) filter (where not exists (
        select 1 from card_sets s join cards c on c.set_id=s.id
        where s.main_set_id=r.id and s.is_active and s.archived_at is null
          and c.archived_at is null and c.id not in (select card_id from owned where card_id is not null)
      ))::int completed
    from represented r`);
  if (!row.copies) return { copies: 0 };
  const { progress, totalXp } = await computeUserXp(userId);
  return {
    copies: Number(row.copies),
    sets: Number(row.sets),
    badges: Number(row.badges),
    completed: Number(row.completed),
    level: progress.level,
    totalXp,
  };
}
