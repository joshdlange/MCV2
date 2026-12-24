import { sql } from "drizzle-orm";
import { db } from "../db";
import { giftEnd, inChristmas, holidayName } from "../../shared/holiday";
import {
  EMAIL_MONTHLY_SEND_LIMIT,
  getMonthlyEmailUsage,
} from "../jobs/lifecycleEmails";
import { readResendCapacity, sendResendEmail } from "../services/emailService";
import { audience, catchUpJob, holidayOfferEligible, job } from "./audience";
import { queueCatchUp, catchUpId, catchUpRecheck } from "./catchUp";
import { community, recap } from "./stats";
import { renderChristmas, subject } from "./template";

const founder = "josh@marvelcardvault.com";
const testJob = job + "-test";
const live = () =>
  process.env.NODE_ENV === "production" &&
  !!process.env.REPLIT_DEPLOYMENT &&
  inChristmas();
const timeLeft = () => Math.floor((giftEnd - Date.now()) / 1000);
async function tested() {
  const result = await db.execute(
    sql`select id from email_logs where job_name=${testJob} and status='sent' and provider_message_id is not null and sent_at>=timestamp '2026-12-24 06:00' limit 1`,
  );
  return result.rows.length > 0;
}
export async function campaignStatus() {
  const [{ counts }, usage, totals, run, progress, verified, delivery] =
    await Promise.all([
      audience(),
      getMonthlyEmailUsage(),
      community(),
      db.execute(sql`select launched_at from holiday_campaign where id=2026`),
      db.execute(
        sql`select state,count(*)::int n from holiday_queue group by state`,
      ),
      tested(),
      db.execute(
        sql`select e.event_type,count(distinct l.id)::int n from email_logs l join email_events e on e.provider_message_id=l.provider_message_id where l.job_name in (${job},${catchUpJob}) group by e.event_type`,
      ),
    ]);
  return {
    counts,
    provider: live() ? await readResendCapacity() : null,
    usage,
    totals,
    launched: run.rows[0]?.launched_at,
    live: live(),
    seconds: timeLeft(),
    tested: verified,
    progress: Object.fromEntries(progress.rows.map((r) => [r.state, r.n])),
    delivery: Object.fromEntries(delivery.rows.map((r) => [r.event_type, r.n])),
  };
}
async function permit(user: { id: number }, action: string, expected: string) {
  if (!live() || action !== expected || !process.env.RESEND_API_KEY)
    return false;
  const current =
    await db.execute(sql`select u.id from users u join user_badges ub on ub.user_id=u.id join badges b on b.id=ub.badge_id
 where u.id=${user.id} and u.is_admin and b.name=${holidayName} and b.points=500`);
  return !!current.rows.length;
}
export async function testEmail(body: any, user: { id: number }) {
  if (!(await permit(user, body?.approval, "TEST ONLY")))
    throw Error("Not ready");
  const html = renderChristmas(await recap(user.id));
  const id = await sendResendEmail({
    to: founder,
    subject: "[TEST] " + subject,
    html,
    replyTo: founder,
    template: testJob,
    jobName: testJob,
  });
  return { sent: !!id };
}
export async function launch(body: any, user: { id: number }) {
  if (
    !(await permit(user, body?.approval, "SEND CHRISTMAS 2026")) ||
    !(await tested()) ||
    body?.verified !== true
  )
    throw Error("Not approved");
  const [{ people }, snapshot, usage, provider] = await Promise.all([
    audience(),
    community(),
    getMonthlyEmailUsage(),
    readResendCapacity(),
  ]);
  if (
    !people.length ||
    people.length !== body.expected ||
    !Number.isSafeInteger(body.capacity) ||
    Math.min(body.capacity, usage.remaining, provider?.available ?? Infinity) <
      people.length ||
    timeLeft() < people.length * 2 + 300
  )
    throw Error("Check capacity");
  await db.transaction(async (tx) => {
    const started = await tx.execute(
      sql`insert into holiday_campaign(id,community) values (2026,${JSON.stringify(snapshot)}::jsonb) on conflict do nothing returning id`,
    );
    if (!started.rows.length) throw Error("Already launched");
    await tx.execute(
      sql`insert into holiday_queue(user_id,recipient_hash) values ${sql.join(
        people.map((p) => sql`(${p.id},${p.hash})`),
        sql`,`,
      )}`,
    );
  });
  return { queued: people.length };
}

