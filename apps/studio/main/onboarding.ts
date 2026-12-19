import { writeFile } from 'node:fs/promises';
import { OnboardingStateSchema as OnboardingSchema, type OnboardingState } from '@saral/model';
import { readUiSettings } from './recorderWindow';

export interface OnboardingDeps {
  /** `userData/ui-settings.json` (shared with the Recorder split). */
  settingsFile: string;
  /** Recent projects: someone who has opened a project before is not a first-time user. */
  recent: () => Promise<string[]>;
  now?: () => Date;
}

export function createOnboarding(deps: OnboardingDeps) {
  const read = async (): Promise<OnboardingState | null> => {
    const r = OnboardingSchema.safeParse(
      ((await readUiSettings(deps.settingsFile)) as Record<string, unknown>)['onboarding'],
    );
    return r.success ? r.data : null;
  };
  return {
    /** Show the Setup guide at start: never finished or skipped, and no recent projects. */
    async get(): Promise<{ show: boolean; status: OnboardingState['status'] | null }> {
      const state = await read();
      if (state) return { show: false, status: state.status };
      return { show: (await deps.recent()).length === 0, status: null };
    },
    async set(status: unknown): Promise<null> {
      const s = OnboardingSchema.shape.status.parse(status);
      const cur = await readUiSettings(deps.settingsFile);
      const at = (deps.now?.() ?? new Date()).toISOString();
      await writeFile(
        deps.settingsFile,
        JSON.stringify({ ...cur, onboarding: { status: s, at } }, null, 2),
      );
      return null;
    },
  };
}
