import { browserPopupRedirectResolver, type Auth, type PopupRedirectResolver } from "firebase/auth";

/*
 * Google/Apple *web* sign-in (popup) needs Google's helper script (apis.google.com/js/api.js)
 * plus a hidden Firebase iframe. Firebase's default resolver loads that helper proactively on
 * phones and Safari and makes auth start-up wait for it — so if the helper never answers,
 * every collector (even an already signed-in one) is stuck on the loading spinner.
 *
 * This keeps Firebase's own resolver, unchanged, but:
 *  - tells Firebase not to wait for the helper during auth start-up;
 *  - warms the helper in the background on the same browsers Firebase would have
 *    (so the popup still opens straight from the tap, which Safari requires);
 *  - bounds how long a Google/Apple tap waits for it, then shows a clear message.
 * Sessions are still verified exactly as before; nothing here signs anyone in or out.
 * If a future Firebase release changes these internals, we fall back to Firebase's default.
 */

export const HELPER_WAIT_MS = 10_000;

type ResolverInstance = { _initialize(auth: Auth): unknown };
type ResolverClass = new () => ResolverInstance;

const Base = browserPopupRedirectResolver as unknown as ResolverClass;
const proactiveGetter = typeof Base === "function"
  ? Object.getOwnPropertyDescriptor(Base.prototype, "_shouldInitProactively")?.get
  : undefined;
const supported = typeof Base?.prototype?._initialize === "function" && typeof proactiveGetter === "function";

let instance: ResolverInstance | null = null;

function makeDeferredResolver(): PopupRedirectResolver {
  class DeferredPopupRedirectResolver extends Base {
    constructor() {
      super();
      instance = this;
    }
    // Firebase awaits the helper during start-up only when this is true.
    get _shouldInitProactively() {
      return false;
    }
  }
  return DeferredPopupRedirectResolver as unknown as PopupRedirectResolver;
}

/** Resolver to pass to initializeAuth. */
export const popupRedirectResolver: PopupRedirectResolver = supported ? makeDeferredResolver() : browserPopupRedirectResolver;
export const helperIsDeferred = supported;

let authRef: Auth | null = null;
let pending: Promise<void> | null = null;
let ready = false;

function startHelper(): Promise<void> {
  if (ready) return Promise.resolve();
  if (pending) return pending;
  if (!authRef || !instance) return Promise.reject(new Error("Sign-in is still starting. Please try again."));
  const attempt = Promise.resolve(instance._initialize(authRef)).then(
    () => { ready = true; },
    (error) => {
      // Firebase discards its failed attempt, so the next tap can retry from scratch.
      pending = null;
      throw error;
    },
  );
  pending = attempt;
  attempt.catch(() => {});
  return attempt;
}

/**
 * Called once after initializeAuth. Starts the helper in the background on the browsers where
 * Firebase would have loaded it at start-up (phones, Safari, iOS); never on native apps, which
 * sign in through their own Google/Apple SDKs.
 */
export function warmSignInHelper(auth: Auth, isNativeApp: boolean) {
  authRef = auth;
  if (!supported || isNativeApp || !instance) return;
  const shouldWarm = () => { try { return !!proactiveGetter!.call(instance); } catch { return false; } };
  if (!shouldWarm()) return;
  // Start only after the page has finished loading: a helper script added earlier would hold
  // back the browser's load event for as long as Google takes to answer (forever if it never does).
  // A tap before then simply starts it on demand via ensureSignInHelper().
  const warm = () => {
    if (ready || pending) return;
    startHelper().catch((error) => console.warn("[SignInHelper] background load failed:", error?.code ?? error?.message));
  };
  if (document.readyState === "complete") setTimeout(warm, 0);
  else window.addEventListener("load", () => setTimeout(warm, 0), { once: true });
  // If the connection drops and comes back, try again without waiting for a tap.
  window.addEventListener("online", () => {
    if (!ready && !pending) startHelper().catch(() => {});
  });
}

export class SignInHelperUnavailableError extends Error {
  code = "mcv/sign-in-helper-unavailable";
  constructor(providerName: string) {
    super(`${providerName} sign-in is temporarily unavailable. Check your connection and try again, or sign in with email.`);
  }
}

/**
 * Wait (bounded) for the helper before starting a web popup sign-in. Resolves immediately when
 * it is already loaded. Never starts the popup itself, so a helper that arrives after the
 * timeout cannot open an unexpected popup or change the signed-in account.
 */
export async function ensureSignInHelper(providerName: string, timeoutMs = HELPER_WAIT_MS): Promise<void> {
  if (!supported || ready) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SignInHelperUnavailableError(providerName)), timeoutMs);
  });
  try {
    await Promise.race([startHelper(), timeout]);
  } catch (error: any) {
    if (error instanceof SignInHelperUnavailableError) throw error;
    console.warn("[SignInHelper] load failed:", error?.code ?? error?.message);
    throw new SignInHelperUnavailableError(providerName);
  } finally {
    clearTimeout(timer);
  }
}

/** True when the helper is loaded, so a popup can be opened straight from the tap. */
export function signInHelperReady() {
  return !supported || ready;
}
