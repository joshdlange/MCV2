import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import missionArt from "@/assets/dashboard/mission-hero.webp";
import { ChevronRight, Target } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { pickMission } from "@/lib/dailyMission";
import { useNativeReview } from "@/hooks/useNativeReview";
import type { CollectionStats } from "@shared/schema";
import type { XpProgress } from "@shared/xp";


/**
 * Shares the exact same query key + cache options as XpPowerMeter, so this
 * NEVER triggers an extra network request — it reads the same cached entry.
 */
function useXpSummary() {
  return useQuery<XpProgress>({
    queryKey: ["/api/user/xp-summary"],
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function MissionCard({
  stats,
  isLoading,
}: {
  stats: CollectionStats | undefined;
  isLoading: boolean;
}) {
  const [, setLocation] = useLocation();
  const { data: xp } = useXpSummary();
  const totalLogins = useAppStore((state) => state.currentUser?.totalLogins ?? 0);
  useNativeReview(!isLoading && !!stats);

  if (isLoading) {
    return (
      <div className="cc-panel cc-mission p-4 sm:p-5" data-testid="loading-mission-card" aria-busy="true">
        <div className="animate-pulse">
          <div className="h-4 w-32 bg-white/10 mb-3" />
          <div className="h-7 w-56 bg-white/10 mb-2" />
          <div className="h-3.5 w-full max-w-md bg-white/10" />
        </div>
      </div>
    );
  }

  // Fail silently — never block the dashboard. When the collection is empty,
  // the onboarding banner below already IS the mission.
  if (!stats) return null;

  const mission = pickMission(stats as any, xp, totalLogins);
  if ((stats.totalCards || 0) === 0 && !mission.review) return null;

  return (
    <section className="cc-panel cc-mission cc-enter-rise" style={{ ["--cc-base" as any]: "80ms" }} data-testid="card-mission" aria-labelledby="mission-headline">
      {/* Decorative artwork only — all text and the CTA are live elements. */}
      <div className="cc-mission__art" aria-hidden="true">
        <img src={missionArt} alt="" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
      </div>
      <span className="cc-sweep" aria-hidden="true" />
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 p-4 sm:p-6">
        <div className="flex-1 min-w-0 max-w-2xl">
          <span className="cc-chip mb-2">
            <Target className="w-3.5 h-3.5" strokeWidth={2.5} aria-hidden="true" />
            Today's Mission
          </span>
          <h3
            id="mission-headline"
            className="cc-title uppercase text-white text-[2rem] sm:text-5xl leading-[0.95] drop-shadow-[0_2px_2px_rgba(0,0,0,0.9)]"
            data-testid="text-mission-headline"
          >
            {mission.headline}
            <span className="cc-heading__slash ml-3 align-middle" aria-hidden="true"><i /><i /><i /></span>
          </h3>
          <p className="text-white/85 text-sm sm:text-base leading-snug mt-1.5 max-w-xl drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
            {mission.copy}
          </p>
        </div>
        <div className="shrink-0 flex flex-col items-stretch sm:items-end gap-1.5">
          <button
            type="button"
            onClick={() => setLocation(mission.href ?? "/browse")}
            data-testid="button-mission-cta"
            className="cc-btn cc-btn--primary cc-focus w-full sm:w-auto sm:min-w-[12rem]"
          >
            <span>{mission.cta}</span>
            <ChevronRight className="w-5 h-5" aria-hidden="true" />
          </button>
          <span className="font-bebas text-sm tracking-[0.18em] text-white/60 text-center sm:text-right">
            Earn XP as you build
          </span>
        </div>
      </div>
    </section>
  );
}
