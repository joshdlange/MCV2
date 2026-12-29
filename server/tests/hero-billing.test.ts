import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import {
  changeInterval,
  checkoutChoice,
  describe,
  ownSchedule,
  prices,
  product,
  readStripe,
  stripeMix,
  subscriptionInterval,
} from "../services/heroBilling";
import { canBuy, startCheckout } from "../services/heroCheckout";
import { assertNoApple, withBillingLock, registerHeroBilling } from "../heroBillingRoutes";
import { toAuthUser } from "../services/userResponses";
import { pool } from "../db";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { recordSubscriptionTransition } from "../services/subscriptionTruth";

const side: any = { id: 42, email: "example@invalid.test", plan: "SIDE_KICK", subscriptionStatus: "active" };
const user = { ...side, plan: "SUPER_HERO", stripeSubscriptionId: "sub", stripeCustomerId: "cus" };
const now = Math.floor(Date.now() / 1000),
  end = now + 604800;
function price(annual = false) {
  return {
    id: annual ? prices.annual : prices.monthly,
    product: { id: product, active: true },
    unit_amount: annual ? 5000 : 500,
    currency: "usd",
    billing_scheme: "per_unit",
    active: true,
    recurring: { interval_count: 1, interval: annual ? "year" : "month", usage_type: "licensed" },
  };
}
function fixture() {
  const customer: any = { id: "cus", metadata: { userId: "42" }, balance: 0 };
  const item = { quantity: 1, current_period_start: now - 10000, current_period_end: end, price: price() };
  const sub: any = {
    id: "sub",
    customer: "cus",
    metadata: { userId: "42" },
    status: "active",
    collection_method: "charge_automatically",
    items: { data: [item] },
    latest_invoice: { status: "paid", amount_paid: 500 },
    schedule: null,
  };
  const sessions: any[] = [];
  const schedules: any[] = [];
  const charges: number[] = [];
  const stripe: any = {
    prices: { retrieve: async (p: string) => price(p === prices.annual) },
    customers: { retrieve: async () => customer, list: async () => ({ data: [customer] }) },
    subscriptions: { retrieve: async () => structuredClone(sub), list: async () => ({ data: [] }) },
    checkout: {
      sessions: {
        list: async ({ status }: any) => ({ data: sessions.filter((s) => !status || s.status === status) }),
        create: async (data: any, opts: any) => {
          assert.ok(opts.idempotencyKey);
          const next = {
            ...data,
            status: "open",
            url: "https://checkout.stripe.invalid",
            id: `cs_${sessions.length}`,
          };
          sessions.unshift(next);
          return next;
        },
        expire: async (id: string) => {
          sessions.find((s) => s.id === id).status = "expired";
        },
      },
    },
    subscriptionSchedules: {
      list: async () => ({ data: schedules }),
      create: async (params: any, opts: any) => {
        assert.deepEqual(params, { from_subscription: "sub" });
        assert.ok(opts.idempotencyKey);
        assert.equal(sub.schedule, null);
        sub.schedule = {
          id: "sched_" + schedules.length,
          subscription: "sub",
          customer: "cus",
          status: "active",
          end_behavior: "release",
          current_phase: { start_date: item.current_period_start, end_date: end },
          phases: [
            {
              start_date: item.current_period_start,
              end_date: end,
              items: [{ price: prices.monthly, quantity: 1 }],
            },
          ],
        };
        schedules.unshift(sub.schedule);
        return structuredClone(sub.schedule);
      },
      retrieve: async () => sub.schedule,
      update: async (id: string, params: any, opts: any) => {
        assert.ok(opts.idempotencyKey);
        assert.equal(id, sub.schedule.id);
        assert.equal(params.proration_behavior, "none");
        assert.equal(params.phases[0].start_date, item.current_period_start);
        assert.equal(params.phases[0].end_date, end);
        for (const phase of params.phases) assert.equal(phase.proration_behavior, "none");
        assert.equal(params.phases[1].start_date, end);
        assert.equal(params.phases[1].billing_cycle_anchor, "phase_start");
        Object.assign(sub.schedule, params);
        return sub.schedule;
      },
      release: async (id: string, params: any) => {
        assert.equal(id, sub.schedule.id);
        assert.equal(params.preserve_cancel_date, true);
        sub.schedule = null;
        return { released_subscription: "sub", status: "released" };
      },
    },
  };
  function advance(t: number) {
    const next = sub.schedule?.phases[1];
    if (next && t >= next.start_date && item.current_period_end === next.start_date) {
      assert.equal(next.items[0].price, prices.annual);
      assert.equal(next.iterations, 1);
      item.price = price(true);
      item.current_period_start = t;
      item.current_period_end = t + 365 * 86400;
      sub.schedule.current_phase = { start_date: t, end_date: item.current_period_end };
      charges.push(item.price.unit_amount);
    }
  }
  const checkout = (term: "monthly" | "annual") =>
    startCheckout(
      stripe,
      side,
      term,
      async () => {},
      async () => {},
    );
  const change = (action: "schedule" | "undo", revision = describe(user, sub, customer).revision!) =>
    changeInterval(stripe, user, action, revision);
  return { stripe, sub, customer, sessions, schedules, charges, advance, checkout, change };
}

