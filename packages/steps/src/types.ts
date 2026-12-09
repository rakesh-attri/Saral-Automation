import type { ReactElement } from 'react';
import type { Step } from '@saral/model';

/** Minimal palette/tree descriptor per step type; the full property panels arrive with the Builder (M6). */
export interface StepUi<S extends Step> {
  type: S['type'];
  title: string;
  category: 'UI' | 'Salesforce API' | 'Data' | 'Assertions' | 'Control flow';
  /** Extra words the step palette search matches. */
  keywords?: string[];
  Summary: (props: { step: S }) => ReactElement;
}
