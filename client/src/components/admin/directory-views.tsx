import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import {
  SUBSCRIPTION_STATUSES,
  SubscriptionStatusBadge,
  matchesSubscriptionFilter,
  type SubscriptionCustomerFilter,
} from "./subscription-truth-presentation";
import type { AdminUser } from "@/pages/admin/users";

const views = { all: "All users", billing: "Subscriptions", followed: "Most followed", audit: "iOS audit" };
type View = keyof typeof views;
const filters: Record<string, string> = {
  all: "All billing states",
  paying_including_scheduled: "Paying (includes scheduled)",
  ...Object.fromEntries(
    Object.entries(SUBSCRIPTION_STATUSES).map(([k, v]) => [
      k,
      k === "paying" ? "Paying (renewing)" : v.label,
    ]),
  ),
};
type AuditRow = { userId: number; rcProduct?: string; expiresDate?: string | null; fixed: boolean };
type Audit = { scanned: number; affected: number; errors: number; autoFixed: boolean; users: AuditRow[] };
type Ranking = { topFollowed: Array<{ id: number; followers: number }> };
export function useDirectoryView() {
  const params = new URLSearchParams(window.location.search);
  const initial = params.get("view") || "all";
  const status = params.get("status") || "all";
  const [view, setView] = useState<View>(Object.hasOwn(views, initial) ? (initial as View) : "all");
  const [filter, setFilter] = useState<SubscriptionCustomerFilter>(
    Object.hasOwn(filters, status) ? (status as SubscriptionCustomerFilter) : "all",
  );
  const [audit, setAudit] = useState<Audit>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(false);
  const qc = useQueryClient();
  const follows = useQuery<Ranking>({
    queryKey: ["/api/admin/feed/follows"],
    enabled: view === "followed",
    staleTime: 0,
    queryFn: async () => (await apiRequest("GET", "/api/admin/feed/follows")).json(),
  });
  async function runAudit(fix: boolean) {
    if (
      running ||
      (fix &&
        !window.confirm(
          "Recheck all eligible accounts and upgrade every verified mismatch? This affects all matches, not just visible search results.",
        ))
    )
      return;
    setRunning(true);
    setError(false);
    setAudit(undefined);
    try {
      const result: Audit = await (await apiRequest("GET", `/api/admin/rc-audit?fix=${fix}`)).json();
      setAudit(result);
      if (fix)
        await Promise.all(
          ["/api/admin/users", "/api/admin/subscription-truth", "/api/admin/stats"].map((key) =>
            qc.invalidateQueries({ queryKey: [key] }),
          ),
        );
    } catch {
      setError(true);
    } finally {
      setRunning(false);
    }
  }
  const ranks = new Map(
    follows.data?.topFollowed.map((r, i) => [r.id, { rank: i + 1, followers: r.followers }]),
  );
  const affected = new Map(audit?.users.map((r) => [r.userId, r]));
  const matches = (user: AdminUser) => {
    if (view === "billing") return !!user.billing && matchesSubscriptionFilter(user.billing.status, filter);
    if (view === "followed") return ranks.has(user.id);
    if (view === "audit") return affected.has(user.id);
    return true;
  };
  const ready = view === "followed" ? !!follows.data && !follows.isError : view === "audit" ? !!audit : true;
  return {
    view,
    setView,
    filter,
    setFilter,
    ready,
    matches,
    ranks,
    affected,
    follows,
    audit,
    runAudit,
    running,
    error,
  };
}
type Directory = ReturnType<typeof useDirectoryView>;
export function DirectoryViews({ directory: d, reset }: { directory: Directory; reset: () => void }) {
  return (
    <div className="space-y-3">
      <nav
        aria-label="User views"
        className="grid grid-cols-2 sm:flex gap-1 rounded-lg bg-gray-100 p-1 sm:w-fit"
      >
        {Object.entries(views).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={d.view === key}
            className={`px-2 sm:px-4 py-2 rounded-md text-sm font-semibold ${key === d.view ? "bg-white shadow-sm text-gray-950" : "text-gray-600 hover:text-gray-900"}`}
            onClick={() => {
              d.setView(key as View);
              d.setFilter("all");
              reset();
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {d.view === "billing" && (
        <div className="flex flex-wrap items-center gap-3">
          <select
            className="rounded-md border bg-white h-10 px-2 text-sm max-w-full"
            aria-label="Filter customers by billing state"
            value={d.filter}
            onChange={(e) => d.setFilter(e.target.value as SubscriptionCustomerFilter)}
          >
            {Object.entries(filters).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
          <p className="text-xs text-gray-600 max-w-lg">
            Billing state and feature access are separate. Apple manages its own payment retries.
          </p>
        </div>
      )}
      {d.view === "followed" &&
        (d.follows.isError ? (
          <button className="underline text-red-700" onClick={() => void d.follows.refetch()}>
            Could not load followers. Retry
          </button>
        ) : (
          <p className="text-sm text-gray-600">
            {d.ready ? "Top 10 collectors by follower count." : "Loading follower counts…"}
          </p>
        ))}
      {d.view === "audit" && (
        <section className="rounded-lg border p-4 space-y-3 text-sm bg-white">
          <div className="flex flex-wrap justify-between gap-3 items-center">
            <div>
              <h2 className="font-semibold">RevenueCat · iOS subscription health</h2>
              <p className="text-gray-600">
                Check for active Apple subscribers who still have Side Kick access.
              </p>
            </div>
            <Button disabled={d.running} variant="outline" onClick={() => d.runAudit(false)}>
              {d.running ? "Checking…" : "Run audit"}
            </Button>
          </div>
          {d.error && (
            <p role="alert" className="text-red-700">
              Audit failed. Run it again to check the current status.
            </p>
          )}
          {d.audit && (
            <>
              <p role="status">
                {d.audit.scanned} checked · {d.audit.affected} affected ·{" "}
                {d.audit.users.filter((r) => r.fixed).length} fixed this run
              </p>
              {d.audit.errors > 0 && (
                <p className="text-red-700">{d.audit.errors} lookups failed. Results may be incomplete.</p>
              )}
              {d.audit.affected > 0 && !d.audit.autoFixed && (
                <Button disabled={d.running} onClick={() => d.runAudit(true)}>
                  Fix all ({d.audit.affected})
                </Button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
export function DirectorySummary({ directory: d, user: u }: { directory: Directory; user: AdminUser }) {
  const b = u.billing;
  const rank = d.ranks.get(u.id);
  const audit = d.affected.get(u.id);
  if (d.view === "billing" && b)
    return (
      <div className="mt-2 space-y-1 text-xs text-gray-600">
        <SubscriptionStatusBadge status={b.status} />
        <p className="capitalize">
          {b.provider} · {b.interval || "Interval unverified"}
        </p>
        {b.pendingAnnual && <p>Annual scheduled {new Date(b.pendingAnnual * 1000).toLocaleDateString()}</p>}
        {b.recoveryEndsAt && <p>Recovery ends by {new Date(b.recoveryEndsAt).toLocaleString()}</p>}
        <p>
          {b.reason || "No reason supplied"} ·{" "}
          {b.changedAt ? new Date(b.changedAt).toLocaleString() : "Time not recorded"}
        </p>
      </div>
    );
  if (d.view === "followed" && rank)
    return (
      <p className="text-sm text-blue-700 mt-1">
        #{rank.rank} · {rank.followers} followers
      </p>
    );
  if (d.view === "audit" && audit)
    return (
      <div className="text-sm mt-2">
        <strong className={audit.fixed ? "text-green-700" : "text-amber-800"}>
          {audit.fixed ? "Fixed" : "Needs fix"}
        </strong>{" "}
        · {audit.rcProduct || "Unknown product"}
        <p className="text-xs text-gray-600">
          {audit.expiresDate
            ? `Expires ${new Date(audit.expiresDate).toLocaleString()}`
            : "No expiry recorded"}
        </p>
      </div>
    );
  return null;
}