test("strict interval allowlist, web only, no arbitrary fields or price ids", () => {
  for (const bad of [
    { interval: "year" },
    { interval: "annual", userId: 2 },
    { interval: "annual", price: prices.monthly },
    { amount: 1 },
    { interval: null },
    [],
    null,
  ])
    assert.throws(() => checkoutChoice(bad, "web"));
  for (const platform of ["ios", "android", undefined])
    assert.throws(() => checkoutChoice({ interval: "annual" }, platform));
  assert.equal(checkoutChoice({ interval: "annual" }, "web"), "annual");
  assert.equal(checkoutChoice({}, undefined), "monthly");
});
test("checkout resumes duplicate requests, expires replaced link, monthly promos only", async () => {
  const f = fixture();
  await f.checkout("monthly");
  await f.checkout("monthly");
  assert.equal(f.sessions.length, 1);
  assert.equal(f.sessions[0].line_items[0].price, prices.monthly);
  assert.equal(f.sessions[0].allow_promotion_codes, true);
  await f.checkout("annual");
  await f.checkout("annual");
  assert.equal(f.sessions.length, 2);
  assert.equal(f.sessions[1].status, "expired");
  const s = f.sessions[0];
  assert.equal(s.customer, "cus");
  assert.equal(s.line_items[0].price, prices.annual);
  assert.equal(s.allow_promotion_codes, false);
  assert.equal(s.subscription_data.metadata.userId, "42");
  assert.match(s.cancel_url, /subscription-cancelled$/);
  assert.match(s.success_url, /session_id=\{CHECKOUT_SESSION_ID\}/);
});
test("misconfigured prices never fall back; discounts and duplicate coverage block annual checkout", async () => {
  for (const patch of [
    { id: "other" },
    { active: false },
    { currency: "cad" },
    { unit_amount: 500 },
    { product: { id: "wrong", active: true } },
    { recurring: { interval: "month" } },
  ]) {
    const f = fixture();
    f.stripe.prices.retrieve = async () => ({ ...price(true), ...patch });
    await assert.rejects(f.checkout("annual"));
    assert.equal(f.sessions.length, 0);
  }
  const f = fixture();
  f.customer.discount = { coupon: "XMAS2026" };
  await assert.rejects(f.checkout("annual"));
  assert.equal(f.sessions.length, 0);
  f.stripe.subscriptions.list = async () => ({ data: [f.sub] });
  assert.ok("alreadySubscribed" in (await f.checkout("monthly")));
  assert.equal(f.sessions.length, 0);
  f.sub.metadata.userId = "5";
  await assert.rejects(f.checkout("annual"));
});
test("free accounts with active status can buy; existing premium, Apple, unknown verification and comp do not pay twice", () => {
  canBuy(side);
  assert.throws(() => canBuy(user));
  assert.throws(() => canBuy({ ...side, complimentaryAccessGrantedAt: new Date() }));
  assert.throws(() => assertNoApple({ ok: true, entitlement: {}, lifecycle: null }));
  assert.throws(() => assertNoApple({ ok: false, entitlement: null, lifecycle: null }));
  assertNoApple({ ok: true, entitlement: null, lifecycle: null });
});
test("simulated renewal charges only at boundary on existing subscription, no repeated schedule or entitlement change", async () => {
  const f = fixture();
  const before = describe(user, f.sub, f.customer);
  assert.equal(before.renewal, end);
  assert.equal((await f.change("schedule")).pending, end);
  await f.change("schedule", before.revision!);
  assert.equal(f.schedules.length, 1);
  f.advance(end - 1);
  assert.equal(f.charges.length, 0);
  assert.equal(describe(user, f.sub, f.customer).interval, "monthly");
  f.advance(end);
  f.advance(end);
  assert.deepEqual(f.charges, [5000]);
  assert.equal(f.sub.id, user.stripeSubscriptionId);
  const annual = describe(user, f.sub, f.customer, end);
  assert.equal(annual.interval, "annual");
  assert.equal(annual.pending, undefined);
  assert.ok(!annual.switchAllowed);
  assert.ok(ownSchedule(f.sub, user.id));
  assert.equal(toAuthUser(user).plan, "SUPER_HERO");
  await assert.rejects(f.change("schedule"));
  f.sub.cancel_at_period_end = true;
  assert.equal(describe(user, f.sub, f.customer, end).cancellation, end + 365 * 86400);
});
test("undo detaches only our own switch, keeps monthly subscription and permits reselection", async () => {
  const f = fixture();
  const b = await f.change("schedule");
  await f.change("undo");
  await f.change("undo", b.revision!);
  assert.equal(f.sub.schedule, null);
  assert.equal(f.sub.status, "active");
  await f.change("schedule");
  await assert.rejects(f.change("undo", b.revision!));
  f.sub.schedule.metadata.mcvAnnual = "999";
  await assert.rejects(f.change("undo"));
  assert.ok(f.sub.schedule);
});
test("discounts, paid promotional invoice, unrelated schedules, cancellation, past due and provider mismatch fail closed", async () => {
  for (const patch of [
    { discounts: ["d"] },
    { schedule: "foreign" },
    { pending_update: {} },
    { cancel_at_period_end: true },
    { status: "past_due" },
    { status: "canceled" },
    { customer: "other" },
    { metadata: { userId: "93" } },
    { latest_invoice: { status: "paid", amount_paid: 0 } },
    { latest_invoice: { status: "paid", amount_paid: 400, total_discount_amounts: [{}] } },
  ]) {
    const f = fixture();
    Object.assign(f.sub, patch);
    await assert.rejects(async () => f.change("schedule"));
    assert.equal(f.schedules.length, 0);
  }
  const f = fixture();
  await assert.rejects(f.change("schedule", "stale"));
  assert.equal(f.schedules.length, 0);
});
test("update rejection leaves monthly active and releases only unmodified new shell", async () => {
  const f = fixture();
  f.stripe.subscriptionSchedules.update = async () => {
    throw Error("unavailable");
  };
  await assert.rejects(f.change("schedule"));
  assert.equal(f.sub.schedule, null);
  assert.equal(f.sub.status, "active");
});
test("pending switches stay monthly, unverified and complimentary prices excluded", () => {
  const stripe = { provider: "stripe", status: "paying" };
  assert.deepEqual(
    stripeMix([
      { ...stripe, interval: "monthly", pendingAnnual: end },
      { ...stripe, interval: "annual", status: "cancellation_scheduled" },
      stripe,
      { provider: "apple", status: "paying" },
      { provider: "complimentary", status: "complimentary" },
    ]),
    { monthly: 1, annual: 1, unverified: 1, pending: 1, normalizedMonthly: 9.17 },
  );
});
test("annual off preserves monthly, existing annual status and pending undo", async () => {
  const f = fixture();
  await f.change("schedule");
  const old = process.env.MCV_ANNUAL_ENABLED;
  try {
    process.env.MCV_ANNUAL_ENABLED = "false";
    assert.throws(() => checkoutChoice({ interval: "annual" }, "web"));
    assert.equal(checkoutChoice({ interval: "monthly" }, "web"), "monthly");
    await f.change("undo");
    await assert.rejects(f.change("schedule"));
    f.sub.items.data[0].price = price(true);
    assert.equal((await readStripe(f.stripe, user)).info.interval, "annual");
  } finally {
    if (old === undefined) delete process.env.MCV_ANNUAL_ENABLED;
    else process.env.MCV_ANNUAL_ENABLED = old;
  }
});
test("authenticated routes reject unauthenticated requests; no checkout or schedule can reach live Stripe from dev", async () => {
  const app = express();
  app.use(express.json());
  let hits = 0;
  registerHeroBilling(
    app,
    (req: any, res, next) => {
      if (!req.headers["x-fixture"]) return void res.sendStatus(401);
      req.user = user;
      next();
    },
    new Proxy({} as any, {
      get() {
        hits++;
        throw Error();
      },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    for (const [url, body] of [
      ["/api/create-checkout-session", { interval: "annual" }],
      ["/api/hero-billing/change", { action: "schedule", revision: "a".repeat(64) }],
    ] as const) {
      for (const auth of [false, true]) {
        const res = await fetch(`http://127.0.0.1:${(server.address() as any).port}${url}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-app-platform": "web", "x-fixture": auth ? "yes" : "" },
          body: JSON.stringify(body),
        });
        assert.equal(res.status, auth ? 409 : 401);
      }
    }
    assert.equal(hits, 0);
  } finally {
    server.close();
  }
});
test("concurrent schedule and checkout requests are serialized by an account lock", async () => {
  assert.equal(new URL(pool.options.connectionString!).hostname, "127.0.0.1");
  const f = fixture();
  await withBillingLock(42, async () => {
    await assert.rejects(
      withBillingLock(42, () => f.checkout("annual")),
      /in progress/,
    );
    await assert.rejects(
      withBillingLock(42, () => f.change("schedule")),
      /in progress/,
    );
    await f.change("schedule");
  });
  assert.equal(f.schedules.length, 1);
  assert.equal(f.sessions.length, 0);
});

test("real webhook handler with simulated Stripe and isolated truth ledger: duplicate activation, renewal, schedule, late events, expiry", async () => {
  assert.equal(new URL(pool.options.connectionString!).hostname, "127.0.0.1");
  const {
    rows: [{ id }],
  } = await pool.query(
    `insert into users(firebase_uid,username,email) values ('annual-test','annual-test','annual@invalid.test') returning id`,
  );
  const account = { ...side, id };
  const f = fixture();
  f.sub.metadata.userId = String(id);
  f.sub.items.data[0].price = price(true);
  let grants = 0,
    notices = 0;
  const snapshot = async () =>
    (await pool.query(`select status from subscription_truth_snapshots where user_id=$1`, [id])).rows[0].status;
  let handler: any;
  const context = {
    app: {
      post: (_: unknown, fn: unknown) => {
        handler = fn;
      },
    },
    process: { env: { STRIPE_WEBHOOK_SECRET: "fixture-only" } },
    stripe: { ...f.stripe, webhooks: { constructEvent: (value: unknown) => value } },
    storage: {
      getUser: async () => account,
      getAllUsers: async () => [account],
      updateUser: async (_: number, patch: any) => {
        Object.assign(account, patch);
        if (patch.plan === "SUPER_HERO") grants++;
      },
    },
    sendEmail: async () => {
      notices++;
    },
    recordSubscriptionTransition,
    verifyRcEntitlement: async () => ({ ok: true, entitlement: null }),
    stopStripeRecovery: async () => {},
    stripeRecoveryEndedByDecline: async () => false,
    hasComplimentaryAccess: () => false,
    hasActiveStripeRecovery: async () => false,
    finalizePaidStripeRecovery: async () => {},
    deployedBilling: () => false,
    ownSchedule,
    subscriptionInterval,
    console: {
      log() {},
      error(...args: unknown[]) {
        throw Error(String(args));
      },
    },
  };
  const source = readFileSync("server/routes.ts", "utf8");
  const route = source.slice(
    source.indexOf("  app.post(['/api/stripe-webhook'"),
    source.indexOf("  // Get current subscription status"),
  );
  // Replace only the external lifecycle mail dependency. No delivery or Stripe credentials.
  const isolated = route.replaceAll(
    "import('./jobs/lifecycleEmails')",
    "Promise.resolve({sendSubscriptionCancelledEmail:async()=>{}})",
  );
  new Function(
    ...Object.keys(context),
    ts.transpile(isolated, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }),
  )(...Object.values(context));
  const send = async (type: string, offset: number, object: any) => {
    const body = { type, id: `annual-${id}-${offset}`, created: now + offset, data: { object } };
    let received = false;
    await handler(
      { body, headers: { "stripe-signature": "fixture" } },
      {
        json: (data: any) => {
          received = data.received;
        },
      },
    );
    assert.ok(received);
  };
  const session = {
    id: "cs",
    metadata: { userId: String(id) },
    subscription: "sub",
    customer: "cus",
    mode: "subscription",
    payment_status: "paid",
  };
  try {
    await send("customer.subscription.created", 0, f.sub);
    assert.equal(grants, 0);
    await send("checkout.session.completed", 1, session);
    await send("checkout.session.completed", 1, session);
    assert.equal(grants, 1);
    assert.equal(notices, 1);
    assert.equal(toAuthUser(account).plan, "SUPER_HERO");
    await send("invoice.paid", 3, { parent: { subscription_details: { subscription: "sub" } }, id: "inv" });
    assert.equal(await snapshot(), "paying");
    f.sub.cancel_at_period_end = true;
    await send("customer.subscription.updated", 5, f.sub);
    await send("invoice.payment_succeeded", 4, { subscription: "sub", id: "inv" });
    assert.equal(await snapshot(), "cancellation_scheduled");
    assert.equal(account.plan, "SUPER_HERO");
    f.sub.status = "canceled";
    await send("customer.subscription.deleted", 6, f.sub);
    await send("checkout.session.completed", 1, session);
    assert.equal(account.plan, "SIDE_KICK");
    assert.equal(await snapshot(), "churned_canceled");
    assert.equal(grants, 1);
  } finally {
    await pool.query("delete from users where id=$1", [id]);
  }
});
