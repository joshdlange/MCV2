import { createHash } from "node:crypto";
import type Stripe from "stripe";
import type { HeroBilling, HeroInterval } from "../../shared/heroBilling";
import type { User } from "../../shared/schema";

export const product = "prod_TesyunQbIdKpl9";
export const prices = {
  monthly: "price_1ShZCvHUwjq8stIzSBgrMa10",
  annual: "price_1Uro8VHUwjq8stIzmMSPTehv",
} as const;
export const origin = "https://app.marvelcardvault.com";
export const annualEnabled = () =>
  !["0", "false", "off"].includes((process.env.MCV_ANNUAL_ENABLED ?? "").toLowerCase());
export class BillingConflict extends Error {}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new BillingConflict(message);
}
export function checkoutChoice(body: unknown, platform: unknown): HeroInterval {
  // Older published clients sent an empty POST for the original monthly purchase.
  if (
    body === undefined ||
    (body && typeof body === "object" && !Array.isArray(body) && !Object.keys(body).length)
  )
    return "monthly";
  check(
    body &&
      typeof body === "object" &&
      Object.keys(body).length === 1 &&
      "interval" in body &&
      (body.interval === "monthly" || body.interval === "annual"),
    "Select monthly or annual billing.",
  );
  if (body.interval === "annual")
    check(platform === "web" && annualEnabled(), "Annual checkout is unavailable. No other plan was selected.");
  return body.interval;
}
const id = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id);
export function priceInterval(p: Stripe.Price | undefined): HeroInterval | undefined {
  if (
    !p ||
    id(p.product) !== product ||
    p.currency !== "usd" ||
    p.recurring?.interval_count !== 1 ||
    p.recurring.usage_type !== "licensed" ||
    p.billing_scheme !== "per_unit" ||
    p.transform_quantity
  )
    return;
  if (p.id === prices.monthly && p.unit_amount === 500 && p.recurring.interval === "month") return "monthly";
  if (p.id === prices.annual && p.unit_amount === 5000 && p.recurring.interval === "year") return "annual";
}
export async function verifiedPrice(stripe: Stripe, interval: HeroInterval) {
  const p = await stripe.prices.retrieve(prices[interval], { expand: ["product"] });
  check(
    priceInterval(p) === interval &&
      p.active &&
      typeof p.product !== "string" &&
      !p.product.deleted &&
      p.product.active &&
      !p.recurring?.trial_period_days,
    `The ${interval} price is unavailable. Please contact support.`,
  );
  return p.id;
}
export function verifyOwner(user: User, sub: Stripe.Subscription) {
  check(
    user.stripeSubscriptionId === sub.id &&
      !!user.stripeCustomerId &&
      id(sub.customer) === user.stripeCustomerId &&
      (!sub.metadata.userId || sub.metadata.userId === String(user.id)),
    "Unable to confirm subscription ownership. Please contact support.",
  );
}
export function subscriptionInterval(sub: Stripe.Subscription) {
  const item = sub.items.data[0];
  return !sub.items.has_more && sub.items.data.length === 1 && item.quantity === 1
    ? priceInterval(item.price)
    : undefined;
}
function discounts(obj: any) {
  return Boolean(obj?.discount || obj?.discounts?.length || obj?.coupon || obj?.promotion_code);
}
function simplePhase(phase: Stripe.SubscriptionSchedule.Phase, price: string) {
  return (
    phase.items.length === 1 &&
    id(phase.items[0].price) === price &&
    phase.items[0].quantity === 1 &&
    !discounts(phase) &&
    !discounts(phase.items[0]) &&
    !phase.add_invoice_items?.length &&
    !phase.trial_end
  );
}
export function ownSchedule(sub: Stripe.Subscription, userId: number) {
  const schedule = sub.schedule;
  if (
    !schedule ||
    typeof schedule === "string" ||
    schedule.status !== "active" ||
    schedule.end_behavior !== "release" ||
    schedule.metadata?.mcvAnnual !== String(userId) ||
    id(schedule.subscription) !== sub.id ||
    id(schedule.customer) !== id(sub.customer) ||
    schedule.phases.length !== 2
  )
    return;
  const [first, second] = schedule.phases;
  if (
    simplePhase(first, prices.monthly) &&
    simplePhase(second, prices.annual) &&
    first.end_date === second.start_date &&
    second.start_date === Number(schedule.metadata.mcvBoundary)
  )
    return schedule;
}
export function pendingAnnual(sub: Stripe.Subscription, userId: number) {
  const schedule = ownSchedule(sub, userId);
  if (
    schedule &&
    subscriptionInterval(sub) === "monthly" &&
    schedule.current_phase?.end_date === schedule.phases[1].start_date &&
    sub.items.data[0].current_period_end === schedule.current_phase.end_date
  )
    return schedule.current_phase.end_date;
}
export function describe(
  user: User,
  sub: Stripe.Subscription,
  customer: Stripe.Customer,
  now = Math.floor(Date.now() / 1000),
): HeroBilling {
  verifyOwner(user, sub);
  check(
    customer.id === user.stripeCustomerId &&
      (!customer.metadata?.userId || customer.metadata.userId === String(user.id)),
    "Customer mismatch. Contact support.",
  );
  const item = sub.items.data[0];
  const interval = subscriptionInterval(sub);
  const end = item?.current_period_end;
  const pending = pendingAnnual(sub, user.id);
  const cancellation = sub.cancel_at || (sub.cancel_at_period_end ? end : undefined);
  const revision = createHash("sha256")
    .update([user.id, sub.id, end, id(sub.schedule), interval].join(":"))
    .digest("hex");
  const info: HeroBilling = {
    provider: "stripe",
    status: sub.status,
    interval,
    cancellation,
    pending,
    revision,
    renewal: !cancellation && sub.status === "active" && end > now && interval ? end : undefined,
  };
  if (sub.cancel_at_period_end || sub.cancel_at)
    info.notice = "A cancellation or payment deadline is already scheduled. Check Stripe before making changes.";
  else if (
    sub.status !== "active" ||
    sub.pause_collection ||
    sub.collection_method !== "charge_automatically" ||
    sub.pending_update ||
    sub.pending_invoice_item_interval ||
    sub.billing_thresholds
  )
    info.notice = "Resolve any outstanding billing or pending changes in Stripe first.";
  else if (!interval) info.notice = "Check Stripe for your subscription terms.";
  else if (interval === "monthly") {
    if (!end || end <= now + 300) info.notice = "Renewal is in progress. Check back after renewal.";
    else if (pending) info.undoAllowed = true;
    else if (sub.schedule)
      info.notice = "An existing Stripe schedule must be reviewed before switching. Contact support.";
    else if (user.complimentaryAccessGrantedAt)
      info.notice = "Multiple access sources. Contact support before changing billing.";
    else if (
      sub.automatic_tax?.enabled ||
      sub.default_tax_rates?.length ||
      item.tax_rates?.length ||
      sub.transfer_data ||
      sub.on_behalf_of ||
      sub.application_fee_percent ||
      item.billing_thresholds
    )
      info.notice = "Custom billing terms require support before switching.";
    else if (discounts(sub) || discounts(item) || discounts(customer) || customer.balance)
      info.notice =
        "A discount or account balance needs review. Keep your current benefits and contact support before switching.";
    else if (annualEnabled()) info.switchAllowed = true;
    else info.notice = "Annual switching is currently unavailable.";
  }
  return info;
}

