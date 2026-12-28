import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { InAppReview } from "@capacitor-community/in-app-review";
import { useAppStore } from "@/lib/store";
import { awardSessionMilestone, requestMilestoneReview, reviewOpportunity, isEngagedCollector, scheduleReview } from "@/lib/nativeReview";
import { apiRequest } from "@/lib/queryClient";
import "@/lib/reviewPromptDev";
import { trackNativeReview, useDashboardViewId } from "@/lib/dashboardAnalytics";
import type { ReviewStage } from "@shared/nativeReviewEvents";

/** Only mounted on the dashboard, never during camera, checkout or sign-in. */
export function useNativeReview(ready: boolean, cards: number) {
  const viewId = useDashboardViewId();
  const loginDays = useAppStore(state => state.currentUser?.totalLogins ?? 0);
  const engaged = isEngagedCollector(loginDays, cards);
  const userId = useAppStore(state => state.currentUser?.id);
  const onboarded = useAppStore(state => state.currentUser?.onboardingComplete);
  useEffect(() => {
    if (!ready || !userId || !onboarded) return;
    try {
      void awardSessionMilestone({
        userId, storage: window.localStorage,
        award: async sessionCount => {
          const response = await apiRequest("POST", "/api/badges/returning-collector-milestone", { sessionCount });
          return (await response.json()).awarded === true;
        },
      });
    } catch { /* Optional achievement must not affect dashboard loading. */ }
  }, [ready, userId, onboarded]);
  useEffect(() => {
    if (!ready || !userId || !onboarded || !engaged || !Capacitor.isNativePlatform()) return;
    const report = (stage: ReviewStage) => {
      if (useAppStore.getState().currentUser?.id === userId) trackNativeReview(viewId, stage);
    };
    try {
      const storage = window.localStorage;
      const opportunity = reviewOpportunity(storage, userId);
      if (!opportunity) return;
      report('engaged');
      if (!Capacitor.isPluginAvailable('InAppReview')) return report('unavailable');
      if (opportunity === 'suppressed') return report('suppressed');
      report('eligible');
      return scheduleReview(
        () => document.visibilityState === 'visible' && !document.querySelector(
          '[role="dialog"], [role="alertdialog"], [aria-modal="true"], input:focus, textarea:focus, [contenteditable="true"]:focus'
        ),
        () => {
          if (useAppStore.getState().currentUser?.id !== userId) return;
          void requestMilestoneReview({
            userId, storage, native: Capacitor.isNativePlatform(),
            available: Capacitor.isPluginAvailable('InAppReview'),
            request: () => {
              report('attempt');
              return InAppReview.requestReview();
            },
          }).then(result => {
            if (result === 'requested') report('resolved');
            if (result === 'failed') report('failed');
          });
        },
        () => report('blocked'),
      );
    } catch { /* No prompt without durable device storage. */ }
  }, [ready, userId, onboarded, engaged, viewId]);
}
