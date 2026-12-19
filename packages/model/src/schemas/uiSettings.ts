import { z } from 'zod';

/**
 * Studio `userData/ui-settings.json` `onboarding` (M12a-4): the Setup guide was finished or
 * skipped, and when. Missing or invalid means the guide was never closed.
 */
export const OnboardingStateSchema = z.object({
  status: z.enum(['done', 'skipped']),
  at: z.string(),
});
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;
