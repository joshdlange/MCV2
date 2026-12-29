import { useState } from "react";
import { HeroMembership, HeroPlans } from "@/components/subscription/HeroPlans";
import { BillingFrame } from "@/components/subscription/BillingFrame";
import type { HeroBilling } from "@shared/heroBilling";

// Local state only. No API, identity switch, checkout URL, or payment SDK.
export function BillingPreview() {
  const [mode, set] = useState(new URLSearchParams(location.search).get("state") || "new");
  const [receipt, show] = useState("");
  const year = mode === "annual";
  const renewal = Date.UTC(year ? 2028 : 2027, 0, 24, 16) / 1000;
  const billing: HeroBilling = {
    provider: "stripe",
    status: "active",
    interval: year ? "annual" : "monthly",
    renewal,
    revision: mode,
    pending: mode === "pending" ? renewal : undefined,
    undoAllowed: mode === "pending",
    switchAllowed: mode === "monthly",
  };
  return (
    <>
      <nav className="bg-slate-900 text-white text-xs text-center p-3">
        Simulation only · No payment or account changes
        <div className="mt-2 flex justify-center flex-wrap gap-2">
          {["new", "monthly", "pending", "annual"].map((s) => (
            <button
              key={s}
              className="capitalize border rounded px-2 py-1"
              onClick={() => {
                set(s);
                show("");
              }}
            >
              {s}
            </button>
          ))}
        </div>
      </nav>
      <BillingFrame premium={mode !== "new"}>
        {mode === "new" ? (
          <HeroPlans
            initial={new URLSearchParams(location.search).get("interval") === "annual" ? "annual" : undefined}
            available
            busy={false}
            onCheckout={(term) =>
              show(
                `Simulated Stripe Checkout · ${term === "annual" ? "$50 USD/year" : "$5 USD/month"} · No session created.`,
              )
            }
          />
        ) : (
          <HeroMembership
            key={mode}
            billing={billing}
            web
            busy={false}
            onAction={(a) => {
              show("");
              set(a === "schedule" ? "pending" : "monthly");
            }}
            portal={() => show("Simulated Stripe customer portal · No changes made.")}
          />
        )}
        {receipt && (
          <p role="status" className="text-amber-300">
            {receipt}
          </p>
        )}
      </BillingFrame>
    </>
  );
}
