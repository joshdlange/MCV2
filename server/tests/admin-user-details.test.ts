import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { pool } from "../db";
import { registerUserDetails } from "../adminUserDetails";

// Isolated database only, with the shared schema applied.
test(
  "Admin user details and read-only invoice isolation",
  { skip: process.env.ADMIN_USER_FIXTURE !== "yes" },
  async (t) => {
    const url = new URL(pool.options.connectionString!);
    assert.equal(url.hostname, "127.0.0.1");
    assert.equal(url.pathname, "/admin_user_fixture");
    await pool.query(`insert into users(id,username,email,firebase_uid,is_admin,image_admin,stripe_customer_id) values
    (1,'owner','owner@invalid.test','a',true,false,null),(2,'editor','editor@invalid.test','b',false,true,'fixture'),(3,'other','other@invalid.test','c',false,false,null);
    insert into pc_binders(user_id,name) values (2,'Mine'),(3,'Other');
    insert into follows(follower_user_id,following_user_id) values(3,2);
    insert into email_logs(user_id,email,template,subject) values(2,'editor@invalid.test','example','Example');
    insert into subscription_truth_events(provider,provider_event_id,user_id,type,reason,occurred_at,applied) values('stripe','one',2,'paid','test',now(),true),('stripe','two',3,'ended','test',now(),true)`);
    let calls = 0,
      live = false;
    const app = express();
    registerUserDetails(
      app,
      (req: any, res, next) => {
        if (!req.headers.actor) return res.sendStatus(401);
        req.user = { id: Number(req.headers.actor) };
        next();
      },
      {
        invoices: {
          list: async ({ customer }: any) => {
            calls++;
            assert.equal(customer, "fixture");
            return {
              data: [
                {
                  amount_paid: 0,
                  amount_due: 0,
                  status: "paid",
                  currency: "usd",
                  created: 100,
                  hosted_invoice_url: "exclude",
                },
              ],
            };
          },
        },
      } as any,
      () => live,
    );
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const read = (path: string, actor = "1") =>
      fetch(`http://127.0.0.1:${(server.address() as any).port}/api/admin/users/${path}`, {
        headers: actor ? { actor } : {},
      });
    try {
      await t.test("anonymous, image admins and ordinary users cannot view either resource", async () => {
        for (const name of ["details", "invoices"])
          for (const actor of ["", "2", "3"])
            assert.equal((await read("2/" + name, actor)).status, actor ? 403 : 401);
      });
      await t.test("selected user only, no secret fields or provider calls", async () => {
        const response = await read("2/details");
        assert.equal(response.status, 200);
        assert.match(response.headers.get("cache-control")!, /no-store/);
        const data = await response.json();
        assert.deepEqual(
          data.binders.map((b: any) => b.name),
          ["Mine"],
        );
        assert.equal(data.stats.followers, 1);
        assert.equal(data.mail.sent, 1);
        assert.equal(data.photo.trusted, false);
        assert.equal(data.events.length, 1);
        assert.equal(data.events[0].type, "paid");
        assert.doesNotMatch(JSON.stringify(data), /firebase|email@|stripe_customer|provider_event_id/);
        assert.equal(calls, 0);
        assert.equal((await read("bad/details")).status, 400);
        assert.equal((await read("999/details")).status, 404);
      });
      await t.test(
        "preview never reads Stripe, simulated zero-dollar invoice retains zero and no private links",
        async () => {
          assert.deepEqual(await (await read("2/invoices")).json(), { preview: true });
          assert.equal(calls, 0);
          live = true;
          const data = await (await read("2/invoices")).json();
          assert.equal(data.invoices[0].amountPaid, 0);
          assert.equal(data.invoices[0].hosted_invoice_url, undefined);
          assert.equal(calls, 1);
        },
      );
      await t.test(
        "unlinked or duplicated customer mappings cannot load another account’s invoices",
        async () => {
          assert.equal((await read("3/invoices")).status, 404);
          await pool.query(`update users set stripe_customer_id='fixture' where id=3`);
          assert.equal((await read("2/invoices")).status, 404);
          assert.equal(calls, 1);
        },
      );
    } finally {
      server.close();
      await pool.end();
    }
  },
);
