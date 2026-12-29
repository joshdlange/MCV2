import type { Express, RequestHandler } from "express";
import type Stripe from "stripe";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { bypassEnabled, photoState, requireReviewer } from "./services/picturePerfect";

// Never load provider records for the directory. Only the selected account, on request.
export function registerUserDetails(app: Express, auth: RequestHandler, stripe: Stripe, live: () => boolean) {
  const adminRead =
    (load: (id: number) => Promise<unknown>): RequestHandler =>
    async (req: any, res) => {
      res.set("Cache-Control", "private, no-store");
      try {
        await requireReviewer(db, req.user.id);
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647)
          return res.status(400).json({ message: "Invalid user" });
        const result = await load(id);
        if (!result) return res.status(404).json({ message: "Account unavailable" });
        res.json(result);
      } catch (e: any) {
        const code = [403, 404].includes(e.statusCode) && !e.type ? e.statusCode : 503;
        res
          .status(code)
          .json({ message: code === 403 ? "Admin access required" : "Could not load account records." });
      }
    };
  app.get(
    "/api/admin/users/:id/details",
    auth,
    adminRead(async (id) => {
      const [photo, stats, events, binders, platforms, mail] = await Promise.all([
        photoState(db, id),
        db.execute(sql`select
        (select coalesce(sum(quantity),0)::int from user_collections where user_id=${id}) copies,
        (select count(*)::int from user_collections where user_id=${id} and is_favorite) favorites,
        (select count(*)::int from user_badges where user_id=${id}) badges,
        (select count(*)::int from follows where following_user_id=${id}) followers,
        (select count(*)::int from follows where follower_user_id=${id}) following,
        count(*) filter(where status='approved')::int approved,
        count(*) filter(where status='rejected')::int rejected,
        count(*) filter(where status='pending')::int pending
        from pending_card_images where user_id=${id} and not starts_with(source,'wrong_image:')`),
        db.execute(sql`select provider,type,reason,occurred_at from subscription_truth_events
        where user_id=${id} and applied order by occurred_at desc,id desc limit 20`),
        db.execute(sql`select b.id,b.name,count(c.id)::int cards from pc_binders b
        left join pc_binder_cards c on c.binder_id=b.id where b.user_id=${id}
        group by b.id order by b.created_at desc,b.id desc`),
        db.execute(
          sql`select platform,first_seen_at,last_seen_at from user_platforms where user_id=${id} order by last_seen_at desc`,
        ),
        db.execute(sql`select count(*) filter(where status='sent')::int sent,
        max(sent_at) filter(where status='sent') latest from email_logs where user_id=${id}`),
      ]);
      const {
        trusted,
        restricted,
        uncertain,
        review,
        grant_source,
        granted_at,
        revoked_at,
        earned_at,
        pledge,
        pledge_at,
        n,
        ambiguous,
      } = photo;
      return {
        stats: stats.rows[0],
        events: events.rows,
        binders: binders.rows,
        platforms: platforms.rows,
        mail: mail.rows[0],
        photo: {
          trusted,
          restricted,
          uncertain,
          review,
          grant_source,
          granted_at,
          revoked_at,
          earned_at,
          pledge,
          pledge_at,
          n,
          ambiguous,
          bypass: bypassEnabled(),
        },
      };
    }),
  );
  app.get(
    "/api/admin/users/:id/invoices",
    auth,
    adminRead(async (id) => {
      if (!live()) return { preview: true };
      const {
        rows: [user],
      } = await db.execute(sql`select stripe_customer_id customer from users u where id=${id}
      and stripe_customer_id is not null and not exists(select 1 from users other
        where other.id<>u.id and other.stripe_customer_id=u.stripe_customer_id)`);
      if (!user?.customer) return null;
      const result = await stripe.invoices.list({ customer: String(user.customer), limit: 12 });
      return {
        invoices: result.data.map((i) => ({
          created: i.created,
          paidAt: i.status_transitions?.paid_at,
          status: i.status,
          amountPaid: i.amount_paid,
          due: i.amount_due,
          currency: i.currency,
        })),
      };
    }),
  );
}
