import { NativeReviewReport, type ReviewMetric } from "./NativeReviewReport";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface DashboardReport {
  nativeReviews?: ReviewMetric[];
  days: number;
  trackingSince: string | null;
  attributionWindowMinutes: number;
  totals: { views: number; uniqueViewers: number; missionImpressions: number };
  uniqueViewers: { last1Day: number; last7Days: number; last30Days: number };
  byPlatform: Array<{ platform: string; views: number; viewers: number }>;
  byLayout?: Array<{ layout: string; views: number; viewers: number }>;
  missions: Array<{ variant: string; impressions: number; viewers: number; clicks: number; clickers: number; ctr: number | null }>;
  elements: Array<{ element: string; clicks: number; clickers: number; denominator: string; ctr: number | null }>;
  outcomes: Array<{ element: string; outcome: string; count: number; users: number }>;
  intel?: {
    viewsWithIntel: number; viewsBrowsed: number; prevClicks: number; nextClicks: number;
    browseRate: number | null; ctaRate: number | null;
    byType: Array<{ type: string; featured: number; browsed: number; viewers: number; navigatedTo: number; ctaClicks: number; clickers: number; ctr: number | null }>;
  };
}

const ELEMENT_LABELS: Record<string, string> = {
  mission_cta: "Today's Mission button",
  add_cards: "Continue Building · Add Cards",
  scan: "Continue Building · Scan to Add",
  my_collection: "Continue Building · My Collection",
  share_vault: "Continue Building · Share My Vault",
  tile_cards: "Snapshot · Cards tile",
  tile_value: "Snapshot · Value tile",
  tile_wishlist: "Snapshot · Wishlist tile",
  tile_powers: "Snapshot · Powers tile",
  xp_details: "Collector Level · XP Details",
  trending_card: "Trending card",
  search_submit: "Search submitted",
  search_set_filter: "Search set filter changed",
  onboarding_add_cards: "Empty vault · Add Your First Cards",
  onboarding_explore_sets: "Empty vault · Explore sets first",
  intel_cta: "Vault Intel · action link",
  intel_prev: "Vault Intel · previous",
  intel_next: "Vault Intel · next",
};

const INTEL_LABELS: Record<string, string> = {
  set_completion: "Near-complete set",
  valuable_card: "Higher-valued card",
  rare_owned: "Seldom owned in MCV",
  missing_images: "Missing catalog photo",
  milestone: "Approaching milestone",
  new_catalog_cards: "New catalog cards",
  latest_addition: "Latest addition (fallback)",
};

const MISSION_LABELS: Record<string, string> = {
  build_your_vault: "Build Your Vault",
  show_off_your_pc: "Show Off Your PC",
  power_the_archive: "Power the Archive",
  start_your_wishlist: "Start Your Wishlist",
  level_up: "Level Up",
};

const OUTCOME_LABELS: Record<string, string> = {
  card_added: "Card added",
  scan_completed: "Scan completed",
  share_completed: "Share / copy link tapped",
};

const pct = (v: number | null) => (v == null ? "—" : `${v}%`);

