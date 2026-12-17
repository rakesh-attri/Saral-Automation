import {
  ExecutorRegistry,
  runTest as engineRunTest,
  type RunOptions,
  type TestResult,
} from '@saral/engine';
import { assert } from './assert/execute';
import { group } from './group';
import { sfCreate } from './sf-create/execute';
import { sfDelete } from './sf-delete/execute';
import { sfQuery } from './sf-query/execute';
import { setValues } from './set-values/execute';
import { sleep } from './sleep/execute';
import { uiAction } from './ui-action/execute';
import { uiConnect } from './ui-connect/execute';
import { uiDialog } from './ui-dialog/execute';
import { uiNavigate } from './ui-navigate/execute';
import { uiPageContext } from './ui-page-context/execute';
import { uiCloseTabs } from './ui-close-tabs/execute';
import { uiConsoleTab } from './ui-console-tab/execute';
import { uiWindow } from './ui-window/execute';
import { uiPageMessage } from './ui-page-message/execute';
import { uiCheckLayout } from './ui-check-layout/execute';
import { uiCaptureLayout } from './ui-capture-layout/execute';
import { waitUntil } from './wait-until/execute';
import { ifStep } from './if/execute';
import { elseIfStep } from './else-if/execute';
import { elseStep } from './else/execute';
import { forEach } from './for-each/execute';
import { whileStep } from './while/execute';
import { switchStep } from './switch/execute';
import { caseStep } from './case/execute';
import { defaultCaseStep } from './default-case/execute';
import { finallyStep } from './finally/execute';
import { breakStep } from './break/execute';
import { failStep } from './fail/execute';
import { callTest } from './call-test/execute';
import { sfRead } from './sf-read/execute';
import { sfUpdate } from './sf-update/execute';
import { sfApexExecute } from './sf-apex-execute/execute';
import { sfBulk } from './sf-bulk/execute';
import { sfConvertLead } from './sf-convert-lead/execute';
import { sfApproval } from './sf-approval/execute';
import { sfRegisterCleanup } from './sf-register-cleanup/execute';
import { uiFillFields } from './ui-fill-fields/execute';
import { writeExcel } from './write-excel/execute';
import { readFileStep } from './read-file/execute';
import { listCompare } from './list-compare/execute';

export const PACKAGE_NAME = '@saral/steps';
export {
  uiConnect,
  uiNavigate,
  uiPageContext,
  uiAction,
  sfCreate,
  sfQuery,
  sfDelete,
  setValues,
  assert,
  group,
  sleep,
  uiDialog,
  waitUntil,
  uiPageMessage,
  uiCheckLayout,
  uiCaptureLayout,
  uiWindow,
  uiCloseTabs,
  uiConsoleTab,
  ifStep,
  elseIfStep,
  elseStep,
  forEach,
  whileStep,
  switchStep,
  caseStep,
  defaultCaseStep,
  finallyStep,
  breakStep,
  failStep,
  callTest,
  sfRead,
  sfUpdate,
  sfApexExecute,
  sfBulk,
  sfConvertLead,
  sfApproval,
  sfRegisterCleanup,
  uiFillFields,
  writeExcel,
  readFileStep,
  listCompare,
};
export { navigatePath, openTarget, isHistoryTarget } from './ui-navigate/execute';
export { urlMatches, urlDiffers, pageTarget, RECORD_URL } from './ui-page-context/execute';
export { stateOf, waitForSave } from './ui-action/execute';
export { plainRecords, idList } from './sf-api';
export { TestFailedError } from './fail/execute';
export { compareLists } from './list-compare/execute';
export { filterLog } from './sf-apex-execute/execute';
export { forEachItems } from './for-each/execute';
export type { StepUi } from './types';

/** Registry with every built-in step type. */
export function builtinRegistry(): ExecutorRegistry {
  return new ExecutorRegistry()
    .register(uiConnect)
    .register(uiNavigate)
    .register(uiPageContext)
    .register(uiAction)
    .register(sfCreate)
    .register(sfQuery)
    .register(sfDelete)
    .register(setValues)
    .register(assert)
    .register(group)
    .register(sleep)
    .register(uiDialog)
    .register(uiCloseTabs)
    .register(uiConsoleTab)
    .register(uiWindow)
    .register(uiPageMessage)
    .register(uiCheckLayout)
    .register(uiCaptureLayout)
    .register(waitUntil)
    .register(ifStep)
    .register(elseIfStep)
    .register(elseStep)
    .register(forEach)
    .register(whileStep)
    .register(switchStep)
    .register(caseStep)
    .register(defaultCaseStep)
    .register(finallyStep)
    .register(breakStep)
    .register(failStep)
    .register(callTest)
    .register(sfRead)
    .register(sfUpdate)
    .register(sfApexExecute)
    .register(sfBulk)
    .register(sfConvertLead)
    .register(sfApproval)
    .register(sfRegisterCleanup)
    .register(uiFillFields)
    .register(writeExcel)
    .register(readFileStep)
    .register(listCompare);
}

/** `runTest(path, env)` with the built-in steps. */
export function runTest(
  testPath: string,
  environment: string | null,
  opts: Partial<RunOptions> = {},
): Promise<TestResult> {
  return engineRunTest(testPath, environment, {
    ...opts,
    registry: opts.registry ?? builtinRegistry(),
  });
}
