import type { ReactElement } from 'react';
import type { Step } from '@saral/model';

/**
 * Palette/tree descriptor per step type. Property forms are generated from the step's zod schema
 * (`@saral/steps/form`); `ui.action` uses the Builder's five sections in Studio.
 */
export interface StepUi<S extends Step> {
  type: S['type'];
  title: string;
  category: 'UI' | 'Salesforce API' | 'Data' | 'Assertions' | 'Control flow';
  /** Extra words the step palette search matches. */
  keywords?: string[];
  Summary: (props: { step: S }) => ReactElement;
}