/** Admin-only aggregate view of first-party dashboard interaction events. */
export default function DashboardEngagement() {
  const [days, setDays] = useState("30");
  const { data, isLoading, isError } = useQuery<DashboardReport>({
    queryKey: [`/api/admin/dashboard-analytics?days=${days}`],
    staleTime: 60_000,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Dashboard Engagement</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Signed-in collectors on the dashboard. Click rate = share of dashboard views (or mission impressions) with at least one click.
            {data?.trackingSince && <> Tracking since {new Date(data.trackingSince).toLocaleDateString()}.</>}
          </p>
        </div>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-36 bg-white" data-testid="select-dashboard-analytics-days"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="1">Last 24 hours</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="text-center py-8 text-gray-400 text-sm">Loading dashboard engagement…</div>
      ) : isError || !data ? (
        <div className="text-center py-8 text-red-600 text-sm">Failed to load dashboard engagement.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: "Dashboard views", value: data.totals.views },
              { label: "Unique visitors (range)", value: data.totals.uniqueViewers },
              { label: "Unique · last 24h", value: data.uniqueViewers.last1Day },
              { label: "Unique · last 7 days", value: data.uniqueViewers.last7Days },
              { label: "Unique · last 30 days", value: data.uniqueViewers.last30Days },
              { label: "Mission impressions", value: data.totals.missionImpressions },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border bg-white px-3 py-2">
                <p className="text-lg font-bold text-gray-900">{s.value.toLocaleString()}</p>
                <p className="text-xs text-gray-500">{s.label}</p>
              </div>
            ))}
          </div>

          <Card>
            <CardHeader><CardTitle className="text-sm">Clicks by element</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              {data.elements.length === 0 ? (
                <p className="text-xs text-gray-400">No clicks recorded yet</p>
              ) : (
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 border-b">
                      <th className="py-1.5 pr-3 font-medium">Element</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Clicks</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Unique clickers</th>
                      <th className="py-1.5 font-medium text-right">Click rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.elements.map((e) => (
                      <tr key={e.element} className="border-b last:border-0">
                        <td className="py-1.5 pr-3 text-gray-900">{ELEMENT_LABELS[e.element] ?? e.element}</td>
                        <td className="py-1.5 pr-3 text-right text-gray-900">{e.clicks.toLocaleString()}</td>
                        <td className="py-1.5 pr-3 text-right text-gray-900">{e.clickers.toLocaleString()}</td>
                        <td className="py-1.5 text-right font-semibold text-gray-900">
                          {pct(e.ctr)}
                          <span className="ml-1 text-[10px] font-normal text-gray-400">{e.denominator === "mission_impressions" ? "of impressions" : "of views"}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">Today's Mission by variant</CardTitle></CardHeader>
              <CardContent className="overflow-x-auto">
                {data.missions.length === 0 ? (
                  <p className="text-xs text-gray-400">No mission impressions yet</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-500 border-b">
                        <th className="py-1.5 pr-3 font-medium">Mission</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Shown</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Clicks</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Clickers</th>
                        <th className="py-1.5 font-medium text-right">Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.missions.map((m) => (
                        <tr key={m.variant} className="border-b last:border-0">
                          <td className="py-1.5 pr-3 text-gray-900">{MISSION_LABELS[m.variant] ?? m.variant}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{m.impressions.toLocaleString()}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{m.clicks.toLocaleString()}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{m.clickers.toLocaleString()}</td>
                          <td className="py-1.5 text-right font-semibold text-gray-900">{pct(m.ctr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-sm">Actions after a dashboard click</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-gray-500">
                  Counted only when the action happens within {data.attributionWindowMinutes} minutes of that dashboard click,
                  before the collector returns to the dashboard. Last click wins.
                </p>
                {data.outcomes.length === 0 ? (
                  <p className="text-xs text-gray-400">No attributed actions yet</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-500 border-b">
                        <th className="py-1.5 pr-3 font-medium">From</th>
                        <th className="py-1.5 pr-3 font-medium">Action</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Count</th>
                        <th className="py-1.5 font-medium text-right">Collectors</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.outcomes.map((o) => (
                        <tr key={`${o.element}-${o.outcome}`} className="border-b last:border-0">
                          <td className="py-1.5 pr-3 text-gray-900">{ELEMENT_LABELS[o.element] ?? o.element}</td>
                          <td className="py-1.5 pr-3 text-gray-700">{OUTCOME_LABELS[o.outcome] ?? o.outcome}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{o.count.toLocaleString()}</td>
                          <td className="py-1.5 text-right text-gray-900">{o.users.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          </div>

          {data.nativeReviews && <NativeReviewReport rows={data.nativeReviews} />}

          {data.intel && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Vault Intel by insight type</CardTitle>
                <p className="text-xs text-gray-500">
                  {data.intel.viewsWithIntel.toLocaleString()} visits showed Vault Intel · browsed in {pct(data.intel.browseRate)}
                  {" "}({data.intel.prevClicks.toLocaleString()} previous / {data.intel.nextClicks.toLocaleString()} next) · action used in {pct(data.intel.ctaRate)}.
                </p>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {data.intel.byType.length === 0 ? (
                  <p className="text-xs text-gray-400">No Vault Intel impressions yet</p>
                ) : (
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-500 border-b">
                        <th className="py-1.5 pr-3 font-medium">Insight</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Featured</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Browsed to</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Collectors</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Action clicks</th>
                        <th className="py-1.5 font-medium text-right">Action rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.intel.byType.map((t) => (
                        <tr key={t.type} className="border-b last:border-0">
                          <td className="py-1.5 pr-3 text-gray-900">{INTEL_LABELS[t.type] ?? t.type}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{t.featured.toLocaleString()}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{t.browsed.toLocaleString()}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{t.viewers.toLocaleString()}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{t.ctaClicks.toLocaleString()}</td>
                          <td className="py-1.5 text-right font-semibold text-gray-900">{pct(t.ctr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          )}

          {(data.byLayout?.length ?? 0) > 0 && (
            <p className="text-xs text-gray-500">
              Views by dashboard layout:{" "}
              {data.byLayout!.map((l) => `${l.layout} ${l.views.toLocaleString()} (${l.viewers.toLocaleString()} collectors)`).join(" · ")}
            </p>
          )}
          {data.byPlatform.length > 0 && (
            <p className="text-xs text-gray-500">
              Views by platform:{" "}
              {data.byPlatform.map((p) => `${p.platform} ${p.views.toLocaleString()} (${p.viewers.toLocaleString()} collectors)`).join(" · ")}
            </p>
          )}
        </>
      )}
    </div>
  );
}
