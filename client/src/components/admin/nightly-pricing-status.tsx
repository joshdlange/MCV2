import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { apiRequest } from "@/lib/queryClient";
import { DollarSign } from "lucide-react";

interface RunRow {
  id: number; started_at: string; finished_at: string | null; status: string; stop_reason: string | null;
  attempted: number; estimates: number; limited: number; no_match: number; preserved: number;
  skipped_metadata: number; provider_errors: number; restored: number; api_calls: number;
}
interface NightlyStatus {
  running: boolean;
  config: { cardLimit: number; callBudget: number; ownedRefreshDays: number; demandRefreshDays: number; catalogRefreshDays: number; noMatchBackoffDays: number[] };
  lastRuns: RunRow[];
  lastSuccessfulRun: RunRow | null;
  ownedCoverage: { owned: number; priced: number; legacy: number; current_method: number; invalidated: number; unpriced: number };
  ownedPriceAge: { bucket: string; cards: number }[];
  ebayAllowance: { remaining: number; reset_at: string; captured_at: string } | null;
  invalidations: { id: number; card_id: number; name: string; card_number: string; original_price: string; reason: string; invalidated_at: string; restored_at: string | null; restored_price: string | null }[];
  eligibleBacklogByTier: Record<string, number>;
}

const TIER_LABELS: Record<string, string> = {
  P1: "Flagged / invalidated", P2: "Owned, no usable price", P3: "Owned, legacy estimate",
  P4: "Owned, stale estimate", P5: "Wishlist / requested", P6: "Rest of catalog",
};
const AGE_ORDER = ["0-30 days", "31-90 days", "91-365 days", "over 1 year"];
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString() : "—");
const n = (v: number | undefined) => (v ?? 0).toLocaleString();

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-gray-200 bg-white p-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className="text-sm font-semibold text-gray-900">{value}</p>
    </div>
  );
}

/** Admin-only view of the nightly eBay pricing job. */
export default function NightlyPricingStatus() {
  const { data, isLoading, error } = useQuery<NightlyStatus>({
    queryKey: ["/api/admin/pricing/nightly-status"],
    queryFn: () => apiRequest("GET", "/api/admin/pricing/nightly-status").then(r => r.json()),
  });

  if (isLoading) return <p className="text-sm text-gray-500">Loading nightly pricing status…</p>;
  if (error || !data) return <p className="text-sm text-red-600">Could not load nightly pricing status.</p>;

  const last = data.lastRuns[0];
  const cov = data.ownedCoverage;
  return (
    <Card className="bg-white">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base text-gray-900">
          <DollarSign className="h-4 w-4" /> Nightly eBay Pricing (3 AM CT)
          {data.running && <Badge className="bg-blue-100 text-blue-700 border-blue-200">Running</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-gray-900">
        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1">Last attempted run</p>
          {last ? (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              <Stat label="Started" value={fmt(last.started_at)} />
              <Stat label="Status" value={`${last.status}${last.stop_reason ? ` (${last.stop_reason})` : ""}`} />
              <Stat label="Cards processed" value={n(last.attempted)} />
              <Stat label="Estimates / limited" value={`${n(last.estimates)} / ${n(last.limited)}`} />
              <Stat label="No match (kept old value)" value={`${n(last.no_match)} (${n(last.preserved)})`} />
              <Stat label="Skipped: missing details" value={n(last.skipped_metadata)} />
              <Stat label="Provider errors" value={n(last.provider_errors)} />
              <Stat label="Invalidations restored" value={n(last.restored)} />
              <Stat label="eBay requests used" value={n(last.api_calls)} />
              <Stat label="Last successful run" value={fmt(data.lastSuccessfulRun?.finished_at)} />
            </div>
          ) : <p className="text-xs text-gray-500">No runs recorded yet.</p>}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="eBay allowance remaining" value={data.ebayAllowance ? n(data.ebayAllowance.remaining) : "unknown"} />
          <Stat label="Allowance resets" value={fmt(data.ebayAllowance?.reset_at)} />
          <Stat label="Nightly limits" value={`${n(data.config.cardLimit)} cards / ${n(data.config.callBudget)} calls`} />
          <Stat label="Refresh after (owned/wishlist/catalog)" value={`${data.config.ownedRefreshDays}/${data.config.demandRefreshDays}/${data.config.catalogRefreshDays} days`} />
        </div>

        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1">Owned-card coverage ({n(cov.owned)} distinct cards)</p>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
            <Stat label="Priced" value={n(cov.priced)} />
            <Stat label="Legacy estimates" value={n(cov.legacy)} />
            <Stat label="Current method" value={n(cov.current_method)} />
            <Stat label="No usable price" value={n(cov.unpriced)} />
            <Stat label="Invalidated" value={n(cov.invalidated)} />
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <p className="text-xs font-semibold text-gray-700 mb-1">Owned price age</p>
            <table className="w-full text-xs">
              <tbody>
                {AGE_ORDER.map(b => (
                  <tr key={b} className="border-b border-gray-100">
                    <td className="py-1 text-gray-600">{b}</td>
                    <td className="py-1 text-right">{n(data.ownedPriceAge.find(a => a.bucket === b)?.cards)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <p className="text-xs font-semibold text-gray-700 mb-1">Cards due now, by priority</p>
            <table className="w-full text-xs">
              <tbody>
                {Object.entries(TIER_LABELS).map(([tier, label]) => (
                  <tr key={tier} className="border-b border-gray-100">
                    <td className="py-1 text-gray-600">{tier} · {label}</td>
                    <td className="py-1 text-right">{n(data.eligibleBacklogByTier[tier])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-gray-700 mb-1">Invalidated values (audit)</p>
          {data.invalidations.length === 0 ? <p className="text-xs text-gray-500">None.</p> : (
            <table className="w-full text-xs">
              <thead><tr className="text-left text-gray-500"><th>Card</th><th>Original</th><th>Reason</th><th>When</th><th>Restored</th></tr></thead>
              <tbody>
                {data.invalidations.map(i => (
                  <tr key={i.id} className="border-b border-gray-100 align-top">
                    <td className="py-1">{i.name} #{i.card_number} <span className="text-gray-400">({i.card_id})</span></td>
                    <td className="py-1">${Number(i.original_price).toLocaleString()}</td>
                    <td className="py-1">{i.reason}</td>
                    <td className="py-1">{fmt(i.invalidated_at)}</td>
                    <td className="py-1">{i.restored_at ? `$${Number(i.restored_price).toLocaleString()} on ${fmt(i.restored_at)}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
