import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AreaChart, Area,
  BarChart, Bar,
  XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from "recharts";
import { Users, X, Eye, MousePointer, ChevronRight } from "lucide-react";
import LifecycleIntelligence from "@/components/admin/LifecycleIntelligence";
import DashboardEngagement from "@/components/admin/DashboardEngagement";
import ActivationFunnel from "@/components/admin/ActivationFunnel";

interface ModalStats {
  shown: number;
  clicked: number;
  dismissed: number;
  conversionRate: number;
  byPlatform: Array<{ platform: string; event_type: string; count: string }>;
  byTrigger: Array<{ trigger: string; count: string }>;
}

type PlatformUsageStats = Record<string, { users: number; upgraded: number }>;

const PLATFORM_BUCKETS: Array<{ key: string; label: string; color: string }> = [
  { key: "web", label: "Web only", color: "#3b82f6" },
  { key: "ios", label: "iOS only", color: "#8b5cf6" },
  { key: "android", label: "Android only", color: "#10b981" },
  { key: "multiple", label: "Multiple platforms", color: "#f59e0b" },
  { key: "unknown", label: "No data yet", color: "#9ca3af" },
];

interface PcShareFunnel {
  totals: { activeLinks: number; totalViews: number; totalShares: number; attributedSignups: number };
  topLinks: Array<{
    binderName: string;
    ownerUsername: string | null;
    viewCount: number;
    shareCount: number;
    signups: number;
    isActive: boolean;
    lastAccessedAt: string | null;
  }>;
}

interface HeardAboutStats {
  sources: Array<{ source: string; count: number }>;
  total: number;
}

interface SignupDay {
  date: string;
  count: number;
  deleted: number;
}

const FUNNEL_COLORS = ["#3b82f6", "#8b5cf6", "#f59e0b", "#10b981", "#ef4444"];

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function pct(num: number, denom: number) {
  if (!denom) return "—";
  return `${Math.round((num / denom) * 100)}%`;
}

