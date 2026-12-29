import type { Express, RequestHandler, Response } from "express";
import type Stripe from "stripe";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { verifyRcEntitlement } from "./services/revenueCatSync";
import { hasActiveStripeRecovery, invalidateSubscriptionTruthOverview } from "./services/subscriptionTruth";
import {
  annualEnabled,
  BillingConflict,
  changeInterval,
  check,
  checkoutChoice,
  readStripe,
} from "./services/heroBilling";
import { customersFor, openSubscriptions, startCheckout } from "./services/heroCheckout";
import type { User } from "../shared/schema";
import type { HeroBilling } from "../shared/heroBilling";

declare const __MCV_RELEASE__: boolean;
export function deployedBilling() {
  return (
    typeof __MCV_RELEASE__ !== "undefined" &&
    __MCV_RELEASE__ &&
    process.env.NODE_ENV === "production" &&
    process.env.REPLIT_DEPLOYMENT === "1"
  );
}
function failure(res: Response, error: unknown) {
  if (error instanceof BillingConflict) return res.status(409).json({ message: error.message });
  console.error("[Hero billing]", (error as Stripe.errors.StripeError)?.type ?? "provider unavailable");
  return res
    .status(503)
    .json({ message: "Could not confirm billing with the provider. Refresh Billing before trying again." });
}
async function exclusive<T>(userId: number, operation: (user: User) => Promise<T>) {
  check(deployedBilling(), "Live billing is disabled in development. Use the isolated billing preview.");
  return withBillingLock(userId, async () => {
    const user = await storage.getUser(userId);
    check(user, "Account unavailable.");
    return operation(user);
  });
}
export async function withBillingLock<T>(userId: number, operation: () => Promise<T>) {
  return db.transaction(async (tx) => {
    const lock = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(48432,${userId}::int) AS ok`);
    check(lock.rows[0]?.ok, "Another billing request is in progress. Refresh Billing shortly.");
    return operation();
  });
}
async function verifyNoApple(user: User) {
  check(user.firebaseUid, "Sign in again to verify existing subscriptions.");
  const rc = await verifyRcEntitlement(user.firebaseUid);
  assertNoApple(rc);
}
export function assertNoApple(rc: Awaited<ReturnType<typeof verifyRcEntitlement>>) {
  check(rc.ok, "Could not verify existing Apple coverage. Please try again later.");
  check(
    !rc.entitlement &&
      !(rc.lifecycle?.billing_issues_detected_at && !rc.lifecycle.unsubscribe_detected_at) &&
      !(rc.lifecycle?.expires_date && Date.parse(rc.lifecycle.expires_date) > Date.now()),
    "An Apple subscription or payment issue is already on file. Manage it in Apple Subscriptions first.",
  );
}
async function assertUnique(user: User, customer: string) {
  const other = await db.execute(
    sql`SELECT 1 FROM users WHERE id<>${user.id} AND (stripe_customer_id=${customer} OR lower(email)=lower(${user.email})) LIMIT 1`,
  );
  check(!other.rows.length, "Billing identity needs review. Contact support.");
}
export function registerHeroBilling(app: Express, auth: RequestHandler, stripe: Stripe) {
  app.get("/api/hero-billing", auth, async (req: any, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const user = await storage.getUser(req.user.id);
      check(user, "Account unavailable.");
      let billing: HeroBilling | undefined;
      if (user.stripeSubscriptionId && deployedBilling()) {
        billing = (await readStripe(stripe, user)).info;
        if (await hasActiveStripeRecovery(user.stripeSubscriptionId)) {
          billing.status = "Payment recovery";
          billing.cancellation = undefined;
          billing.renewal = undefined;
          billing.switchAllowed = false;
          billing.undoAllowed = false;
          billing.notice = "Resolve your outstanding payment before switching.";
        }
        if (billing.switchAllowed) {
          try {
            await verifyNoApple(user);
          } catch {
            billing.switchAllowed = false;
            billing.notice = "Check Apple subscription status before switching.";
          }
        }
      } else if (user.complimentaryAccessGrantedAt)
        billing = { provider: "complimentary", status: "Complimentary access" };
      else if (user.plan === "SUPER_HERO") {
        const rc =
          deployedBilling() && !user.stripeSubscriptionId ? await verifyRcEntitlement(user.firebaseUid) : null;
        billing = rc?.entitlement
          ? {
              provider: "apple",
              status: "Apple subscription",
              notice: "Manage in Settings → your name → Subscriptions on your Apple device.",
            }
          : {
              provider: "unknown",
              status: "Access enabled",
              notice: "No verified billing interval. Manage with your original provider or contact support.",
            };
      }
      res.json({ annual: annualEnabled(), billing, live: deployedBilling() });
    } catch (error) {
      failure(res, error);
    }
  });
  app.post("/api/create-checkout-session", auth, async (req: any, res) => {
    try {
      const interval = checkoutChoice(req.body, req.headers["x-app-platform"]);
      const result = await exclusive(req.user.id, async (user) => {
        await verifyNoApple(user);
        return startCheckout(
          stripe,
          user,
          interval,
          async (customer, subscription) => {
            await storage.updateUser(user.id, {
              plan: "SUPER_HERO",
              subscriptionStatus: "active",
              stripeCustomerId: customer,
              stripeSubscriptionId: subscription,
            });
          },
          (customer) => assertUnique(user, customer),
        );
      });
      res.status("alreadySubscribed" in result ? 409 : 200).json(result);
    } catch (error) {
      failure(res, error);
    }
  });
  app.post("/api/hero-billing/change", auth, async (req: any, res) => {
    try {
      const { action, revision } = req.body ?? {};
      check(
        req.headers["x-app-platform"] === "web" &&
          (action === "schedule" || action === "undo") &&
          typeof revision === "string" &&
          /^[a-f0-9]{64}$/.test(revision) &&
          Object.keys(req.body).length === 2,
        "Review the current terms before confirming.",
      );
      const billing = await exclusive(req.user.id, async (user) => {
        check(user.stripeSubscriptionId && user.stripeCustomerId, "No linked subscription.");
        await assertUnique(user, user.stripeCustomerId);
        if (action === "schedule") {
          check(
            user.plan === "SUPER_HERO" &&
              !user.complimentaryAccessGrantedAt &&
              annualEnabled() &&
              !(await hasActiveStripeRecovery(user.stripeSubscriptionId)),
            "A billing issue or another entitlement prevents this switch.",
          );
          await verifyNoApple(user);
          const open = await openSubscriptions(stripe, await customersFor(stripe, user));
          check(
            open.length === 1 && open[0].id === user.stripeSubscriptionId,
            "Please resolve other billing activity before switching.",
          );
        }
        return changeInterval(stripe, user, action, revision);
      });
      invalidateSubscriptionTruthOverview();
      res.json({ billing });
    } catch (error) {
      failure(res, error);
    }
  });
}
