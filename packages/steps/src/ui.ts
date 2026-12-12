/** Step UI descriptors (React); kept out of the main entry so Node runners don't load React. */
import type { Step } from '@saral/model';
import type { StepUi } from './types';
import { ui as uiConnectUi } from './ui-connect/ui';
import { ui as uiNavigateUi } from './ui-navigate/ui';
import { ui as uiPageContextUi } from './ui-page-context/ui';
import { ui as uiActionUi } from './ui-action/ui';
import { ui as sfCreateUi } from './sf-create/ui';
import { ui as sfQueryUi } from './sf-query/ui';
import { ui as sfDeleteUi } from './sf-delete/ui';
import { ui as setValuesUi } from './set-values/ui';
import { ui as assertUi } from './assert/ui';
import { ui as groupUi } from './group/ui';
import { ui as sleepUi } from './sleep/ui';
import { ui as uiDialogUi } from './ui-dialog/ui';
import { ui as uiCloseTabsUi } from './ui-close-tabs/ui';
import { ui as uiWindowUi } from './ui-window/ui';
import { ui as uiPageMessageUi } from './ui-page-message/ui';
import { ui as waitUntilUi } from './wait-until/ui';

export type { StepUi } from './types';
export {
  uiConnectUi,
  uiNavigateUi,
  uiPageContextUi,
  uiActionUi,
  sfCreateUi,
  sfQueryUi,
  sfDeleteUi,
  setValuesUi,
  assertUi,
  groupUi,
  sleepUi,
  uiDialogUi,
  waitUntilUi,
  uiPageMessageUi,
  uiWindowUi,
  uiCloseTabsUi,
};

/** Every step type the step palette offers, in palette order. */
export const stepUis: readonly StepUi<Step>[] = [
  uiConnectUi,
  uiNavigateUi,
  uiPageContextUi,
  uiActionUi,
  uiDialogUi,
  sfCreateUi,
  sfQueryUi,
  sfDeleteUi,
  setValuesUi,
  assertUi,
  groupUi,
  sleepUi,
  waitUntilUi,
  uiPageMessageUi,
  uiWindowUi,
  uiCloseTabsUi,
  // Cast: each descriptor is typed for its own step; the palette only reads type/title/category.
] as unknown as readonly StepUi<Step>[];
export { describeTarget as describeNavigateTarget } from './ui-navigate/schema';
