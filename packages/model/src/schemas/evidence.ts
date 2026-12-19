import { z } from 'zod';

/** When a step takes a screenshot. */
export const ScreenshotModeSchema = z.enum(['never', 'onFailure', 'always', 'beforeAfter']);
export type ScreenshotMode = z.infer<typeof ScreenshotModeSchema>;

/** What a screenshot shows: the visible window, the whole page, or the step's element. */
export const ScreenshotAreaSchema = z.enum(['viewport', 'fullPage', 'element']);
export type ScreenshotArea = z.infer<typeof ScreenshotAreaSchema>;

/** Video or trace per test: never, kept for failed tests, or always. */
export const CaptureModeSchema = z.enum(['off', 'onFailure', 'always']);
export type CaptureMode = z.infer<typeof CaptureModeSchema>;

/**
 * Evidence: what a run keeps besides results. Set on a test, a plan or `saral.project.yaml`;
 * an unset field inherits (see `resolveEvidence`).
 */
export const EvidenceSchema = z.strictObject({
  screenshots: ScreenshotModeSchema.meta({ title: 'Screenshots' }).optional(),
  screenshotArea: ScreenshotAreaSchema.meta({ title: 'Screenshot area' }).optional(),
  video: CaptureModeSchema.meta({ title: 'Video' }).optional(),
  trace: CaptureModeSchema.meta({ title: 'Trace' }).optional(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;
export type EvidenceKey = keyof Evidence;
export const EVIDENCE_KEYS = ['screenshots', 'screenshotArea', 'video', 'trace'] as const;

export interface ResolvedEvidenceValues {
  screenshots: ScreenshotMode;
  screenshotArea: ScreenshotArea;
  video: CaptureMode;
  trace: CaptureMode;
}

export const EVIDENCE_DEFAULTS: ResolvedEvidenceValues = {
  screenshots: 'onFailure',
  screenshotArea: 'viewport',
  video: 'off',
  trace: 'onFailure',
};

/** Where an Evidence value came from. */
export type EvidenceSource = 'run' | 'test' | 'plan' | 'project' | 'default';

export type ResolvedEvidence = {
  [K in EvidenceKey]: { value: ResolvedEvidenceValues[K]; source: EvidenceSource };
};

export interface EvidenceLayers {
  /** Run options (this run only). */
  run?: Evidence | undefined;
  test?: Evidence | undefined;
  plan?: Evidence | undefined;
  project?: Evidence | undefined;
}

const ORDER = ['run', 'test', 'plan', 'project'] as const;

/** The nearest setting wins: run options, test, plan, project, then the defaults. */
export function resolveEvidence(layers: EvidenceLayers): ResolvedEvidence {
  const pick = <K extends EvidenceKey>(
    key: K,
  ): { value: ResolvedEvidenceValues[K]; source: EvidenceSource } => {
    for (const source of ORDER) {
      const v = layers[source]?.[key];
      if (v !== undefined) return { value: v as ResolvedEvidenceValues[K], source };
    }
    return { value: EVIDENCE_DEFAULTS[key], source: 'default' };
  };
  return {
    screenshots: pick('screenshots'),
    screenshotArea: pick('screenshotArea'),
    video: pick('video'),
    trace: pick('trace'),
  };
}

/** The values of a resolved Evidence, without sources. */
export function evidenceValues(r: ResolvedEvidence): ResolvedEvidenceValues {
  return {
    screenshots: r.screenshots.value,
    screenshotArea: r.screenshotArea.value,
    video: r.video.value,
    trace: r.trace.value,
  };
}

/** UI labels of Evidence values. */
export const EVIDENCE_VALUE_LABEL: Record<string, string> = {
  never: 'Never',
  onFailure: 'On failure',
  always: 'Always',
  beforeAfter: 'Before & after',
  viewport: 'Visible window',
  fullPage: 'Full page',
  element: 'Element',
  off: 'Off',
};

/** UI labels of Evidence sources. */
export const EVIDENCE_SOURCE_LABEL: Record<EvidenceSource, string> = {
  run: 'run options',
  test: 'test',
  plan: 'plan',
  project: 'project',
  default: 'default',
};

/** An Evidence without unset fields, or undefined when nothing is set (keeps YAML clean). */
export function cleanEvidence(e: Evidence | undefined): Evidence | undefined {
  if (!e) return undefined;
  const out: Evidence = {};
  for (const k of EVIDENCE_KEYS) if (e[k] !== undefined) (out as Record<string, unknown>)[k] = e[k];
  return Object.keys(out).length ? out : undefined;
}
