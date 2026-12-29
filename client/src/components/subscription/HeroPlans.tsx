import React, { useState } from "react";
import { Check, ChevronRight, Crown } from "lucide-react";
import type { HeroBilling, HeroInterval } from "@shared/heroBilling";

const date = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
const primary =
  "flex justify-center items-center gap-1 w-full rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold px-3 py-3 text-sm disabled:opacity-60";
const secondary =
  "w-full text-sm text-center border border-slate-500 text-slate-100 hover:bg-white/10 font-semibold rounded-xl py-3 px-2 disabled:opacity-60";

export function HeroPlans({
  initial,
  available,
  onCheckout,
  busy,
  error,
}: {
  initial?: HeroInterval;
  available: boolean;
  onCheckout: (interval: HeroInterval) => void;
  busy: boolean;
  error?: string;
}) {
  const [choice, select] = useState(initial);
  return (
    <div className="space-y-3 text-left text-white">
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-sm font-semibold">Choose your billing interval</legend>
        {(["monthly", "annual"] as const).map((interval) => {
          const annual = interval === "annual";
          const selected = choice === interval;
          if (annual && !available) return null;
          return (
            <label
              key={interval}
              className={`block cursor-pointer rounded-xl border p-3 focus-within:ring-2 focus-within:ring-white ${selected ? "border-red-400 bg-red-950/50" : "border-slate-600 bg-slate-900 hover:border-slate-400"}`}
            >
              <div className="flex items-center gap-2">
                <input
                  type="radio"
                  name="hero-interval"
                  value={interval}
                  checked={selected}
                  onChange={() => select(interval)}
                  className="sr-only"
                />
                <span
                  className={`flex items-center justify-center w-5 h-5 rounded-full border shrink-0 ${selected ? "bg-red-600 border-red-500" : "border-slate-400"}`}
                >
                  {selected && <Check size={15} />}
                </span>
                <div className="flex flex-wrap items-center justify-between gap-x-3 flex-1">
                  <span className="text-sm font-bold">SUPER_HERO {annual ? "Annual" : "Monthly"}</span>
                  <strong className="text-lg">{annual ? "$50/year" : "$5/month"}</strong>
                </div>
              </div>
              <p className="mt-1 text-sm text-slate-200">
                {annual ? "Billed annually. Equivalent to $4.17/month." : "Billed monthly."}
              </p>
              {annual && (
                <p className="mt-2 text-sm text-amber-300 font-semibold">
                  Save $10 annually · Get two months free compared with monthly billing.
                </p>
              )}
            </label>
          );
        })}
      </fieldset>
      {!available && (
        <p className="text-sm text-amber-300">
          Annual checkout is unavailable. Select monthly to continue with monthly billing.
        </p>
      )}
      <p className="text-xs leading-relaxed text-slate-300">
        All SUPER_HERO benefits included. Prices in USD plus applicable taxes. Renews automatically at the selected
        price and interval until canceled.{" "}
        {choice === "monthly" && "Enter eligible promo codes in Stripe Checkout."}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      <button
        type="button"
        className={primary}
        disabled={busy || !choice || (choice === "annual" && !available)}
        onClick={() => choice && onCheckout(choice)}
      >
        {busy
          ? "Opening checkout…"
          : choice === "annual"
            ? "Continue · $50/year"
            : choice === "monthly"
              ? "Continue · $5/month"
              : "Select a plan to continue"}
        <ChevronRight size={17} />
      </button>
    </div>
  );
}

export function HeroMembership({
  billing: b,
  web,
  onAction,
  busy,
  error,
  portal,
}: {
  billing: HeroBilling;
  web: boolean;
  onAction: (action: "schedule" | "undo") => void;
  busy: boolean;
  error?: string;
  portal?: () => void;
}) {
  const [confirm, setConfirm] = useState<string>();
  const review = b.revision && b.revision === confirm;
  return (
    <section className="space-y-4 rounded-2xl bg-gray-950 border border-slate-700 p-4 text-white text-sm leading-relaxed">
      <header className="flex items-center gap-2 font-bold text-base">
        <Crown className="text-amber-300 shrink-0" size={20} />
        SUPER_HERO {b.interval === "annual" ? "Annual" : b.interval === "monthly" ? "Monthly" : ""}
      </header>
      <div className="space-y-1">
        <p className="capitalize text-slate-300">
          {b.provider === "stripe" ? "Stripe · " : ""}
          {b.status.replaceAll("_", " ")}
        </p>
        {b.interval && (
          <p className="font-bold text-xl">
            {b.interval === "monthly" ? "$5/month" : "$50/year"}{" "}
            <span className="text-xs font-normal text-slate-300">USD + applicable taxes</span>
          </p>
        )}
        {b.cancellation ? (
          <p>Scheduled end: {date(b.cancellation)}</p>
        ) : b.renewal && !b.pending ? (
          <p>Next renewal: {date(b.renewal)}</p>
        ) : null}
        {b.notice && <p className="text-slate-200">{b.notice}</p>}
      </div>
      {b.pending ? (
        <div className="space-y-3 border-t border-slate-700 pt-3" role="status">
          <p className="font-bold text-amber-300">Annual billing scheduled for {date(b.pending)}.</p>
          <p>
            Your monthly membership continues until then. Your next scheduled charge is $50 USD plus applicable
            taxes, then yearly until canceled.
          </p>
          {web && b.undoAllowed && (
            <>
              <p>Removing this change keeps your $5 monthly subscription. It does not cancel your membership.</p>
              <button type="button" disabled={busy} className={secondary} onClick={() => onAction("undo")}>
                Keep monthly · Remove annual switch
              </button>
            </>
          )}
        </div>
      ) : web && b.switchAllowed && b.renewal ? (
        <div className="space-y-3 border-t border-slate-700 pt-3">
          <p className="font-bold text-amber-300 text-lg">Go annual. Save $10.</p>
          <p>Get two months free compared with monthly billing. $50/year, equivalent to $4.17/month.</p>
          {review ? (
            <div className="space-y-3" aria-live="polite">
              <p>
                <strong>$0 due today.</strong> Keep your paid $5/month membership until {date(b.renewal)}. Annual
                billing starts then, with your first $50 USD payment plus applicable taxes due at that renewal.
              </p>
              <p>
                Renews at $50/year plus applicable taxes until canceled. SUPER_HERO benefits continue uninterrupted
                while your subscription is in good standing.
              </p>
              <button type="button" disabled={busy} className={primary} onClick={() => onAction("schedule")}>
                {busy ? "Confirming with Stripe…" : "Confirm · $50/year at renewal"}
              </button>
              <button type="button" className={secondary} disabled={busy} onClick={() => setConfirm(undefined)}>
                Not now
              </button>
            </div>
          ) : (
            <button type="button" className={primary} disabled={busy} onClick={() => setConfirm(b.revision)}>
              Switch to Annual
            </button>
          )}
        </div>
      ) : null}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {portal && (
        <button type="button" disabled={busy} className={secondary} onClick={portal}>
          Manage Subscription
        </button>
      )}
    </section>
  );
}
