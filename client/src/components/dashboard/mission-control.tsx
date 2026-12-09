import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useLocation } from "wouter";
import { ChevronRight, Target, Layers, BookOpen, ImagePlus, Heart, Zap } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { pickMission } from "@/lib/dailyMission";
import { useNativeReview } from "@/hooks/useNativeReview";
import { accentStyle, CcHex, type CcAccent } from "@/components/command-center/primitives";
import { trackDashboardClick, trackMissionImpression, useDashboardViewId } from "@/lib/dashboardAnalytics";
import type { CollectionStats } from "@shared/schema";
import type { XpProgress } from "@shared/xp";
import type { MissionVariant } from "@/lib/dailyMission";

/** Per-mission emblem: accent + icon, so the panel changes with the daily rotation. */
const MISSION_LOOK: Record<MissionVariant, { accent: CcAccent; icon: typeof Layers }> = {
  build_your_vault: { accent: "red", icon: Layers },
  show_off_your_pc: { accent: "violet", icon: BookOpen },
  power_the_archive: { accent: "cyan", icon: ImagePlus },
  start_your_wishlist: { accent: "pink", icon: Heart },
  level_up: { accent: "gold", icon: Zap },
};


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
  const { data: xp, isFetched: xpSettled } = useXpSummary();
  const totalLogins = useAppStore((state) => state.currentUser?.totalLogins ?? 0);
  useNativeReview(!isLoading && !!stats);
  const viewId = useDashboardViewId();

  // Same rule as the render below; computed before any early return so the
  // impression effect is unconditional. Sent once per dashboard visit.
  const mission = stats ? pickMission(stats as any, xp, totalLogins) : null;
  const shown = !isLoading && !!mission && ((stats?.totalCards || 0) > 0 || !!mission.review);
  // Wait for XP to settle: it can switch the variant to "Level Up".
  useEffect(() => {
    if (shown && mission && xpSettled) trackMissionImpression(viewId, mission.id);
  }, [shown, mission?.id, viewId, xpSettled]);

  if (isLoading) {
    return (
      <div className="cc-panel cc-panel--quiet cc-mission p-4" data-testid="loading-mission-card" aria-busy="true">
        <div className="animate-pulse flex items-center gap-4">
          <div className="h-14 w-12 bg-white/10 shrink-0" />
          <div className="flex-1">
            <div className="h-3 w-28 bg-white/10 mb-2" />
            <div className="h-5 w-48 bg-white/10 mb-2" />
            <div className="h-3 w-full max-w-md bg-white/10" />
          </div>
        </div>
      </div>
    );
  }

  // Fail silently — never block the dashboard. When the collection is empty,
  // the onboarding banner below already IS the mission.
  if (!stats || !mission || !shown) return null;

  const look = MISSION_LOOK[mission.id];
  const Icon = look.icon;

  return (
    <section
      className="cc-panel cc-panel--quiet cc-mission cc-enter-rise"
      style={accentStyle(look.accent, { ["--cc-base" as any]: "420ms" })}
      data-testid="card-mission"
      data-mission={mission.id}
      aria-labelledby="mission-headline"
    >
      <span className="cc-mission__dots" aria-hidden="true" />
      <div className="relative flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5 p-4 sm:px-5">
        <div className="flex items-start sm:items-center gap-3.5 flex-1 min-w-0">
          {/* Comic emblem: accent starburst behind the mission's icon */}
          <span className="cc-mission__emblem" aria-hidden="true">
            <span className="cc-mission__burst" />
            <CcHex accent={look.accent} size={44}>
              <Icon className="w-5 h-5" strokeWidth={2.4} />
            </CcHex>
          </span>
          <div className="min-w-0 flex-1">
            <span className="cc-mission__kicker">
              <Target className="w-3 h-3" strokeWidth={2.5} aria-hidden="true" />
              Today's Mission
            </span>
            <h3
              id="mission-headline"
              className="cc-mission-title uppercase text-[1.45rem] sm:text-[1.7rem] leading-none mt-1"
              data-testid="text-mission-headline"
            >
              {mission.headline}
            </h3>
            <p className="text-white/75 text-[0.85rem] sm:text-sm leading-snug mt-1 max-w-2xl">
              {mission.copy}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            trackDashboardClick(viewId, "mission_cta", mission.id);
            setLocation(mission.href ?? "/browse");
          }}
          data-testid="button-mission-cta"
          className="cc-btn cc-btn--mission cc-focus shrink-0 w-full sm:w-auto"
        >
          <span>{mission.cta}</span>
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