function formatDay(dateStr: string) {
  const d = new Date(dateStr + "T00:00:00");
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

const currentYear = new Date().getFullYear();
const YEARS = Array.from({ length: 4 }, (_, i) => currentYear - i);

export default function AdminAnalytics() {
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);

  const { data: platformUsage, isLoading: platformUsageLoading } = useQuery<PlatformUsageStats>({
    queryKey: ["/api/admin/platform-usage-stats"],
  });

  const platformRows = PLATFORM_BUCKETS.map((b) => {
    const d = platformUsage?.[b.key] ?? { users: 0, upgraded: 0 };
    return { ...b, users: d.users, upgraded: d.upgraded };
  }).filter((r) => r.users > 0 || r.key !== "unknown");

  const { data: modal, isLoading: modalLoading, refetch: retryModal } = useQuery<ModalStats>({
    queryKey: ["/api/admin/upgrade-modal-stats"],
  });

  const { data: heardAbout, isLoading: heardAboutLoading } = useQuery<HeardAboutStats>({
    queryKey: ["/api/admin/heard-about-stats"],
  });

  const { data: pcShareFunnel, isLoading: pcShareFunnelLoading } = useQuery<PcShareFunnel>({
    queryKey: ["/api/admin/pc-share-funnel"],
  });

  const { data: signups = [], isLoading: signupsLoading } = useQuery<SignupDay[]>({
    queryKey: [`/api/admin/signup-stats?year=${selectedYear}&month=${selectedMonth}`],
  });

  const totalSignupsThisMonth = signups.reduce((s, d) => s + d.count, 0);
  const totalDeletedThisMonth = signups.reduce((s, d) => s + d.deleted, 0);
  const peakDay = signups.reduce((max, d) => (d.count > max.count ? d : max), { date: "", count: 0 });

  const chartData = signups.map((d) => ({ ...d, label: formatDay(d.date) }));

  const platformMap: Record<string, { shown: number; clicked: number }> = {};
  modal?.byPlatform?.forEach((row) => {
    const p = row.platform || "unknown";
    if (!platformMap[p]) platformMap[p] = { shown: 0, clicked: 0 };
    if (row.event_type === "upgrade_modal_shown") platformMap[p].shown += parseInt(row.count as any) || 0;
    if (row.event_type === "upgrade_clicked") platformMap[p].clicked += parseInt(row.count as any) || 0;
  });

  return (
    <div className="p-3 sm:p-6 max-w-5xl mx-auto space-y-6 text-gray-900">

      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-blue-700">
        <a className="hover:underline" href="/admin/users?view=billing">View subscribers →</a>
        <a className="hover:underline" href="/admin/users?view=audit">RevenueCat audit →</a>
      </div>
      {/* ── Daily Signups ───────────────────────────────────────────────────────── */}
      <div>
        <div className="flex flex-wrap gap-3 items-center justify-between mb-1">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Daily Account Activity</h1>
            <p className="text-sm text-gray-500 mt-0.5">New registrations and completed account deletions by day</p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={String(selectedMonth)} onValueChange={(v) => setSelectedMonth(Number(v))}>
              <SelectTrigger className="w-36 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTHS.map((m, i) => (
                  <SelectItem key={i + 1} value={String(i + 1)}>{m}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={String(selectedYear)} onValueChange={(v) => setSelectedYear(Number(v))}>
              <SelectTrigger className="w-24 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {YEARS.map((y) => (
                  <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Summary pills */}
        <div className="flex flex-wrap gap-2 mb-4 mt-3">
          <div className="bg-blue-50 border border-blue-100 rounded-lg px-4 py-2 flex items-center gap-3">
            <span className="text-xl font-bold text-blue-700">{totalSignupsThisMonth}</span>
            <span className="text-sm text-blue-600">signups this month</span>
          </div>
          <div className="bg-red-50 border border-red-100 rounded-lg px-4 py-2 flex items-center gap-3">
            <span className="text-xl font-bold text-red-700">{totalDeletedThisMonth}</span>
            <span className="text-sm text-red-600">accounts deleted this month</span>
          </div>
          {peakDay.date && (
            <div className="bg-purple-50 border border-purple-100 rounded-lg px-4 py-2 flex items-center gap-3">
              <span className="text-xl font-bold text-purple-700">{peakDay.count}</span>
              <span className="text-sm text-purple-600">peak day ({formatDay(peakDay.date)})</span>
            </div>
          )}
        </div>

        <Card>
          <CardContent className="pt-4 pb-2">
            {signupsLoading ? (
              <div className="h-52 flex items-center justify-center text-gray-400 text-sm">Loading…</div>
            ) : chartData.length === 0 ? (
              <div className="h-52 flex items-center justify-center text-gray-400 text-sm">No signups recorded for this month yet</div>
            ) : (
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={chartData} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="signupGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="deletedGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ef4444" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#ef4444" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: "#6b7280" }}
                    axisLine={false}
                    tickLine={false}
                    interval={chartData.length > 20 ? 2 : 0}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "#6b7280" }}
                    axisLine={false}
                    tickLine={false}
                    width={28}
                  />
                  <Tooltip
                    formatter={(v: number, name: string) => [v, name === "deleted" ? "Deleted accounts" : "Signups"]}
                    labelFormatter={(label) => `Date: ${label}`}
                    contentStyle={{ fontSize: 12, borderRadius: 8 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="count"
                    name="signups"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    fill="url(#signupGrad)"
                    dot={{ r: 3, fill: "#3b82f6", strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="deleted"
                    name="deleted"
                    stroke="#ef4444"
                    strokeWidth={2}
                    fill="url(#deletedGrad)"
                    dot={{ r: 3, fill: "#ef4444", strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── New collector activation (signup → setup → search → first card) ──── */}
      <ActivationFunnel />

      {/* ── Dashboard Engagement (first-party dashboard click tracking) ───────── */}
      <DashboardEngagement />

      {/* ── Conversion Funnel ──────────────────────────────────────────────────── */}
      <div>
        <h2 className="text-xl font-bold text-gray-900">Conversion Funnel</h2>
        <p className="text-sm text-gray-500 mt-0.5">All-time: how users move from signup to Super Hero</p>
      </div>

      {/* Lifecycle Intelligence v1: compact funnel, drop-off, stages, activity heatmap */}
      <LifecycleIntelligence />

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Platform Usage</CardTitle>
              <p className="text-xs text-gray-400 font-normal">
                Which platforms your users are on — and how each group converts to Super Hero.
                Data builds up as users open the app (tracked automatically per request).
              </p>
            </CardHeader>
            <CardContent>
              {platformUsageLoading ? (
                <div className="h-20 flex items-center justify-center text-gray-400 text-sm">Loading…</div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {platformRows.map((r) => (
                    <div key={r.key} className="rounded-lg border px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: r.color }} />
                        <p className="text-xs font-semibold text-gray-700 leading-tight">{r.label}</p>
                      </div>
                      <p className="text-lg font-bold text-gray-900 mt-1">{r.users.toLocaleString()}</p>
                      <p className="text-xs mt-0.5" style={{ color: r.color }}>
                        {r.key === "unknown" ? "awaiting first visit" : `${pct(r.upgraded, r.users)} upgraded (${r.upgraded})`}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

      {/* ── PC Binder Share Funnel ─────────────────────────────────────────────── */}
      <div>
        <h2 className="text-xl font-bold text-gray-900">PC Binder Share Funnel</h2>
        <p className="text-sm text-gray-500 mt-0.5">Organic social: shared binder links → page views → new accounts (attributed at signup)</p>
      </div>

      <Card>
        <CardContent className="pt-6">
          {pcShareFunnelLoading ? (
            <div className="h-20 flex items-center justify-center text-gray-400 text-sm">Loading…</div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: "Active links", value: pcShareFunnel?.totals.activeLinks ?? 0 },
                  { label: "Share taps", value: pcShareFunnel?.totals.totalShares ?? 0 },
                  { label: "Link views", value: pcShareFunnel?.totals.totalViews ?? 0 },
                  { label: "Signups from links", value: pcShareFunnel?.totals.attributedSignups ?? 0 },
                ].map((s) => (
                  <div key={s.label} className="rounded-lg border px-3 py-2">
                    <p className="text-lg font-bold text-gray-900">{s.value.toLocaleString()}</p>
                    <p className="text-xs text-gray-500">{s.label}</p>
                  </div>
                ))}
              </div>
              {(pcShareFunnel?.topLinks?.length ?? 0) > 0 && (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-500 border-b">
                        <th className="py-1.5 pr-3 font-medium">Binder</th>
                        <th className="py-1.5 pr-3 font-medium">Owner</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Views</th>
                        <th className="py-1.5 pr-3 font-medium text-right">Shares</th>
                        <th className="py-1.5 font-medium text-right">Signups</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pcShareFunnel!.topLinks.map((l, i) => (
                        <tr key={i} className="border-b last:border-0">
                          <td className="py-1.5 pr-3 text-gray-900">
                            {l.binderName}
                            {!l.isActive && <span className="ml-1.5 text-[10px] text-gray-400">(revoked)</span>}
                          </td>
                          <td className="py-1.5 pr-3 text-gray-600">{l.ownerUsername ?? "—"}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{l.viewCount}</td>
                          <td className="py-1.5 pr-3 text-right text-gray-900">{l.shareCount}</td>
                          <td className="py-1.5 text-right font-semibold text-gray-900">{l.signups}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* ── How Users Found Us ──────────────────────────────────────────────────── */}
      <div>
        <h2 className="text-xl font-bold text-gray-900">How Users Found Us</h2>
        <p className="text-sm text-gray-500 mt-0.5">From the onboarding question "Where did you hear about us?" — free-typed answers grouped automatically</p>
      </div>

      {heardAboutLoading ? (
        <div className="text-center py-8 text-gray-400">Loading source data…</div>
      ) : !heardAbout || heardAbout.sources.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-gray-500">No answers recorded yet</CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Signup Sources <span className="text-gray-400 font-normal text-sm">({heardAbout.total.toLocaleString()} users)</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={Math.max(220, heardAbout.sources.length * 34)}>
              <BarChart data={heardAbout.sources} layout="vertical" margin={{ left: 20, right: 40 }}>
                <XAxis type="number" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <YAxis dataKey="source" type="category" width={160} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(v: number) => [`${v.toLocaleString()} users (${pct(v, heardAbout.total)})`, "Signups"]}
                  contentStyle={{ fontSize: 12, borderRadius: 8 }}
                />
                <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                  {heardAbout.sources.map((row, i) => (
                    <Cell
                      key={i}
                      fill={row.source === "Not Answered" ? "#d1d5db" : FUNNEL_COLORS[i % FUNNEL_COLORS.length]}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* ── Upgrade Modal Stats ────────────────────────────────────────────────── */}
      <div>
        <h2 className="text-xl font-bold text-gray-900">Upgrade Modal Performance</h2>
        <p className="text-sm text-gray-500 mt-0.5">Tracking since deployment — data builds over time</p>
      </div>

      {modalLoading ? (
        <div className="text-center py-8 text-gray-400">Loading modal data…</div>
      ) : !modal ? (
        <div role="alert" className="rounded-lg border p-4 text-sm bg-white">Upgrade statistics unavailable. <button className="underline text-blue-700" onClick={()=>void retryModal()}>Retry</button></div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: "Times Shown", value: modal.shown, icon: Eye, color: "text-blue-600" },
              { label: "Upgrade Tapped", value: modal.clicked, icon: MousePointer, color: "text-green-600" },
              { label: "Dismissed", value: modal.dismissed, icon: X, color: "text-gray-500" },
              { label: "Tap-Through Rate", value: `${modal.conversionRate}%`, icon: ChevronRight, color: "text-purple-600" },
            ].map((m) => (
              <Card key={m.label}>
                <CardContent className="pt-4 pb-3 px-4">
                  <m.icon className={`w-5 h-5 ${m.color} mb-1`} />
                  <p className={`text-2xl font-bold ${m.color}`}>
                    {typeof m.value === "number" ? m.value.toLocaleString() : m.value}
                  </p>
                  <p className="text-xs font-semibold text-gray-700 mt-1">{m.label}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">By Platform</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {Object.entries(platformMap).length === 0 ? (
                  <p className="text-xs text-gray-400">No data yet</p>
                ) : (
                  Object.entries(platformMap).map(([platform, counts]) => (
                    <div key={platform} className="flex items-center justify-between text-sm">
                      <span className="capitalize font-medium text-gray-700">{platform}</span>
                      <div className="flex gap-4 text-xs text-gray-500">
                        <span>{counts.shown.toLocaleString()} shown</span>
                        <span className="text-green-600 font-medium">{counts.clicked.toLocaleString()} tapped</span>
                        <span className="text-purple-600 font-medium">{pct(counts.clicked, counts.shown)} CTR</span>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-sm">Modal Triggers</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {!modal?.byTrigger?.length ? (
                  <p className="text-xs text-gray-400">No data yet</p>
                ) : (
                  modal.byTrigger.map((row) => (
                    <div key={row.trigger} className="flex items-center justify-between text-sm">
                      <span className="text-gray-700 capitalize">{(row.trigger || "unknown").replace(/_/g, " ")}</span>
                      <span className="font-semibold text-gray-900">{parseInt(row.count as any).toLocaleString()}</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
