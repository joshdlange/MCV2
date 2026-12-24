import { voteEnd } from "@shared/holiday";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { StatsDashboard } from "@/components/dashboard/stats-dashboard";
import { RecentCards } from "@/components/dashboard/recent-cards";
import { QuickSearch } from "@/components/dashboard/quick-search";
import { TrendingCards } from "@/components/dashboard/trending-cards";
import { EntranceContext, useEntranceDecision } from "@/components/command-center/entrance";
import { useAppStore } from "@/lib/store";
import { DashboardViewContext, newDashboardViewId, trackDashboardView } from "@/lib/dashboardAnalytics";
import type { XpProgress } from "@shared/xp";
import heroMark from "@/assets/dashboard/mcv-hero-mark.webp";
import "@/styles/command-center.css";

// True once /api/stats has data in the cache. Subscribes to the cache only;
// it never starts a fetch of its own.
function useStatsReady() {
  const qc = useQueryClient();
  return useSyncExternalStore(
    (cb) => qc.getQueryCache().subscribe(cb),
    () => qc.getQueryState(["/api/stats"])?.data !== undefined,
  );
}

export default function Dashboard() {
  const { currentUser } = useAppStore();
  const playEntrance = useEntranceDecision(useStatsReady());
  // One id per dashboard visit; stable across rerenders so the view is counted once.
  const [viewId] = useState(newDashboardViewId);
  useEffect(() => { trackDashboardView(viewId); }, [viewId]);

  // Same key + cache options as XpPowerMeter — reads the shared cache entry,
  // never fires an extra request. Fails gracefully to the generic subline.
  const { data: xp } = useQuery<XpProgress>({
    queryKey: ["/api/user/xp-summary"],
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  // An auto-generated display name (the email's local part) is not a name the
  // collector chose, so prefer their username in that case.
  const rawName = currentUser?.name?.trim() || "";
  const emailPrefix = currentUser?.email?.split("@")[0]?.trim().toLowerCase() || "";
  const autoName = !rawName || rawName.includes("@") || (!!emailPrefix && rawName.toLowerCase() === emailPrefix);
  const firstName = autoName ? (currentUser?.username?.trim() || "") : rawName.split(/\s+/)[0];
  // totalLogins counts days with a login, so <= 1 means the collector's first day.
  const greeting = (currentUser?.totalLogins ?? 0) <= 1 ? "WELCOME" : "WELCOME BACK";
  const xpRemaining = xp ? Math.max(0, xp.xpForNextLevel - xp.xpIntoLevel) : 0;
  const subline =
    xp && !xp.isMaxLevel
      ? `You're ${xpRemaining.toLocaleString()} XP from Level ${xp.level + 1}. Keep building your vault.`
      : xp?.isMaxLevel
        ? "Max level reached. Keep building your vault."
        : "Keep building your Marvel card vault.";

  return (
    <DashboardViewContext.Provider value={viewId}>
    <EntranceContext.Provider value={playEntrance}>
      <div className="cc-root cc-dash min-h-screen" data-entrance={playEntrance ? "play" : "settled"} data-testid="dashboard-command-center">
        <img src={heroMark} alt="" aria-hidden="true" className="cc-watermark" decoding="async" />

        {/* Welcome */}
        <header className="cc-enter-fade px-4 sm:px-6 pt-4 sm:pt-6">
          <div className="cc-welcome">
            <div className="min-w-0 flex items-stretch gap-3">
              <span className="w-[3px] shrink-0 bg-[var(--cc-red)] -skew-x-12" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="cc-title text-[1.9rem] sm:text-[2.4rem] leading-none text-white break-words" data-testid="text-welcome-heading">
                  {firstName ? `${greeting}, ${firstName.toUpperCase()}.` : `${greeting}.`}
                </h2>
                <p className="font-roboto text-[0.95rem] text-white/75 mt-1" data-testid="text-welcome-subline">
                  {subline}
                </p>
              </div>
            </div>

            <div className="cc-welcome__search">
              <QuickSearch variant="command" />
            </div>
          </div>
        </header>
        {Date.now() < voteEnd && <a href="/roadmap" className="relative block mx-4 sm:mx-6 mt-4 rounded-lg border border-red-600/60 bg-red-950/50 px-4 py-3 text-white font-semibold">Help shape MCV in 2027 <span className="text-amber-300">· Vote by January 7 →</span></a>}

        {/* Dashboard Content */}
        <div className="px-4 sm:px-6 pt-4 pb-8 space-y-7">
          <StatsDashboard />

          <section className="scroll-mt-[calc(10rem_+_var(--safe-area-top))] lg:scroll-mt-24" id="trending-cards">
            <TrendingCards />
          </section>

          <section>
            <RecentCards />
          </section>
        </div>
      </div>
    </EntranceContext.Provider>
    </DashboardViewContext.Provider>
  );
}
