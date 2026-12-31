import { db } from "../db";
import { accountDeletionRecipientHash } from "../services/accountDeletion";
import { sendResendEmail } from "../services/emailService";
import { lifecycleTemplate, EMAIL_MONTHLY_SEND_LIMIT } from "./lifecycleEmails";
import type Stripe from "stripe";
import { sql } from "drizzle-orm";
import { product, verifiedPrice, origin } from "../services/heroBilling";

export const apologyKey = "android-upgrade-apology-dec26";
export const apologyJob = `service-${apologyKey}`;
export const subject = "I’m sorry about the Android upgrade error";
export const apologyCode = "WNFREE3";
const ctaUrl = `${origin}/subscribe?interval=monthly`;
export const apologyContent = {
  heroKey: "email-hero-upgrade" as const,
  eyebrow: "A note from Josh",
  heading: "I’m sorry we sent you in circles.",
  preheader:
    "You tried to upgrade on Android. We got in your way, and I want to make it right.",
  paragraphs: [
    "Hey collector,",
    "You tapped Upgrade in the Android app, and a bug sent you right back to the same screen. You did everything right. We got it wrong.",
    'We’ve changed how checkout opens on Android. To make up for the hassle, I’d like to give you <strong style="color:#fff">three months of Super Hero for free.</strong>',
    "Open the link below in your browser and sign in with your usual MCV account. Choose <strong>Monthly</strong>, enter the code at checkout, and make sure the total due today is <strong>$0</strong> before you confirm.",
    "If you’ve already paid or the discount doesn’t appear, please don’t submit another payment. Reply to this email and I’ll help you personally.",
    'Thanks for giving us another shot.<br><strong style="color:#fff">Josh</strong><br>Founder, Marvelous Card Vault',
  ],
  codeBlock: {
    code: apologyCode,
    note: "Your first three months of Super Hero Monthly are free.",
  },
  ctaLabel: "Open monthly checkout",
  ctaUrl,
  footnote:
    "Monthly plan only. Renews at $5/month after three months unless you cancel before renewal.",
};

// One authorized service-resolution notice, not a recurring lifecycle journey.
// No addresses in source. A new click or a later opt-in cannot expand this list.
export const apologyAudience = sql`
  SELECT u.id, u.email FROM users u
  WHERE u.id IN (3249,3641,4323,4388) AND NOT u.is_admin
    AND u.stripe_customer_id IS NULL AND u.plan='SIDE_KICK' AND u.upgraded_at IS NULL AND u.stripe_subscription_id IS NULL
    AND u.apple_original_transaction_id IS NULL AND u.complimentary_access_granted_at IS NULL
    AND u.subscription_status NOT IN ('past_due','unpaid','trialing') AND trim(u.email) <> ''
    AND NOT EXISTS (SELECT 1 FROM account_deletion_jobs d WHERE d.user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM subscription_truth_events t WHERE t.user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM users other WHERE other.id<>u.id AND lower(trim(other.email))=lower(trim(u.email)))
    AND NOT EXISTS (SELECT 1 FROM email_events ev LEFT JOIN email_logs m ON m.provider_message_id=ev.provider_message_id
      WHERE (lower(trim(ev.email))=lower(trim(u.email)) OR lower(trim(m.email))=lower(trim(u.email)))
      AND ev.event_type IN ('email.bounced','email.complained','bounced','complained','email.suppressed','suppressed'))
    AND NOT EXISTS (SELECT 1 FROM email_logs l WHERE l.job_name=${apologyJob}
      AND (l.user_id=u.id OR lower(trim(l.email))=lower(trim(u.email))))
    AND EXISTS (SELECT 1 FROM analytics_events e WHERE e.user_id=u.id AND e.platform='android'
      AND e.event_type='upgrade_clicked' AND e.created_at >= timestamp '2026-12-28 06:00'
      AND e.created_at < timestamp '2026-12-31 02:44')`;

