// The native APIs do not report impressions, clicks, star counts or submissions.
export const reviewStages = ['engaged','unavailable','suppressed','eligible','blocked','attempt','resolved','failed'] as const;
export type ReviewStage = typeof reviewStages[number];
