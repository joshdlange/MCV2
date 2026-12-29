import { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useLocation, useSearch } from "wouter";
import { useAppStore } from "@/lib/store";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { WebBilling } from "@/components/subscription/WebBilling";
import { UpgradeModal } from "@/components/subscription/upgrade-modal";
import { BillingFrame } from "@/components/subscription/BillingFrame";

export default function Subscribe() {
  const user = useAppStore((s) => s.currentUser);
  const { loading, refreshUser } = useAuth();
  const [, go] = useLocation();
  const interval = new URLSearchParams(useSearch()).get("interval");
  const [restoring, setRestoring] = useState(false);
  const [message, setMessage] = useState("");
  async function restore() {
    setRestoring(true);
    try {
      const result = await (await apiRequest("POST", "/api/restore-subscription")).json();
      if (!result.success) throw Error();
      await refreshUser();
      await queryClient.invalidateQueries({ queryKey: ["/api/hero-billing"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/subscription-status"] });
    } catch {
      setMessage("No active Stripe subscription could be restored. Contact support if you already paid.");
    } finally {
      setRestoring(false);
    }
  }
  if (loading || !user) return <p role="status">Loading account…</p>;
  const premium = user.plan === "SUPER_HERO";
  if (!premium && Capacitor.isNativePlatform())
    return (
      <UpgradeModal
        isOpen
        currentPlan="SIDE_KICK"
        trigger="profile"
        title="Upgrade to SUPER_HERO"
        description="Unlock unlimited card tracking."
        onClose={() => go("/")}
      />
    );
  return (
    <BillingFrame premium={premium}>
      <WebBilling initial={interval === "annual" || interval === "monthly" ? interval : undefined} />
      {!premium && (
        <button className="text-sm text-slate-300 underline" disabled={restoring} onClick={restore}>
          {restoring ? "Checking…" : "Already paid? Restore subscription"}
        </button>
      )}
      {message && <p role="alert">{message}</p>}
      <button className="text-sm text-slate-300 block" onClick={() => go("/")}>
        ← Back to dashboard
      </button>
    </BillingFrame>
  );
}
