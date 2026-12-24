import { sql } from 'drizzle-orm';
import type { db } from '../db';
import { giftEnd, inChristmas } from '../../shared/holiday';
import { audience, catchUpJob, job } from './audience';

// One-time Christmas-only exception. No enrollment in ongoing campaigns.
// The original queue retains both its account and mailbox uniqueness guards.
export const catchUpId = 20261224;
type Client = Pick<typeof db,'execute'>;
export async function queueCatchUp(tx: Client, capacity: number, now = Date.now()) {
  if (!inChristmas(now) || giftEnd - now <= 60000) return 0;
  const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext('christmas-2026-catch-up')) ok`);
  if (!lock.rows[0]?.ok) return 'wait';
  const ready = await tx.execute(sql`select id from holiday_campaign where id=2026
    and not exists(select 1 from holiday_campaign where id=${catchUpId})
    and exists(select 1 from holiday_queue where state='sent')
    and not exists(select 1 from holiday_queue where state in ('pending','working','retry'))
    for update`);
  if (!ready.rows.length) return 0;
  const { people } = await audience(undefined, true, tx);
  if (!(capacity >= people.length) || giftEnd - now <= (people.length * 2 + 60) * 1000) return 'wait';
  const marker = await tx.execute(sql`insert into holiday_campaign(id,community)
    select ${catchUpId},community from holiday_campaign where id=2026 on conflict do nothing returning id`);
  if (!marker.rows.length || !people.length) return 0;
  const queued = await tx.execute(sql`insert into holiday_queue(user_id,recipient_hash) values
    ${sql.join(people.map(p => sql`(${p.id},${p.hash})`), sql`, `)} on conflict do nothing returning user_id`);
  return queued.rows.length;
}

export function catchUpRecheck(id: number, addr: string, logId: number) {
  return sql`u.email_updates and u.total_logins>=2 and not exists (
    select 1 from email_logs l where l.job_name in (${job},${catchUpJob}) and l.id<>${logId}
    and (l.user_id=${id} or lower(trim(l.email))=${addr})
  )`;
}
