import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { apiRequest } from "@/lib/queryClient";
import { useAppStore } from "@/lib/store";
import type { HeroBilling, HeroInterval } from "@shared/heroBilling";
import { HeroMembership, HeroPlans } from "./HeroPlans";

type Details = { annual: boolean; live: boolean; billing?: HeroBilling };
export function WebBilling({
  onClick,
  initial,
  hasCustomer,
}: {
  onClick?: () => void;
  initial?: HeroInterval;
  hasCustomer?: boolean;
}) {
  const user = useAppStore((s) => s.currentUser);
  const web = !Capacitor.isNativePlatform();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const query = useQuery<Details>({
    queryKey: ["/api/hero-billing", user?.id],
    queryFn: async () => (await apiRequest("GET", "/api/hero-billing")).json(),
    enabled: !!user,
    staleTime: 0,
    retry: false,
  });
  const details = query.data;
  async function act(action: HeroInterval | "schedule" | "undo" | "portal") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!details?.live) throw Error("Live billing is off in development. Use the billing simulation instead.");
      if (action === "schedule" || action === "undo") {
        const { billing } = await (
          await apiRequest("POST", "/api/hero-billing/change", { action, revision: details?.billing?.revision })
        ).json();
        await query.refetch();
        if ((action === "schedule") !== !!billing.pending)
          throw Error("Check your updated Stripe status before trying again.");
      } else {
        if (action !== "portal") onClick?.();
        const response =
          action === "portal"
            ? await apiRequest("POST", "/api/create-portal-session")
            : await apiRequest("POST", "/api/create-checkout-session", { interval: action });
        const { url } = await response.json();
        if (!url) throw Error("Stripe is unavailable. Please try again.");
        window.location.assign(url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^\d+: /, "") : "Billing unavailable. Please try again.");
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }
  const portal = () => act("portal");
  if (query.isError || (user?.plan === "SUPER_HERO" && details && !details.billing))
    return (
      <div className="space-y-2 text-sm">
        <p role="alert">
          Couldn’t verify billing details.{" "}
          <button type="button" className="underline" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
        {hasCustomer && (
          <button type="button" onClick={portal}>
            Manage Subscription
          </button>
        )}
        {error}
      </div>
    );
  if (!details)
    return (
      <p className="text-sm" role="status">
        Checking membership…
      </p>
    );
  if (details.billing)
    return (
      <HeroMembership
        key={details.billing.revision}
        billing={details.billing}
        web={web}
        busy={busy}
        error={error}
        onAction={act}
        portal={
          details.billing.provider === "stripe" || (hasCustomer && details.billing.provider === "unknown")
            ? portal
            : undefined
        }
      />
    );
  if (!web) return null;
  return (
    <div className="space-y-3">
      {!details.live && <p className="text-amber-300 text-sm">Development only · Live checkout is disabled.</p>}
      <HeroPlans initial={initial} available={details.annual} onCheckout={act} busy={busy} error={error} />
    </div>
  );
}
