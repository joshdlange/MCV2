import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ActivationWeek {
  week: string;
  signups: number;
  setupComplete: number;
  searched: number;
  addedCard: number;
  within24h: { eligible: number; added: number; rate: number | null };
  medianMinutesToFirstCard: number | null;
}
interface ActivationReport { days: number; searchTrackedSince: string | null; weeks: ActivationWeek[] }

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "—");
function duration(min: number | null) {
  if (min == null) return "—";
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} days`;
}

/**
 * New-collector activation by signup week: setup, first card search, first
 * card added, time to first card and the 24-hour activation rate.
 */
export default function ActivationFunnel() {
  const [days, setDays] = useState(60);
  const { data, isLoading, isError } = useQuery<ActivationReport>({ queryKey: [`/api/admin/activation?days=${days}`] });
  const searchSince = data?.searchTrackedSince ? new Date(data.searchTrackedSince) : null;

  return (
    <Card data-testid="activation-funnel">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <CardTitle className="text-base">New Collector Activation</CardTitle>
            <p className="text-xs text-gray-500 mt-0.5">
              Accounts by signup week: finished setup, searched for a card, added a first card, and how fast.
              Card searches are counted from {searchSince ? searchSince.toLocaleDateString() : "the next release"} onward.
            </p>
          </div>
          <div className="flex gap-1">
            {[30, 60, 90].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`text-xs px-2 py-1 rounded border ${days === d ? "bg-gray-900 text-white border-gray-900" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-xs text-gray-400">Loading…</p>
        ) : isError || !data ? (
          <p className="text-xs text-red-600">Could not load activation data.</p>
        ) : !data.weeks.length ? (
          <p className="text-xs text-gray-400">No signups in this period.</p>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full min-w-[640px] text-xs">
              <thead>
                <tr className="text-left text-gray-500 border-b border-gray-200">
                  <th className="py-1.5 pr-3 font-medium">Signup week</th>
                  <th className="py-1.5 pr-3 font-medium text-right">Signups</th>
                  <th className="py-1.5 pr-3 font-medium text-right">Finished setup</th>
                  <th className="py-1.5 pr-3 font-medium text-right">Searched for a card</th>
                  <th className="py-1.5 pr-3 font-medium text-right">Added a card</th>
                  <th className="py-1.5 pr-3 font-medium text-right">Added within 24 h</th>
                  <th className="py-1.5 font-medium text-right">Median time to first card</th>
                </tr>
              </thead>
              <tbody>
                {data.weeks.map((w) => {
                  const weekEnd = new Date(`${w.week}T00:00:00`);
                  weekEnd.setDate(weekEnd.getDate() + 7);
                  const searchTracked = !!searchSince && weekEnd > searchSince;
                  return (
                    <tr key={w.week} className="border-b border-gray-100 last:border-0" data-testid={`activation-week-${w.week}`}>
                      <td className="py-1.5 pr-3 text-gray-800 whitespace-nowrap">{new Date(`${w.week}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</td>
                      <td className="py-1.5 pr-3 text-right text-gray-700">{w.signups}</td>
                      <td className="py-1.5 pr-3 text-right text-gray-700">{w.setupComplete} ({pct(w.setupComplete, w.signups)})</td>
                      <td className="py-1.5 pr-3 text-right text-gray-700">{searchTracked ? `${w.searched} (${pct(w.searched, w.signups)})` : "not tracked yet"}</td>
                      <td className="py-1.5 pr-3 text-right text-gray-700">{w.addedCard} ({pct(w.addedCard, w.signups)})</td>
                      <td className="py-1.5 pr-3 text-right text-gray-700">
                        {w.within24h.eligible > 0 ? `${w.within24h.added} of ${w.within24h.eligible} (${w.within24h.rate}%)` : "too early"}
                      </td>
                      <td className="py-1.5 text-right text-gray-700">{duration(w.medianMinutesToFirstCard)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
