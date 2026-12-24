import { sql } from "drizzle-orm";
import { db } from "../db";
import { accountDeletionRecipientHash } from "../services/accountDeletion";
export const job = "campaign-christmas-2026";
export const catchUpJob = job + "-catch-up";
export type Recipient = { id: number; addr: string; hash: string; offer: boolean };

// Only for the empty-vault variant. Side Kick accounts can have status 'active'
// by default, so use plan and billing history rather than that status alone.
// Both callers alias users as u. Never treat inactivity as eligibility.
export const holidayOfferEligible = sql`(
  u.plan='SIDE_KICK' and not u.is_admin and u.complimentary_access_granted_at is null
  and u.upgraded_at is null and u.stripe_customer_id is null
  and u.stripe_subscription_id is null and u.apple_original_transaction_id is null
  and not exists(select 1 from subscription_truth_snapshots ss where ss.user_id=u.id)
  and not exists(select 1 from user_collections uc where uc.user_id=u.id and uc.quantity>0)
)`;
// Normalize and de-duplicate across all accounts before checking consent. Never
// send a personalized recap where two accounts share the same mailbox.
export async function audience(id?: number, catchUp = false, client: Pick<typeof db, "execute"> = db) {
  const { rows } = await client.execute(sql`with accounts as (
   select id,lower(trim(email)) addr,${catchUp ? sql`email_updates and total_logins>=2` : sql`marketing_opt_in`} consent,count(*) over(partition by lower(trim(email)))>1 as duplicate
   from users where firebase_uid<>'SYSTEM_USER_MCV'
 ), blocked as (
   select lower(trim(e.email)) addr from email_events e where e.event_type in ('complained','bounced','suppressed','email.bounced','email.complained','email.suppressed','unsubscribed','email.unsubscribed','unsubscribe')
   union select lower(trim(m.email)) from email_events e join email_logs m on e.provider_message_id=m.provider_message_id
   where e.event_type in ('complained','bounced','suppressed','email.bounced','email.complained','email.suppressed','unsubscribed','email.unsubscribed','unsubscribe')
 ), recent as (
   select distinct lower(trim(email)) addr from email_logs where sent_at>now()-interval '14 days'
   and (job_name like 'lifecycle-%' or job_name like 'campaign-%') and job_name<>'lifecycle-welcome'
   and job_name not like '%-test' and status<>'failed'
 ) select a.*,${holidayOfferEligible} as offer,b.addr is not null blocked,r.addr is not null recent,j.user_id is not null deleting
 from accounts a join users u on u.id=a.id left join blocked b using(addr) left join recent r using(addr) left join account_deletion_jobs j on j.user_id=a.id
 where true ${id ? sql`and a.id=${id}` : sql``}
 ${catchUp && id === undefined ? sql`and not u.marketing_opt_in and not exists (
   select 1 from holiday_queue q where q.user_id=u.id
 ) and not exists (
   select 1 from email_logs l where l.job_name in (${job},${catchUpJob})
   and (l.user_id=u.id or lower(trim(l.email))=a.addr)
 )` : sql``}`);
  const suppressed = new Set(
    (
      await client.execute(
        sql`select recipient_hash from account_deletion_email_suppressions`,
      )
    ).rows.map((r) => r.recipient_hash),
  );
  const people: Recipient[] = [];
  const counts = {
    registered: rows.length,
    consented: 0,
    optOut: 0,
    blocked: 0,
    deleted: 0,
    invalid: 0,
    duplicate: 0,
    capped: 0,
    standard: 0,
    eligible: 0,
    offer: 0,
  };
  for (const row of rows) {
    if (!row.consent) {
      counts.optOut++;
      continue;
    }
    counts.consented++;
    const addr = String(row.addr),
      hash = accountDeletionRecipientHash(addr);
    if (row.deleting || suppressed.has(hash)) {
      counts.deleted++;
      continue;
    }
    if (row.blocked) {
      counts.blocked++;
      continue;
    }
    if (row.duplicate) {
      counts.duplicate++;
      continue;
    }
    if (
      !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(addr) ||
      addr.length > 254
    ) {
      counts.invalid++;
      continue;
    }
    if (row.recent) counts.capped++;
    else counts.standard++;
    const offer = row.offer === true;
    if (offer) counts.offer++;
    people.push({ id: Number(row.id), addr, hash, offer });
  }
  counts.eligible = people.length;
  return { counts, people };
}
