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
import { ui as uiConsoleTabUi } from './ui-console-tab/ui';
import { ui as uiWindowUi } from './ui-window/ui';
import { ui as uiPageMessageUi } from './ui-page-message/ui';
import { ui as uiCheckLayoutUi } from './ui-check-layout/ui';
import { ui as uiCaptureLayoutUi } from './ui-capture-layout/ui';
import { ui as waitUntilUi } from './wait-until/ui';
import { ui as ifUi } from './if/ui';
import { ui as elseIfUi } from './else-if/ui';
import { ui as elseUi } from './else/ui';
import { ui as forEachUi } from './for-each/ui';
import { ui as whileUi } from './while/ui';
import { ui as switchUi } from './switch/ui';
import { ui as caseUi } from './case/ui';
import { ui as defaultCaseUi } from './default-case/ui';
import { ui as finallyUi } from './finally/ui';
import { ui as breakUi } from './break/ui';
import { ui as failUi } from './fail/ui';
import { ui as callTestUi } from './call-test/ui';
import { ui as sfReadUi } from './sf-read/ui';
import { ui as sfUpdateUi } from './sf-update/ui';
import { ui as sfApexExecuteUi } from './sf-apex-execute/ui';
import { ui as sfBulkUi } from './sf-bulk/ui';
import { ui as sfConvertLeadUi } from './sf-convert-lead/ui';
import { ui as sfApprovalUi } from './sf-approval/ui';
import { ui as sfRegisterCleanupUi } from './sf-register-cleanup/ui';
import { ui as uiFillFieldsUi } from './ui-fill-fields/ui';
import { ui as writeExcelUi } from './write-excel/ui';
import { ui as readFileUi } from './read-file/ui';
import { ui as listCompareUi } from './list-compare/ui';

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
  uiCheckLayoutUi,
  uiCaptureLayoutUi,
  uiWindowUi,
  uiCloseTabsUi,
  uiConsoleTabUi,
  ifUi,
  elseIfUi,
  elseUi,
  forEachUi,
  whileUi,
  switchUi,
  caseUi,
  defaultCaseUi,
  finallyUi,
  breakUi,
  failUi,
  callTestUi,
  sfReadUi,
  sfUpdateUi,
  sfApexExecuteUi,
  sfBulkUi,
  sfConvertLeadUi,
  sfApprovalUi,
  sfRegisterCleanupUi,
  uiFillFieldsUi,
  writeExcelUi,
  readFileUi,
  listCompareUi,
};

/** Every step type the step palette offers, in palette order. */
export const stepUis: readonly StepUi<Step>[] = [
  uiConnectUi,
  uiNavigateUi,
  uiPageContextUi,
  uiActionUi,
  uiFillFieldsUi,
  uiDialogUi,
  sfCreateUi,
  sfReadUi,
  sfUpdateUi,
  sfQueryUi,
  sfDeleteUi,
  sfBulkUi,
  sfApexExecuteUi,
  sfConvertLeadUi,
  sfApprovalUi,
  sfRegisterCleanupUi,
  setValuesUi,
  writeExcelUi,
  readFileUi,
  assertUi,
  listCompareUi,
  groupUi,
  ifUi,
  elseIfUi,
  elseUi,
  forEachUi,
  whileUi,
  switchUi,
  caseUi,
  defaultCaseUi,
  breakUi,
  failUi,
  finallyUi,
  callTestUi,
  sleepUi,
  waitUntilUi,
  uiPageMessageUi,
  uiCheckLayoutUi,
  uiCaptureLayoutUi,
  uiWindowUi,
  uiCloseTabsUi,
  uiConsoleTabUi,
  // Cast: each descriptor is typed for its own step; the palette only reads type/title/category.
] as unknown as readonly StepUi<Step>[];
export { describeTarget as describeNavigateTarget } from './ui-navigate/schema';