// Verify the live offer, never create or modify discounts to make it pass.
export async function verifyApologyOffer(stripe: Stripe, count: number) {
  await verifiedPrice(stripe, "monthly");
  const matches = await stripe.promotionCodes.list({
    code: apologyCode,
    active: true,
    limit: 2,
  });
  const p = matches.data[0];
  const available = (
    v: { max_redemptions: number | null; times_redeemed: number },
    expiry: number | null,
  ) =>
    (v.max_redemptions == null ||
      v.max_redemptions - v.times_redeemed >= count) &&
    (!expiry || expiry > Date.now() / 1000 + 86400);
  if (
    matches.data.length !== 1 ||
    !p.livemode ||
    !p.active ||
    p.code.toUpperCase() !== apologyCode ||
    p.customer ||
    // First-time-only is safe ONLY with the per-address and linked-ID checks below.
    p.restrictions.minimum_amount ||
    !available(p, p.expires_at)
  )
    return false;
  const coupon = await stripe.coupons.retrieve(
    typeof p.coupon === "string" ? p.coupon : p.coupon.id,
    { expand: ["applies_to"] },
  );
  return (
    coupon.valid &&
    coupon.duration === "repeating" &&
    coupon.duration_in_months === 3 &&
    (coupon.percent_off === 100 ||
      (coupon.amount_off === 500 && coupon.currency === "usd")) &&
    (!coupon.applies_to?.products.length ||
      coupon.applies_to.products.includes(product)) &&
    available(coupon, coupon.redeem_by)
  );
}

// This code is deliberately not registered with the hourly campaign scheduler.
// A committed claim survives crashes and ambiguous provider responses.
type Recipient = { id: number; email: string };
const deadline = Date.parse("2027-01-08T06:00:00Z");

// More conservative than Stripe: even an unused customer requires review.
// Use the same email lookup as checkout. Never create a customer to test a code.
export async function firstTimeAddress(stripe: Stripe, email: string) {
  if (!email || email.trim() !== email) return false;
  for (const address of new Set([email, email.toLowerCase()])) {
    const matches = await stripe.customers.list({ email: address, limit: 1 });
    if (matches.has_more !== false || matches.data.length !== 0) return false;
  }
  return true;
}

