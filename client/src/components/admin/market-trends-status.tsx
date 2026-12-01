import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest } from "@/lib/queryClient";
import { BarChart3 } from "lucide-react";

interface SnapshotRun {
  id: number; snapshot_date: string; trigger: string; status: string; reason: string | null;
  api_calls: number; observations: number; started_at: string; finished_at: string | null;
}
interface MarketTrendsStatus {
  enabled: boolean;
  schedule: string;
  nextScheduled: string | null;
  lastAttempt: SnapshotRun | null;
  lastSuccess: SnapshotRun | null;
  recentRuns: SnapshotRun[];
  apiCallsLast30Days: number;
  validObservations: number;
  historyRange: { from: string; to: string } | null;
  legacyMeanOnly: number;
  excludedObservations: Record<string, number>;
}

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString() : "—");
const EXCLUSION_LABELS: Record<string, string> = {
  bulk_inserted: "inserted together in one batch",
  recorded_after_date: "recorded on a later day than their date",
  no_price: "no price",
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-gray-200 bg-white p-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className="text-sm font-semibold text-gray-900">{value}</p>
    </div>
  );
}

/** Admin-only view of the daily Market Trends snapshot job. */
export default function MarketTrendsStatus() {
  const { data, isLoading, error } = useQuery<MarketTrendsStatus>({
    queryKey: ["/api/admin/market-trends/status"],
    queryFn: () => apiRequest("GET", "/api/admin/market-trends/status").then(r => r.json()),
  });

  if (isLoading) return <p className="text-sm text-gray-500">Loading Market Trends status…</p>;
  if (error || !data) return <p className="text-sm text-red-600">Could not load Market Trends status.</p>;

  const last = data.lastAttempt;
  const excluded = Object.entries(data.excludedObservations);
  return (
    <Card className="bg-white">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base text-gray-900">
          <BarChart3 className="h-4 w-4" /> Market Trends Daily Snapshot (6 AM CT)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-gray-900">
        {!data.enabled && (
          <p className="text-xs text-amber-700">Live snapshots are off in this environment (they run in production).</p>
        )}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="Last attempt" value={last ? `${fmt(last.started_at)} (${last.trigger})` : "—"} />
          <Stat label="Last attempt result" value={last ? `${last.status}${last.reason ? `: ${last.reason}` : ""}` : "—"} />
          <Stat label="Last success" value={data.lastSuccess ? `${data.lastSuccess.snapshot_date} (${data.lastSuccess.observations} listings)` : "—"} />
          <Stat label="Next scheduled run" value={fmt(data.nextScheduled)} />
          <Stat label="eBay calls, last 30 days" value={String(data.apiCallsLast30Days)} />
          <Stat label="Valid daily snapshots" value={String(data.validObservations)} />
          <Stat label="History range" value={data.historyRange ? `${data.historyRange.from} – ${data.historyRange.to}` : "—"} />
          <Stat label="Older average-only snapshots" value={String(data.legacyMeanOnly)} />
        </div>
        {excluded.length > 0 && (
          <p className="text-xs text-gray-600">
            Excluded from charts (kept in the database):{" "}
            {excluded.map(([k, v]) => `${v} ${EXCLUSION_LABELS[k] ?? k}`).join("; ")}.
          </p>
        )}
        <p className="text-xs text-gray-500">{data.schedule}. At most one eBay call per day; skipped when the shared daily reserve would be used.</p>
      </CardContent>
    </Card>
  );
}
