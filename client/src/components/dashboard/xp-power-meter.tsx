import { useQuery } from "@tanstack/react-query";
import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { CcLaurel, CcSkyline, accentStyle } from "@/components/command-center/primitives";
import { useAmbient, useEntrancePlaying } from "@/components/command-center/entrance";
import { Info } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { XpProgress } from "@shared/xp";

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
  const playEntrance = useEntrancePlaying();
  const reduceMotion = useReducedMotion();
  const ambientRef = useAmbient<HTMLElement>();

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

  const loading = isLoading || !data;
  const remaining = data ? Math.max(0, data.xpForNextLevel - data.xpIntoLevel) : 0;
  const pct = data ? (data.isMaxLevel ? 100 : Math.max(0, Math.min(100, data.progressPct))) : 0;

  return (
    <section
      ref={ambientRef}
      className="cc-panel cc-progress-panel cc-enter-rise px-4 py-3.5 sm:px-6 sm:py-4"
      style={accentStyle("gold", { ["--cc-base" as any]: "520ms" })}
      aria-label="Collector progress"
      data-testid={loading ? "loading-xp-power-meter" : "card-xp-power-meter"}
    >
      <CcSkyline />
      <div className="flex items-center gap-3 sm:gap-6">
        {/* Level shield */}
        <div className="relative mx-3 sm:mx-4 shrink-0">
          <CcLaurel side="l" />
          <div className={`cc-shield${levelUp ? " is-levelup" : ""}`}>
            <span className="cc-shield__body" aria-hidden="true" />
            <span className="cc-shield__text">
              <span className="cc-shield__label">Level</span>
              <span className={`cc-shield__num${loading ? " opacity-40" : ""}`} data-testid="text-xp-level">
                {loading ? "–" : data!.level}
              </span>
            </span>
          </div>
          <CcLaurel side="r" />
        </div>

        <div className="flex-1 min-w-0 flex flex-col md:flex-row md:items-center gap-2 md:gap-6">
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[0.68rem] sm:text-xs font-bold uppercase tracking-[0.14em] text-white/75 whitespace-nowrap">Collector Progress</span>
              <span className="md:hidden -my-1.5 -mr-2">{loading ? null : <XpDetails data={data!} />}</span>
            </div>
            <div
              className="cc-progress"
              role="progressbar"
              aria-label="XP progress to next level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
            >
              {loading ? (
                <div className="h-full w-1/3 bg-white/10 animate-pulse" />
              ) : (
                <motion.div
                  className="cc-progress__fill"
                  initial={playEntrance && !reduceMotion ? { width: 0 } : false}
                  animate={{ width: `${pct}%` }}
                  transition={reduceMotion ? { duration: 0 } : { duration: playEntrance ? 1.05 : 0.6, delay: playEntrance ? 0.55 : 0, ease: [0.25, 0.8, 0.3, 1] }}
                  data-testid="bar-xp-progress"
                >
                  <span className="cc-progress__glint" aria-hidden="true" />
                </motion.div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between md:justify-end gap-4 shrink-0">
            <div className="leading-tight md:border-l md:border-[rgba(251,191,36,0.35)] md:pl-5">
              {loading ? (
                <>
                  <div className="h-4 w-24 bg-white/10 animate-pulse" />
                  <div className="h-3 w-28 mt-1.5 bg-white/10 animate-pulse" />
                </>
              ) : (
                <>
                  <div className="text-white tabular-nums" data-testid="text-xp-total">
                    <span className="cc-num text-[1.35rem] sm:text-2xl">{data!.totalXp.toLocaleString()}</span>
                    <span className="text-[0.66rem] font-bold uppercase tracking-[0.12em] text-white/65 ml-1.5">Total XP</span>
                  </div>
                  <div className="text-xs sm:text-[0.8rem] font-bold text-[var(--cc-gold)] tabular-nums mt-1" data-testid="text-xp-remaining">
                    {data!.isMaxLevel ? "Max level reached" : `${remaining.toLocaleString()} XP to Level ${data!.level + 1}`}
                  </div>
                </>
              )}
            </div>
            <span className="hidden md:inline-flex">
              {loading ? (
                <span className="flex items-center gap-1 text-[11px] font-semibold text-white/20" aria-hidden="true">
                  <Info className="w-3.5 h-3.5" /> XP DETAILS
                </span>
              ) : (
                <XpDetails data={data!} />
              )}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function XpDetails({ data }: { data: XpSummary }) {
  return (
    <Popover>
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