export async function sendApology({id,email}: Recipient, stripe: Stripe, send: typeof sendResendEmail) {
  if (!(await firstTimeAddress(stripe, email))) return "history-review";
  const claim = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${apologyJob}))`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('email-monthly-budget'))`,
    );
    const result = await tx.execute(sql`
      INSERT INTO email_logs(user_id,email,template,subject,job_name,status,sent_at)
      SELECT id,email,${apologyKey},${subject},${apologyJob},'sending',now()
      FROM (${apologyAudience}) recipients WHERE id=${id} AND email=${email}
      AND (SELECT count(*) FROM email_logs WHERE sent_at>=date_trunc('month',now()) AND status<>'failed') < ${EMAIL_MONTHLY_SEND_LIMIT}
      RETURNING id,email`);
    return result.rows[0] as { id: number; email: string } | undefined;
  });
  if (!claim) return "skipped";
  try {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${"user-outbound-email:" + id}))`,
      );
      const current =
        await tx.execute(sql`select 1 from users u where u.id=${id} and u.email=${claim.email}
        and u.plan='SIDE_KICK' and u.stripe_subscription_id is null and u.stripe_customer_id is null
        and u.upgraded_at is null and u.apple_original_transaction_id is null and u.complimentary_access_granted_at is null
        and not exists(select 1 from subscription_truth_events where user_id=u.id)
        and not exists(select 1 from account_deletion_jobs where user_id=u.id)
        and not exists(select 1 from account_deletion_email_suppressions where recipient_hash=${accountDeletionRecipientHash(claim.email)})`);
      if (!current.rows.length) throw Error("Account unavailable");
      const messageId = await send({
        to: claim.email,
        subject,
        ...lifecycleTemplate(apologyContent),
        from: "Josh at Marvelous Card Vault <no-reply@marvelcardvault.com>",
        replyTo: "josh@marvelcardvault.com",
        template: apologyKey,
        jobName: apologyJob,
        idempotencyKey: `${apologyJob}-${id}`,
        skipLog: true,
      });
      if (!messageId) throw Error("Message not confirmed");
      await tx.execute(
        sql`update email_logs set status='sent',provider_message_id=${messageId},sent_at=now() where id=${claim.id}`,
      );
    });
    return "sent";
  } catch {
    await db.execute(
      sql`update email_logs set status='failed',error='Delivery not confirmed. Review before retrying.' where id=${claim.id} and status='sending'`,
    );
    return "failed";
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export async function checkApologyDelivery() {
  const { rows: [result] } = await db.execute(sql`
    select count(*)::int as claimed,
      count(distinct provider_message_id) filter(where status='sent')::int as accepted,
      count(*) filter(where exists (select 1 from email_events e where e.provider_message_id=l.provider_message_id
        and e.event_type in ('delivered','email.delivered')))::int as delivered,
      count(*) filter(where exists (select 1 from email_events e where e.provider_message_id=l.provider_message_id
        and e.event_type in ('bounced','complained','suppressed','email.bounced','email.complained','email.suppressed')))::int as rejected
    from email_logs l where job_name=${apologyJob}`);
  return { ...result, confirmed: result.claimed === 4 && result.accepted === 4 && result.delivered === 4 && result.rejected === 0 };
}

// A provider ID is not proof of delivery. Poll receipts only, never resubmit
// an uncertain send. The completion marker is written after all four receipts.
export async function runApologyBatch(stripe: Stripe, send: typeof sendResendEmail, wait = pause) {
  let stage = "audience";
  try {
    const batch = await db.execute(sql`${apologyAudience} order by u.id`);
    if (batch.rows.length) {
      stage = "monthly price or promotion verification";
      if (!(await verifyApologyOffer(stripe, batch.rows.length))) throw Error();
      for (const row of batch.rows) {
        if (Date.now() >= deadline) { stage = "expired"; throw Error(); }
        stage = "customer check or email claim";
        const status = await sendApology({id:Number(row.id), email:String(row.email)}, stripe, send);
        if (status !== "sent") console.error("[Android checkout apology]", status);
        await wait(1100);
      }
    }
    stage = "delivery review";
    for (const delay of [0, 5000, 30000, 120000]) {
      if (delay) await wait(delay);
      const result = await checkApologyDelivery();
      console.log("[Android checkout apology]", result);
      if (result.confirmed) {
        await db.execute(sql`insert into startup_migrations(name) values(${apologyJob}) on conflict do nothing`);
        return true;
      }
      if (result.accepted !== 4 || result.rejected) break;
    }
  } catch {
    console.error("[Android checkout apology] Failed at", stage);
  }
  console.error("[Android checkout apology] Incomplete; review claims and provider events. Do not reset claims.");
  return false;
}

export async function onAndroidFixPublished(stripe: Stripe) {
  if (process.env.NODE_ENV !== "production" || process.env.REPLIT_DEPLOYMENT !== "1" || Date.now() >= deadline) return;
  const { readFile } = await import("node:fs/promises");
  const local = await readFile("dist/public/index.html", "utf8");
  const bundle = local.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
  if (!bundle) throw Error("Release bundle not identified");
  // Bounded retry for cold starts, temporary Stripe errors or delayed receipts.
  for (const delay of [10000, 30000, 60000, 120000, 300000]) {
    await pause(delay);
    if (Date.now() >= deadline || (await db.execute(sql`select 1 from startup_migrations where name=${apologyJob}`)).rows.length) return;
    const published = await fetch(`${ctaUrl}&releaseCheck=${Date.now()}`, {
      redirect: "error", signal: AbortSignal.timeout(5000),
    }).then(async res => res.ok && (await res.text()).includes(`src="${bundle}"`)).catch(() => false);
    if (!published) { console.warn("[Android checkout apology] Monthly page release not confirmed"); continue; }
    if (await runApologyBatch(stripe, sendResendEmail)) return;
  }
  console.error("[Android checkout apology] Recovery window exhausted; manual review required.");
}
