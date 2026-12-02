import { createContext, useContext, useEffect, useRef, useState, type RefObject } from "react";

/**
 * Power-up decision. The sequence plays every time a Command Center page
 * (dashboard, collector profile) is MOUNTED, i.e. when a collector navigates to it. Re-renders, background refetches and
 * viewport changes never remount the page, so they never replay it. A short
 * debounce stops a double play if the route tree remounts during start-up.
 */
const REPLAY_DEBOUNCE_MS = 1500;
/** After this, the page switches to "settled" so late-mounting pieces appear instantly. */
export const ENTRANCE_WINDOW_MS = 2600;
const lastPlayedAt = new Map<string, number>();

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function decide(key: string): boolean {
  if (prefersReducedMotion()) return false;
  // Dev preview only (?settled): show the end state for static screenshots.
  if (import.meta.env.DEV && (window as any).__mcvSettledPreview) return false;
  const now = Date.now();
  if (now - (lastPlayedAt.get(key) ?? 0) < REPLAY_DEBOUNCE_MS) return false;
  lastPlayedAt.set(key, now);
  return true;
}

/**
 * Call once at the dashboard root; returns whether the power-up is playing.
 * `ready` should become true once the main data is on screen: the settle
 * timer starts then, so panels that arrive after a slow first fetch still get
 * their entrance (data itself is never held back). Hard cap: MAX_WAIT_MS.
 */
const MAX_WAIT_MS = 6000;
export function useEntranceDecision(ready: boolean, key = "dashboard"): boolean {
  // `key` scopes the debounce per page (e.g. "profile:<username>"), so moving
  // between two Command Center pages quickly still plays each one.
  const [play, setPlay] = useState(() => decide(key));
  useEffect(() => {
    if (!play) return;
    const t = window.setTimeout(() => setPlay(false), ready ? ENTRANCE_WINDOW_MS : MAX_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [play, ready]);
  return play;
}

export const EntranceContext = createContext(false);
export const useEntrancePlaying = () => useContext(EntranceContext);

/**
 * Ambient motion gate: sets data-ambient="on" only while the element is in
 * the viewport AND the tab is visible, so idle loops never run off-screen or
 * in the background. Reduced motion keeps it off.
 */
export function useAmbient<T extends HTMLElement>(): RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || typeof IntersectionObserver === "undefined") return;
    let inView = false;
    const apply = () => {
      const on = inView && document.visibilityState === "visible";
      if (on) el.setAttribute("data-ambient", "on");
      else el.removeAttribute("data-ambient");
    };
    const io = new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting);
      apply();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", apply);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", apply);
      el.removeAttribute("data-ambient");
    };
  }, []);
  return ref;
}
