import { useQuery } from "@tanstack/react-query";
import { StatsDashboard } from "@/components/dashboard/stats-dashboard";
import { RecentCards } from "@/components/dashboard/recent-cards";
import { QuickSearch } from "@/components/dashboard/quick-search";
import { TrendingCards } from "@/components/dashboard/trending-cards";
import { EntranceContext, useEntranceDecision } from "@/components/command-center/entrance";
import { useAppStore } from "@/lib/store";
import type { XpProgress } from "@shared/xp";
import heroMark from "@/assets/dashboard/mcv-hero-mark.webp";
import "@/styles/command-center.css";

export default function Dashboard() {
  const { currentUser } = useAppStore();
  const playEntrance = useEntranceDecision();

  // Same key + cache options as XpPowerMeter — reads the shared cache entry,
  // never fires an extra request. Fails gracefully to the generic subline.
  const { data: xp } = useQuery<XpProgress>({
    queryKey: ["/api/user/xp-summary"],
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const firstName = currentUser?.name?.trim().split(/\s+/)[0];
  const xpRemaining = xp ? Math.max(0, xp.xpForNextLevel - xp.xpIntoLevel) : 0;
  const subline =
    xp && !xp.isMaxLevel
      ? `You're ${xpRemaining.toLocaleString()} XP from Level ${xp.level + 1}. Keep building your vault.`
      : xp?.isMaxLevel
        ? "Max level reached. Keep building your vault."
        : "Keep building your Marvel card vault.";

  return (
    <EntranceContext.Provider value={playEntrance}>
      <div className="cc-root min-h-screen" data-entrance={playEntrance ? "play" : "settled"} data-testid="dashboard-command-center">
        <img src={heroMark} alt="" aria-hidden="true" className="cc-watermark" decoding="async" />

        {/* Welcome */}
        <header className="cc-enter-fade px-4 sm:px-6 pt-4 sm:pt-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="min-w-0 flex items-stretch gap-3">
              <span className="w-1 shrink-0 bg-[var(--cc-red)] -skew-x-12 shadow-[0_0_8px_rgba(239,43,43,0.7)]" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="cc-title text-[1.85rem] sm:text-4xl leading-none text-white truncate" data-testid="text-welcome-heading">
                  {firstName ? `WELCOME BACK, ${firstName.toUpperCase()}.` : "WELCOME BACK."}
                </h2>
                <p className="text-sm text-white/70 mt-1" data-testid="text-welcome-subline">
                  {subline}
                </p>
              </div>
            </div>

            <div className="w-full md:w-[26rem] shrink-0">
              <QuickSearch variant="command" />
            </div>
          </div>
        </header>

        {/* Dashboard Content */}
        <div className="px-4 sm:px-6 pt-4 pb-8 space-y-6">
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
  );
}
