import { createContext, useContext, useState } from "react";

const SESSION_KEY = "mcv.dashboard.poweredUp";

// Decided once per JS session (and remembered in sessionStorage so a reload
// inside the same tab session also stays settled). Re-renders, refetches,
// viewport changes and app resumes never flip it back to "play".
let decided: boolean | null = null;

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function decideOnce(): boolean {
  if (decided !== null) return false; // already used this session
  let alreadyPlayed = false;
  try {
    alreadyPlayed = sessionStorage.getItem(SESSION_KEY) === "1";
    sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    // storage unavailable: fall back to the in-memory flag only
  }
  decided = !alreadyPlayed && !prefersReducedMotion();
  return decided;
}

/** Call once at the dashboard root; returns whether the power-up plays. */
export function useEntranceDecision(): boolean {
  const [play] = useState(decideOnce);
  return play;
}

export const EntranceContext = createContext(false);
export const useEntrancePlaying = () => useContext(EntranceContext);
