import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import {
  apologyJob,
  sendApology,
  verifyApologyOffer,
  onAndroidFixPublished,
} from "../jobs/androidUpgradeApology";
import { prices, product } from "../services/heroBilling";

test("no job in development, no provider calls", async () => {
  assert.notEqual(process.env.REPLIT_DEPLOYMENT, "1");
  await onAndroidFixPublished({} as any);
});
test("verify active full three-month offer, product and sufficient remaining redemptions", async () => {
  const p = {
    livemode: true,
    active: true,
    code: "WNFREE3",
    restrictions: {},
    coupon: { id: "test" },
    max_redemptions: 6,
    times_redeemed: 1,
  };
  const c = {
    valid: true,
    duration: "repeating",
    duration_in_months: 3,
    percent_off: 100,
    applies_to: { products: [product] },
  };
  const stripe: any = {
    prices: {
      retrieve: async () => ({
        id: prices.monthly,
        active: true,
        product: { id: product, active: true },
        unit_amount: 500,
        currency: "usd",
        recurring: {
          usage_type: "licensed",
          interval: "month",
          interval_count: 1,
        },
        billing_scheme: "per_unit",
      }),
    },
    promotionCodes: { list: async () => ({ data: [p] }) },
    coupons: { retrieve: async () => c },
  };
  assert.equal(await verifyApologyOffer(stripe, 5), true);
  assert.equal(await verifyApologyOffer(stripe, 6), false);
  c.duration_in_months = 2;
  assert.equal(await verifyApologyOffer(stripe, 5), false);
  c.duration_in_months = 3;
  c.applies_to.products = ["another"];
  assert.equal(await verifyApologyOffer(stripe, 5), false);
  c.applies_to.products = [product];
  c.percent_off = 50;
  assert.equal(await verifyApologyOffer(stripe, 5), false);
  p.active = false;
  c.percent_off = 100;
  assert.equal(await verifyApologyOffer(stripe, 5), false);
});
test("isolated incident: five eligible, no expansion, no repeat on overlap or restart", async () => {
  const dbUrl = new URL(pool.options.connectionString!);
  assert.equal(dbUrl.hostname, "127.0.0.1");
  assert.equal(dbUrl.port, "54926");
  const ids = [1972, 3249, 3641, 4323, 4388, 9999];
  const q = (s: string) => pool.query(s);
  for (const id of ids) {
    await q(`insert into users(id,username,email,firebase_uid,marketing_opt_in) values(${id},'test${id}','${id}@example.invalid','fake${id}',${id !== 3249});
      insert into analytics_events(user_id,event_type,platform,created_at) values(${id},'upgrade_clicked','android','2026-12-30');
      insert into email_logs(user_id,email,template,subject,job_name) values(${id},'${id}@example.invalid','test','test','campaign-christmas-2026')`);
  }
  const inbox: any[] = [];
  const send = async (msg: any) => {
    inbox.push(msg);
    return "fake-" + inbox.length;
  };
  await q(
    "insert into email_events(provider_message_id,event_type,email) values('fake','bounced','1972@example.invalid')",
  );
  assert.equal(await sendApology(1972, send), "skipped");
  await q("delete from email_events where provider_message_id='fake'");
  await q("update users set plan='SUPER_HERO' where id=1972");
  assert.equal(await sendApology(1972, send), "skipped");
  await q("update users set plan='SIDE_KICK' where id=1972");
  await Promise.all([...ids, ...ids].map((id) => sendApology(id, send)));
  assert.equal(inbox.length, 5);
  assert.equal(new Set(inbox.map((m) => m.to)).size, 5);
  assert.ok(!inbox.some((m) => m.to.startsWith("9999")));
  assert.equal(await sendApology(1972, send), "skipped");
  for (const msg of inbox) {
    assert.match(msg.html, /email-hero-upgrade.jpg/);
    assert.match(msg.html, /WNFREE3/);
    assert.match(msg.text, /WNFREE3/);
    assert.match(msg.text, /subscribe\?interval=monthly/);
    assert.match(msg.text, /\$5\/month/);
    assert.match(msg.html, /UNSUBSCRIBE_URL/);
    assert.equal(msg.replyTo, "josh@marvelcardvault.com");
  }
  assert.equal(
    (
      await pool.query(
        "select id from email_logs where job_name=$1 and status='sent'",
        [apologyJob],
      )
    ).rowCount,
    5,
  );
  assert.equal(
    (await q("select marketing_opt_in from users where id=3249")).rows[0]
      .marketing_opt_in,
    false,
  );
});