// One durable lease across instances; freeze numeric stats and log id before
// contacting Resend. Retries reuse the exact payload and key for <24 hours.
async function lease() {
  return db.transaction(async (tx) => {
    const run = await tx.execute(
      sql`select id,exists(select 1 from holiday_campaign where id=${catchUpId}) as catch_up from holiday_campaign where id=2026 and next_at<=now() for update skip locked`,
    );
    if (!run.rows.length) return;
    const {
      rows: [row],
    } =
      await tx.execute(sql`update holiday_queue set state='working', next_at=now()+interval '5 minutes'
     where user_id=(select user_id from holiday_queue where state in ('pending','working','retry') and next_at<=now() order by next_at,user_id limit 1 for update skip locked) returning *`);
    await tx.execute(
      sql`update holiday_campaign set next_at=now()+${row ? 1 : 30}*interval '1 second' where id=2026`,
    );
    if (row) return { ...row, catchUp: run.rows[0].catch_up } as any;
  });
}
export async function processNext(
  deliver: typeof sendResendEmail = sendResendEmail,
) {
  if (!live() || timeLeft() <= 60) return;
  const item = await lease();
  if (!item) return;
  const id = Number(item.user_id);
  const deliveryJob = item.catchUp ? catchUpJob : job;
  let logId = item.log_id;
  const finish = async (state: string, messageId?: string) =>
    db.transaction(async (tx) => {
      await tx.execute(
        sql`update holiday_queue set state=${state},recap=null where user_id=${id}`,
      );
      if (logId)
        await tx.execute(
          sql`update email_logs set status=${messageId ? "sent" : "failed"},provider_message_id=${messageId ?? null},error=${messageId ? null : state},sent_at=now() where id=${logId}`,
        );
    });
  try {
    if (
      item.first_at &&
      Date.now() - new Date(item.first_at).getTime() > 23 * 3600000
    )
      return finish("unconfirmed");
    const stats = item.recap ?? (await recap(id));
    const recipient = (await audience(id, item.catchUp)).people[0];
    if (!recipient || recipient.hash !== item.recipient_hash)
      return finish("skipped");
    // Freeze the variant on first claim to keep idempotent retries identical.
    if (!item.recap) stats.offer = stats.copies === 0 && recipient.offer;
    if (stats.offer && !recipient.offer) return finish("skipped");
    if (!logId) {
      logId = await db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${recipient.addr}))`,
        );
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext('email-monthly-budget'))`,
        );
        const {
          rows: [budget],
        } = await tx.execute(
          sql`select count(*)::int used from email_logs where status<>'failed' and sent_at>=date_trunc('month',now())`,
        );
        if (Number(budget.used) >= EMAIL_MONTHLY_SEND_LIMIT) return null;
        const {
          rows: [log],
        } = await tx.execute(
          sql`insert into email_logs(user_id,email,template,subject,job_name,status) values(${id},${recipient.addr},${deliveryJob},${subject},${deliveryJob},'sending') returning id`,
        );
        await tx.execute(
          sql`update holiday_queue set log_id=${log.id},recap=${JSON.stringify(stats)}::jsonb,first_at=now() where user_id=${id}`,
        );
        return log.id;
      });
      if (!logId) {
        await db.execute(
          sql`update holiday_queue set state='retry',next_at=now()+interval '10 minutes' where user_id=${id}`,
        );
        return;
      }
    }
    if (!live() || timeLeft() <= 60) return finish("expired");
    const confirmed = await db.execute(
      sql`select id from users u where id=${id} ${stats.offer ? sql`and ${holidayOfferEligible}` : sql``} and ${item.catchUp ? catchUpRecheck(id, recipient.addr, logId) : sql`marketing_opt_in`} and lower(trim(email))=${recipient.addr} and not exists(select 1 from account_deletion_jobs where user_id=${id})`,
    );
    if (!confirmed.rows.length) return finish("skipped");
    if (!live() || timeLeft() <= 60) return finish("expired");
    const messageId = await deliver({
      to: recipient.addr,
      replyTo: founder,
      subject,
      html: renderChristmas(stats, item.catchUp),
      template: deliveryJob,
      jobName: deliveryJob,
      skipLog: true,
      idempotencyKey: `${job}-${id}`,
    });
    if (!messageId) throw Error("Missing receipt");
    await finish("sent", messageId);
  } catch {
    if (item.attempts >= 4) return finish("unconfirmed");
    await db.execute(
      sql`update holiday_queue set state='retry',attempts=attempts+1,next_at=now()+${30 * 2 ** item.attempts}*interval '1 second' where user_id=${id}`,
    );
  }
}
let running = false;
export function startWorker() {
  if (running || !live()) return;
  running = true;
  let campaignStarted = false;
  let catchUpChecked = false;
  const tick = async () => {
    if (!live() || timeLeft() <= 60) {
      running = false;
      return;
    }
    let wait = 1000;
    try {
      if (!campaignStarted) {
        const { rows } = await db.execute(
          sql`select 1 from holiday_campaign where id=2026`,
        );
        campaignStarted = rows.length > 0;
      }
      if (campaignStarted) {
        const { rows } = await db.execute(
          sql`select 1 from holiday_queue where state in ('pending','working','retry') limit 1`,
        );
        if (!rows.length && !catchUpChecked && process.env.RESEND_API_KEY && await tested()) {
          const existing = await db.execute(sql`select 1 from holiday_campaign where id=${catchUpId}`);
          if (!existing.rows.length) {
            const [usage, provider] = await Promise.all([getMonthlyEmailUsage(), readResendCapacity()]);
            if (!live()) return;
            const result = await db.transaction(tx => queueCatchUp(tx, Math.min(usage.remaining, provider?.available ?? Infinity)));
            if (result === 'wait') {
              console.warn('Christmas catch-up waiting for capacity or campaign lock');
              setTimeout(tick, 60000).unref();
              return;
            }
            console.info('Christmas catch-up: newly queued', result);
          }
          catchUpChecked = true;
          setTimeout(tick, 1000).unref();
          return;
        }
        if (!rows.length) {
          running = false;
          return;
        }
        await processNext();
      } else wait = 15000;
    } catch {
      wait = 15000;
      console.warn("Holiday delivery paused; retrying");
    }
    setTimeout(tick, wait).unref();
  };
  void tick();
}
