/** Device-local milestone tracking. Nothing here asserts that a review was shown or submitted. */
export const REVIEW_STATE_KEY = "mcv:native-review:device:v2";
export const REVIEW_COOLDOWN_MS = 120 * 24 * 60 * 60 * 1000;
type Store = Pick<Storage, "getItem" | "setItem">;
export interface ReviewState {
  firstAppOpenAt: number;
  authenticatedSessionCount: number;
  lastSessionId: string;
  lastReviewPromptRequestedAt: number | null;
  // Only a rejected plugin call can opt into one delayed retry. Old claims
  // have no result information and remain permanently suppressed.
  failedReviewUserId?: number;
  reviewMilestoneAwarded: boolean;
  milestoneAwardedUserIds?: number[];
}
export function readReviewState(storage: Store): ReviewState | null {
  const raw = storage.getItem(REVIEW_STATE_KEY);
  if (!raw) return null;
  const state = JSON.parse(raw);
  if (!Number.isSafeInteger(state.authenticatedSessionCount) || state.authenticatedSessionCount < 1 ||
      typeof state.lastSessionId !== "string" || !Number.isFinite(state.firstAppOpenAt) ||
      (state.lastReviewPromptRequestedAt !== null && !Number.isFinite(state.lastReviewPromptRequestedAt)))
    throw new Error("Invalid review state");
  return state;
}
export function recordAuthenticatedSession(storage: Store, sessionId: string, now = Date.now()): ReviewState | null {
  try {
    const prior = readReviewState(storage);
    if (prior?.lastSessionId === sessionId) return prior;
    const state: ReviewState = {
      firstAppOpenAt: prior?.firstAppOpenAt ?? now,
      authenticatedSessionCount: (prior?.authenticatedSessionCount ?? 0) + 1,
      lastSessionId: sessionId,
      lastReviewPromptRequestedAt: prior?.lastReviewPromptRequestedAt ?? null,
      reviewMilestoneAwarded: prior?.reviewMilestoneAwarded ?? false,
      milestoneAwardedUserIds: prior?.milestoneAwardedUserIds ?? [],
    };
    storage.setItem(REVIEW_STATE_KEY, JSON.stringify(state));
    return state;
  } catch { return null; }
}

export async function awardSessionMilestone(options: {
  userId: number; storage: Store; award: (count: number) => Promise<boolean>;
}): Promise<void> {
  try {
    const state = readReviewState(options.storage);
    if (!state || state.authenticatedSessionCount < 4 ||
        state.milestoneAwardedUserIds?.includes(options.userId)) return;
    if (!await options.award(state.authenticatedSessionCount)) return;
    const latest = readReviewState(options.storage);
    if (!latest) return;
    latest.reviewMilestoneAwarded = true;
    latest.milestoneAwardedUserIds = [...new Set([...(latest.milestoneAwardedUserIds ?? []), options.userId])];
    options.storage.setItem(REVIEW_STATE_KEY, JSON.stringify(latest));
  } catch { /* Retry on a later normal app visit; never block the app or review opportunity. */ }
}

export function isEngagedCollector(loginDays: number, cards: number) {
  return Number.isInteger(loginDays) && loginDays >= 3 && Number.isInteger(cards) && cards >= 10;
}

export function reviewOpportunity(storage: Store, userId: number, now = Date.now()) {
  const state = readReviewState(storage);
  if (!state || state.authenticatedSessionCount < 4) return null;
  const previous = state.lastReviewPromptRequestedAt;
  if (storage.getItem(`mcv:native-review:fourth-launch:${userId}`)) return 'suppressed';
  if (previous === null) return state;
  return state.failedReviewUserId === userId && now - previous >= REVIEW_COOLDOWN_MS ? state : 'suppressed';
}

// Only run after a quiet interval. If a dialog was in the way, wait for a
// fresh quiet interval instead of racing the dialog as it closes.
export function scheduleReview(quiet: () => boolean, invoke: () => void, blocked: () => void) {
  let elapsed = 0;
  let clearSeconds = 0;
  const timer = setInterval(() => {
    elapsed++;
    clearSeconds = quiet() ? clearSeconds + 1 : 0;
    if (clearSeconds >= 3) {
      clearInterval(timer);
      invoke();
    } else if (elapsed >= 30) {
      clearInterval(timer);
      blocked();
    }
  }, 1000);
  return () => clearInterval(timer);
}

export async function requestMilestoneReview(options: {
  userId: number; native: boolean; available: boolean; storage: Store;
  request: () => Promise<void>; now?: number;
}): Promise<"skipped" | "requested" | "failed"> {
  if (!options.native || !options.available) return "skipped";
  const now = options.now ?? Date.now();
  let retry: boolean;
  try {
    const state = reviewOpportunity(options.storage, options.userId, now);
    if (!state || state === 'suppressed') return 'skipped';
    retry = state.lastReviewPromptRequestedAt !== null;
    state.lastReviewPromptRequestedAt = now;
    delete state.failedReviewUserId;
    options.storage.setItem(REVIEW_STATE_KEY, JSON.stringify(state));
  } catch { return 'skipped'; }
  try {
    await options.request();
    return 'requested';
  } catch {
    if (!retry) {
      try {
        const latest = readReviewState(options.storage);
        if (latest?.lastReviewPromptRequestedAt === now) {
          latest.failedReviewUserId = options.userId;
          options.storage.setItem(REVIEW_STATE_KEY, JSON.stringify(latest));
        }
      } catch { /* Unknown state: keep the original claim. */ }
    }
    return 'failed';
  }
}
