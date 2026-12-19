import { findStep, promoteLocator, type Step } from '@saral/model';
import type { DocumentStore } from './documents';
import { poPath, readPageObject, savePageObject } from './pageObjects';

export interface UpdateLocatorResult {
  /** What changed: the step's Smart locator (open test, unsaved) or the page object file. */
  updated: 'test' | 'pageObject';
  /** The test or page object path. */
  path: string;
}

/**
 * Update locator (M12a-5): after a run where a Fallback locator healed a step, makes the locator
 * that matched the primary one — in the step's Smart locator (one undoable edit of the open test,
 * saved with the test) or in the page-object element the step targets (saved at once).
 */
export async function updateLocator(
  docs: Pick<DocumentStore, 'read' | 'apply'>,
  root: string,
  relPath: string,
  stepId: string,
  index: number,
): Promise<UpdateLocatorResult> {
  const test = await docs.read(root, relPath);
  const hit = findStep(test.steps, stepId);
  if (!hit || hit.step.type !== 'ui.action') throw new Error(`Step ${stepId} is not a UI Action`);
  const step = hit.step;
  const target = step.target;
  if (target.kind === 'smart') {
    if (!target.locators[index]) throw new Error(`The step has no locator ${index + 1}`);
    const next = {
      ...step,
      target: { ...target, locators: promoteLocator(target.locators, index) },
    } as Step;
    await docs.apply(root, relPath, {
      kind: 'replace',
      id: stepId,
      step: next,
      field: 'Update locator',
    });
    return { updated: 'test', path: relPath };
  }
  if (target.kind === 'poField') {
    const path = poPath(root, target.pageObject.path);
    const dto = await readPageObject(root, path);
    if (!dto.pageObject) throw new Error(dto.error ?? `${path} could not be read`);
    const name = target.pageObject.element;
    const el = dto.pageObject.elements.find((e) => e.name === name);
    if (!el?.locators[index]) throw new Error(`${path} has no locator ${index + 1} for ${name}`);
    await savePageObject(root, path, {
      ...dto.pageObject,
      elements: dto.pageObject.elements.map((e) =>
        e === el ? { ...e, locators: promoteLocator(e.locators, index) } : e,
      ),
    });
    return { updated: 'pageObject', path };
  }
  throw new Error('Only Smart locators and page-object elements have fallback locators');
}
