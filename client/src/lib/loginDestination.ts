import { Capacitor } from "@capacitor/core";

// Return only fixed routes. Only reconstruct an allowlisted plan choice, never forward an arbitrary query.
export function loginDestination(pathname = window.location.pathname, native = Capacitor.isNativePlatform()) {
  if (pathname === "/roadmap") return "/roadmap";
  if (!native && pathname === "/subscribe") {
    const term =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("interval") : null;
    return term === "annual" || term === "monthly" ? `/subscribe?interval=${term}` : "/subscribe";
  }
  return "/";
}
