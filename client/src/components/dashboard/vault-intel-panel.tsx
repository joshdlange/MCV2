import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { CardWithSet } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import { trackDashboardClick, trackIntelImpression, useDashboardViewId } from "@/lib/dashboardAnalytics";
import { describeInsight, type VaultIntelResponse } from "@/lib/vaultIntel";
import { VaultIntel, type VaultIntelInsight } from "./vault-intel";

/**
 * Loads Vault Intel independently of the rest of the dashboard. Renders
 * nothing while loading, on error, or when no insight applies.
 */
export function VaultIntelPanel() {
  const [, setLocation] = useLocation();
  const viewId = useDashboardViewId();
  const [openCard, setOpenCard] = useState<CardWithSet | null>(null);
  const { data } = useQuery<VaultIntelResponse>({
    queryKey: ["/api/vault-intel"],
    // Re-check on each dashboard visit (cheap: the server caches per collection
    // state) so adds and removals show up, but never mid-visit.
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const insights = useMemo(() => (data?.insights ?? []).map(describeInsight), [data]);

  if (!insights.length) return null;

  const handleAction = async (insight: VaultIntelInsight) => {
    trackDashboardClick(viewId, "intel_cta", insight.type);
    const { href, cardId } = insight.action;
    if (cardId) {
      try {
        const res = await apiRequest("GET", `/api/cards/${cardId}`);
        setOpenCard(await res.json());
      } catch { /* the card failed to load; leave the dashboard as it is */ }
      return;
    }
    if (href) setLocation(href);
  };

  return (
    <>
      <VaultIntel
        key={data?.day}
        insights={insights}
        onImpression={(i, source) => trackIntelImpression(viewId, i.type, source)}
        onBrowse={(i, direction) => trackDashboardClick(viewId, direction === "next" ? "intel_next" : "intel_prev", i.type)}
        onAction={handleAction}
      />
      <CardDetailModal card={openCard} isOpen={!!openCard} onClose={() => setOpenCard(null)} isInCollection />
    </>
  );
}
