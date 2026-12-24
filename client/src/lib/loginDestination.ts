import { Capacitor } from "@capacitor/core";

// Return only fixed routes. Never forward a URL, query parameter or fragment.
export function loginDestination(pathname = window.location.pathname, native = Capacitor.isNativePlatform()) {
  if (pathname === "/roadmap") return "/roadmap";
  if (!native && pathname === "/subscribe") return "/subscribe";
  return "/";
}
