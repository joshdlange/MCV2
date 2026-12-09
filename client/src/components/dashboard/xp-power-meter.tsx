import { useQuery } from "@tanstack/react-query";
import { useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { CollectorProgress } from "@/components/command-center/collector-progress";
import { Info } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { XpProgress } from "@shared/xp";
import { trackDashboardClick, useDashboardViewId } from "@/lib/dashboardAnalytics";

interface XpSummary extends XpProgress {
  breakdown: { badgeXp: number; imageXp: number; cardXp: number; shareXp?: number; totalXp: number };
  recentXpEvents: Array<{
    id: number;
    eventType: string;
    points: number;
    cardId: number | null;
    cardName: string | null;
    createdAt: string;
  }>;
}

function BreakdownRow({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="flex items-center gap-2 text-foreground/80">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
        {label}
      </span>
      <span className="font-semibold tabular-nums text-foreground">{value.toLocaleString()} XP</span>
    </div>
  );
}

/**
 * Collector Progress panel (Command Center style). Gold level shield, real XP
 * progress through the current level, and the existing XP Details popover.
 *
 * - Loads independently of /api/stats (stat panels never wait on it).
 * - Cached: staleTime 60s + gcTime 5m + no window-focus refetch.
 * - Loading state keeps the same footprint so there is no layout shift.
 * - Fails silently (returns null) so it can never break the dashboard.
 * - First session entrance fills the bar from 0; later XP changes animate
 *   from the previous real value. The level-up flourish only fires when the
 *   level returned by the server increases while this panel is mounted.
 */
export function XpPowerMeter() {
  const { data, isLoading, isError } = useQuery<XpSummary>({
    queryKey: ["/api/user/xp-summary"],
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const reduceMotion = useReducedMotion();

  const prevLevel = useRef<number | null>(null);
  const [levelUp, setLevelUp] = useState(false);
  useEffect(() => {
    if (!data) return;
    const before = prevLevel.current;
    prevLevel.current = data.level;
    if (before !== null && data.level > before && !reduceMotion) {
      setLevelUp(true);
      const t = window.setTimeout(() => setLevelUp(false), 1000);
      return () => window.clearTimeout(t);
    }
  }, [data?.level, reduceMotion]);

  if (isError) return null;

  return (
    <CollectorProgress
      xp={data}
      loading={isLoading || !data}
      levelUp={levelUp}
      base="60ms"
      details={() => <XpDetails data={data!} />}
    />
  );
}

function XpDetails({ data }: { data: XpSummary }) {
  const viewId = useDashboardViewId();
  return (
    <Popover onOpenChange={(open) => { if (open) trackDashboardClick(viewId, "xp_details"); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1.5 px-2 py-1.5 min-h-[44px] whitespace-nowrap text-[0.68rem] font-bold uppercase tracking-[0.12em] text-white/75 hover:text-[var(--cc-gold)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white transition-colors"
          data-testid="button-xp-details"
          aria-label="XP details"
        >
          <Info className="w-4 h-4" aria-hidden="true" />
          <span className="hidden min-[400px]:inline md:inline">XP Details</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
          XP Breakdown
        </div>
        <div className="space-y-1.5">
          <BreakdownRow label="Cards" value={data.breakdown.cardXp} color="#ef4444" />
          <BreakdownRow label="Image Contributions" value={data.breakdown.imageXp} color="#10b981" />
          <BreakdownRow label="Super Power XP" value={data.breakdown.badgeXp} color="#a855f7" />
          <BreakdownRow label="Binder Shares" value={data.breakdown.shareXp ?? 0} color="#3b82f6" />
        </div>
        <div className="mt-2 pt-2 border-t border-border flex items-center justify-between text-sm font-bold">
          <span>Total</span>
          <span className="tabular-nums">{data.totalXp.toLocaleString()} XP</span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