const changed = "Billing details changed. Refresh and review your subscription before confirming.";
export async function readStripe(stripe: Stripe, user: User) {
  check(user.stripeSubscriptionId && user.stripeCustomerId, "Subscription not linked. Please contact support.");
  const [sub, customer] = await Promise.all([
    stripe.subscriptions.retrieve(user.stripeSubscriptionId, { expand: ["schedule", "latest_invoice"] }),
    stripe.customers.retrieve(user.stripeCustomerId),
  ]);
  check(!customer.deleted, changed);
  const info = describe(user, sub, customer);
  const invoice = sub.latest_invoice;
  if (
    info.switchAllowed &&
    (!invoice ||
      typeof invoice === "string" ||
      invoice.status !== "paid" ||
      invoice.amount_paid <= 0 ||
      discounts(invoice) ||
      invoice.total_discount_amounts?.length)
  ) {
    info.switchAllowed = false;
    info.notice = "Switch after a regular paid monthly invoice. Any current promotion stays in place.";
  }
  return { sub, customer, info };
}

// Stripe requires creating from_subscription and adding future phases in separate calls.
// On partial failure never release an unknown schedule or report a speculative date.
export async function changeInterval(stripe: Stripe, user: User, action: "schedule" | "undo", revision: string) {
  const { sub, info } = await readStripe(stripe, user);
  if (action === "schedule" && info.pending) return info;
  if (action === "undo" && !sub.schedule && info.interval === "monthly") return info;
  check(info.revision === revision, changed);
  if (action === "undo") {
    const schedule = ownSchedule(sub, user.id);
    check(info.undoAllowed && schedule && info.pending, changed);
    const released = await stripe.subscriptionSchedules.release(
      schedule.id,
      { preserve_cancel_date: true },
      { idempotencyKey: `mcv-undo:${schedule.id}` },
    );
    check(released.status === "released" && id(released.released_subscription) === sub.id, changed);
    return (await readStripe(stripe, user)).info;
  }
  check(info.switchAllowed && info.renewal && annualEnabled(), info.notice || changed);
  await verifiedPrice(stripe, "annual");
  const previous = await stripe.subscriptionSchedules.list({ customer: user.stripeCustomerId!, limit: 1 });
  const key = `mcv-year:${sub.id}:${info.renewal}:${previous.data[0]?.id ?? "first"}`;
  const schedule = await stripe.subscriptionSchedules.create(
    { from_subscription: sub.id },
    { idempotencyKey: key },
  );
  const phase = schedule.phases[0];
  try {
    check(
      schedule.status === "active" &&
        id(schedule.subscription) === sub.id &&
        schedule.phases.length === 1 &&
        simplePhase(phase, prices.monthly) &&
        schedule.end_behavior === "release" &&
        phase.start_date === sub.items.data[0].current_period_start &&
        phase.end_date === info.renewal,
      changed,
    );
    const fresh = await stripe.subscriptions.retrieve(sub.id);
    verifyOwner(user, fresh);
    check(
      id(fresh.schedule) === schedule.id &&
        !fresh.cancel_at &&
        !fresh.cancel_at_period_end &&
        !fresh.pending_update &&
        !discounts(fresh) &&
        fresh.status === "active" &&
        subscriptionInterval(fresh) === "monthly" &&
        fresh.items.data[0].current_period_end === info.renewal &&
        info.renewal > Date.now() / 1000 + 240,
      changed,
    );
    const result = await stripe.subscriptionSchedules.update(
      schedule.id,
      {
        end_behavior: "release",
        proration_behavior: "none",
        metadata: { mcvAnnual: String(user.id), mcvBoundary: String(info.renewal) },
        phases: [
          {
            start_date: phase.start_date,
            end_date: info.renewal,
            items: [{ price: prices.monthly, quantity: 1 }],
            proration_behavior: "none",
          },
          {
            start_date: info.renewal,
            iterations: 1,
            items: [{ price: prices.annual, quantity: 1 }],
            billing_cycle_anchor: "phase_start",
            proration_behavior: "none",
          },
        ],
      },
      { idempotencyKey: `mcv-phases:${schedule.id}` },
    );
    check(pendingAnnual({ ...sub, schedule: result }, user.id) === info.renewal, changed);
    return (await readStripe(stripe, user)).info;
  } catch (error) {
    // Only detach an unchanged, unconfigured schedule created by this operation.
    const current = await stripe.subscriptionSchedules.retrieve(schedule.id);
    if (
      current.status === "active" &&
      current.end_behavior === "release" &&
      id(current.subscription) === sub.id &&
      !current.metadata?.mcvAnnual &&
      current.phases.length === 1 &&
      JSON.stringify(current.phases) === JSON.stringify(schedule.phases)
    ) {
      await stripe.subscriptionSchedules.release(
        current.id,
        { preserve_cancel_date: true },
        { idempotencyKey: `mcv-clean:${schedule.id}` },
      );
    }
    throw error;
  }
}

export function stripeMix(
  rows: Array<{ provider: string; status: string; interval?: HeroInterval; pendingAnnual?: number }>,
) {
  const paying = rows.filter(
    (r) => r.provider === "stripe" && ["paying", "cancellation_scheduled"].includes(r.status),
  );
  const monthly = paying.filter((r) => r.interval === "monthly").length;
  const annual = paying.filter((r) => r.interval === "annual").length;
  return {
    monthly,
    annual,
    unverified: paying.length - monthly - annual,
    pending: paying.filter((r) => r.interval === "monthly" && r.pendingAnnual).length,
    normalizedMonthly: Math.round(monthly * 500 + (annual * 5000) / 12) / 100,
  };
}
