import type Stripe from "stripe";
import type { User } from "../../shared/schema";
import type { HeroInterval } from "../../shared/heroBilling";
import { check, origin, verifiedPrice, subscriptionInterval } from "./heroBilling";

const review = "Billing records need review. Contact support before starting another subscription.";
export function canBuy(user: User) {
  check(
    user.plan === "SIDE_KICK" &&
      !user.complimentaryAccessGrantedAt &&
      !user.stripeSubscriptionId &&
      !["past_due", "unpaid", "trialing"].includes(user.subscriptionStatus ?? ""),
    "Existing membership or billing activity found. Check Account Settings → Billing.",
  );
}
export async function customersFor(stripe: Stripe, user: User) {
  const list = await stripe.customers.list({ email: user.email, limit: 20 });
  check(!list.has_more, review);
  if (user.stripeCustomerId && !list.data.some((c) => c.id === user.stripeCustomerId)) {
    const linked = await stripe.customers.retrieve(user.stripeCustomerId);
    check(!linked.deleted, review);
    list.data.unshift(linked);
  }
  return list.data;
}
export async function openSubscriptions(stripe: Stripe, customers: Stripe.Customer[]) {
  const open: Stripe.Subscription[] = [];
  for (const customer of customers) {
    const subs = await stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 50 });
    check(!subs.has_more, review);
    open.push(...subs.data.filter((s) => !["canceled", "incomplete_expired"].includes(s.status)));
  }
  return open;
}
export async function startCheckout(
  stripe: Stripe,
  user: User,
  interval: HeroInterval,
  link: (customer: string, subscription: string) => Promise<void>,
  unique: (customer: string) => Promise<void>,
) {
  canBuy(user);
  const price = await verifiedPrice(stripe, interval);
  const customers = await customersFor(stripe, user);
  const open = await openSubscriptions(stripe, customers);
  if (open.length) {
    const sub = open[0];
    const owner = customers.find((c) => c.id === sub.customer);
    check(
      open.length === 1 &&
        owner &&
        subscriptionInterval(sub) &&
        sub.status === "active" &&
        !sub.cancel_at &&
        !sub.cancel_at_period_end &&
        (!owner.metadata?.userId || owner.metadata.userId === String(user.id)) &&
        (!sub.metadata.userId || sub.metadata.userId === String(user.id)),
      review,
    );
    check(
      sub.metadata.userId === String(user.id) ||
        owner.metadata?.userId === String(user.id) ||
        owner.id === user.stripeCustomerId,
      review,
    );
    await unique(owner.id);
    await link(owner.id, sub.id);
    return {
      alreadySubscribed: true,
      message: "Your existing subscription was linked. Refresh your account. No new charge was made.",
    };
  }
  const owned = customers.filter((c) => c.metadata?.userId === String(user.id));
  check(user.stripeCustomerId || owned.length === 1 || customers.length <= 1, review);
  const customer =
    customers.find((c) => c.id === user.stripeCustomerId) ??
    owned[0] ??
    customers[0] ??
    (await stripe.customers.create(
      { email: user.email, metadata: { userId: String(user.id) } },
      { idempotencyKey: `mcv-hero-customer:${user.id}` },
    ));
  check(!customer.metadata?.userId || customer.metadata.userId === String(user.id), review);
  // Email alone is insufficient to expose a saved payment method in Checkout.
  if (customers.length && customer.id !== user.stripeCustomerId && customer.metadata?.userId !== String(user.id)) {
    const history = await stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 50 });
    check(
      !history.has_more && history.data.length && history.data.every((s) => s.metadata.userId === String(user.id)),
      review,
    );
  }
  await unique(customer.id);
  if (interval === "annual")
    check(
      !customer.discount && !customer.balance,
      "An existing discount or balance needs review before annual checkout. Contact support.",
    );
  // Existing checkout links remain payable even after a browser navigates back.
  // Resume only our own matching session; expire the old one before changing terms.
  let resume: Stripe.Checkout.Session | undefined;
  for (const c of customers) {
    const sessions = await stripe.checkout.sessions.list({ customer: c.id, status: "open", limit: 50 });
    check(!sessions.has_more, review);
    for (const session of sessions.data.filter((s) => s.mode === "subscription")) {
      check(
        session.metadata?.userId === String(user.id) &&
          session.metadata?.heroInterval &&
          session.client_reference_id === String(user.id),
        review,
      );
      if (c.id === customer.id && session.metadata.heroInterval === interval && session.url && !resume)
        resume = session;
      else await stripe.checkout.sessions.expire(session.id);
    }
  }
  if (resume) return { sessionId: resume.id, url: resume.url };
  const last = (await stripe.checkout.sessions.list({ customer: customer.id, limit: 1 })).data[0];
  check(!last || last.status !== "open" || last.mode !== "subscription", review);
  check(!(await openSubscriptions(stripe, [customer])).length, review);
  const metadata = { userId: String(user.id), userEmail: user.email, heroInterval: interval };
  const session = await stripe.checkout.sessions.create(
    {
      mode: "subscription",
      customer: customer.id,
      client_reference_id: String(user.id),
      metadata,
      subscription_data: { metadata },
      payment_method_types: ["card"],
      line_items: [{ price, quantity: 1 }],
      allow_promotion_codes: interval === "monthly",
      success_url: `${origin}/subscription-success?from_ios=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/subscription-cancelled`,
    },
    { idempotencyKey: `mcv-hero:${user.id}:${customer.id}:${interval}:${last?.id ?? "first"}` },
  );
  check(session.url && session.status === "open", "Checkout expired. Please refresh and try again.");
  return { sessionId: session.id, url: session.url };
}
