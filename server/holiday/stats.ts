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
  } = await db.execute(sql`select coalesce(sum(uc.quantity),0)::int copies,
 count(distinct s.main_set_id)::int sets,(select count(*)::int from user_badges where user_id=${userId}) badges
 from user_collections uc join cards c on uc.card_id=c.id join card_sets s on c.set_id=s.id
 where uc.user_id=${userId} and uc.quantity>0`);
  if (!row.copies) return { copies: 0 };
  const { progress } = await computeUserXp(userId);
  return {
    copies: Number(row.copies),
    sets: Number(row.sets),
    badges: Number(row.badges),
    level: progress.level,
  };
}
