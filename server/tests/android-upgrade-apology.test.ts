import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../db";
import {
  apologyJob,
  runApologyBatch,
  checkApologyDelivery,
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
    restrictions: {first_time_transaction:true},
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
test("isolated incident: four eligible, no expansion, no repeat on overlap or restart", async () => {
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
  const stripe:any = {customers:{list:async()=>({data:[],has_more:false})}};
  const attempt = (id:number) => sendApology({id,email:`${id}@example.invalid`},stripe,send);
  const inbox: any[] = [];
  const send = async (msg: any) => {
    inbox.push(msg);
    return "fake-" + inbox.length;
  };
  await q(
    "insert into email_events(provider_message_id,event_type,email) values('fake','bounced','3249@example.invalid')",
  );
  assert.equal(await attempt(3249), "skipped");
  await q("delete from email_events where provider_message_id='fake'");
  await q("update users set plan='SUPER_HERO' where id=3249");
  assert.equal(await attempt(3249), "skipped");
  await q("update users set plan='SIDE_KICK' where id=3249");
  await q("update users set stripe_customer_id='linked' where id=3249");
  assert.equal(await attempt(3249), "skipped");
  await q("update users set stripe_customer_id=null where id=3249");
  stripe.customers.list=async()=>({data:[{}],has_more:false});
  assert.equal(await attempt(3249), "history-review");
  stripe.customers.list=async()=>{throw Error("timeout")};
  await assert.rejects(attempt(3249));
  stripe.customers.list=async()=>({data:[],has_more:false});
  assert.equal(await sendApology({id:3249,email:"changed@example.invalid"},stripe,send),"skipped");
  await Promise.all([...ids, ...ids].map(attempt));
  assert.equal(inbox.length, 4);
  assert.equal(new Set(inbox.map((m) => m.to)).size, 4);
  assert.ok(!inbox.some((m) => /^(9999|1972)@/.test(m.to)));
  const noWait = async()=>{};
  assert.equal(await runApologyBatch(stripe,send,noWait),false);
  assert.equal((await q("select * from startup_migrations")).rowCount,0);
  await q("insert into email_events(provider_message_id,event_type,email) select provider_message_id,'delivered',email from email_logs where status='sent'");
  assert.equal(await runApologyBatch(stripe,send,noWait),true);
  assert.equal((await q("select * from startup_migrations")).rowCount,1);
  await q("insert into email_events(provider_message_id,event_type) values('fake-1','bounced')");
  assert.equal((await checkApologyDelivery()).confirmed,false);
  assert.equal(inbox.length,4);
  assert.equal(await attempt(3249), "skipped");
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
    4,
  );
  assert.equal(
    (await q("select marketing_opt_in from users where id=3249")).rows[0]
      .marketing_opt_in,
    false,
  );
});

test("ambiguous provider error keeps the claim and cannot send twice",async()=>{
  const url=new URL(pool.options.connectionString!);
  assert.equal(url.hostname,"127.0.0.1");assert.equal(url.port,"54926");
  await pool.query("delete from email_events;delete from email_logs where user_id=3249");
  let calls=0;
  const attempt=()=>sendApology({id:3249,email:"3249@example.invalid"},{customers:{list:async()=>({data:[],has_more:false})}} as any,async()=>{calls++;throw Error("timeout")});
  assert.equal(await attempt(),"failed");assert.equal(await attempt(),"skipped");assert.equal(calls,1);
  await pool.end();
});
