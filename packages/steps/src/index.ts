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
import { uiWindow } from './ui-window/execute';
import { uiPageMessage } from './ui-page-message/execute';
import { waitUntil } from './wait-until/execute';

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
  uiWindow,
  uiCloseTabs,
};
export { navigatePath, openTarget, isHistoryTarget } from './ui-navigate/execute';
export { urlMatches, urlDiffers, pageTarget, RECORD_URL } from './ui-page-context/execute';
export { stateOf, waitForSave } from './ui-action/execute';
export { plainRecords, idList } from './sf-api';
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
    .register(uiWindow)
    .register(uiPageMessage)
    .register(waitUntil);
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
