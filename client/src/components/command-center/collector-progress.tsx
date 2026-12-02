import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { CcLaurel, CcSkyline, accentStyle } from "@/components/command-center/primitives";
import { useAmbient, useEntrancePlaying } from "@/components/command-center/entrance";
import type { XpProgress } from "@shared/xp";

/**
 * Gold Collector Progress panel (presentational). Shared by the dashboard
 * (XpPowerMeter, which owns its query, XP Details and level-up detection) and
 * the collector profile (which passes the profile's server XP and never a
 * level-up, so visiting another collector can't trigger a celebration).
 */
export function CollectorProgress({
  xp,
  loading = false,
  levelUp = false,
  details,
  label = "Collector Progress",
  base = "520ms",
  testId,
}: {
  xp: XpProgress | undefined;
  loading?: boolean;
  levelUp?: boolean;
  /** Optional trailing control (dashboard: XP Details popover). */
  details?: (placement: "inline" | "side") => ReactNode;
  label?: string;
  /** Entrance delay for the panel rise. */
  base?: string;
  testId?: string;
}) {
  const playEntrance = useEntrancePlaying();
  const reduceMotion = useReducedMotion();
  const ambientRef = useAmbient<HTMLElement>();
  const ready = !loading && !!xp;
  const remaining = xp ? Math.max(0, xp.xpForNextLevel - xp.xpIntoLevel) : 0;
  const pct = xp ? (xp.isMaxLevel ? 100 : Math.max(0, Math.min(100, xp.progressPct))) : 0;

  return (
    <section
      ref={ambientRef}
      className="cc-panel cc-progress-panel cc-enter-rise px-4 py-3.5 sm:px-6 sm:py-4"
      style={accentStyle("gold", { ["--cc-base" as any]: base })}
      aria-label="Collector progress"
      data-testid={testId ?? (ready ? "card-xp-power-meter" : "loading-xp-power-meter")}
    >
      <CcSkyline />
      <div className="flex items-center gap-2 min-[360px]:gap-3 sm:gap-6">
        {/* Level shield */}
        <div className="relative mx-2 min-[360px]:mx-3 sm:mx-4 shrink-0">
          <CcLaurel side="l" />
          <div className={`cc-shield${levelUp ? " is-levelup" : ""}`}>
            <span className="cc-shield__body" aria-hidden="true" />
            <span className="cc-shield__text">
              <span className="cc-shield__label">Level</span>
              <span className={`cc-shield__num${ready ? "" : " opacity-40"}`} data-testid="text-xp-level">
                {ready ? xp!.level : "–"}
              </span>
            </span>
          </div>
          <CcLaurel side="r" />
        </div>

        <div className="flex-1 min-w-0 flex flex-col md:flex-row md:items-center gap-2 md:gap-6">
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[0.68rem] sm:text-xs font-bold uppercase tracking-[0.1em] sm:tracking-[0.14em] text-white/75 min-w-0 break-words">
                {/* Below 460px only the last word fits beside the XP span ("Progress"). */}
                {label.includes(" ") ? <><span className="max-[459px]:hidden">{label.slice(0, label.lastIndexOf(" "))} </span>{label.slice(label.lastIndexOf(" ") + 1)}</> : label}
              </span>
              {details && <span className="md:hidden -my-1.5 -mr-2">{ready ? details("inline") : null}</span>}
              {!details && ready && !xp!.isMaxLevel && (
                <span className="text-[0.68rem] sm:text-xs font-semibold text-white/55 tabular-nums whitespace-nowrap" data-testid="text-xp-span">
                  {xp!.xpIntoLevel.toLocaleString()} / {xp!.xpForNextLevel.toLocaleString()}
                </span>
              )}
            </div>
            <div
              className="cc-progress"
              role="progressbar"
              aria-label="XP progress to next level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
            >
              {!ready ? (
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
              {!ready ? (
                <>
                  <div className="h-4 w-24 bg-white/10 animate-pulse" />
                  <div className="h-3 w-28 mt-1.5 bg-white/10 animate-pulse" />
                </>
              ) : (
                <>
                  <div className="text-white tabular-nums" data-testid="text-xp-total">
                    <span className="cc-num text-[1.35rem] sm:text-2xl">{xp!.totalXp.toLocaleString()}</span>
                    <span className="text-[0.66rem] font-bold uppercase tracking-[0.12em] text-white/65 ml-1.5">Total XP</span>
                  </div>
                  <div className="text-xs sm:text-[0.8rem] font-bold text-[var(--cc-gold)] tabular-nums mt-1" data-testid="text-xp-remaining">
                    {xp!.isMaxLevel ? "Max level reached" : `${remaining.toLocaleString()} XP to Level ${xp!.level + 1}`}
                  </div>
                </>
              )}
            </div>
            {details && <span className="hidden md:inline-flex">{ready ? details("side") : null}</span>}
          </div>
        </div>
      </div>
    </section>
  );
}
