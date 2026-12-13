import type { PageObjectRef } from './schemas/pageObjectRef';
import type { Step } from './schemas/step';
import type { TestCase } from './schemas/testCase';
import { isContainer } from './schemas/step';

/**
 * Page-object refactoring: rename or move a Page object file (`from` → `to` path), or rename one
 * of its elements / tables (`element`). Every reference in the test is rewritten.
 */
export interface PageObjectRename {
  from: string;
  to?: string;
  element?: { from: string; to: string };
}

const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

function rewriteRef(ref: PageObjectRef, r: PageObjectRename): PageObjectRef | null {
  if (norm(ref.path) !== norm(r.from)) return null;
  let next: PageObjectRef = ref;
  if (r.to && r.to !== ref.path) next = { ...next, path: r.to };
  if (r.element && ref.element === r.element.from) next = { ...next, element: r.element.to };
  return next === ref ? null : next;
}

function rewriteStep(step: Step, r: PageObjectRename): { step: Step; changed: number } {
  let changed = 0;
  let out: Step = step;
  if (step.type === 'ui.pageContext' && step.page.pageObject) {
    const ref = rewriteRef(step.page.pageObject, r);
    if (ref) {
      out = { ...step, page: { ...step.page, pageObject: ref } };
      changed++;
    }
  }
  if (step.type === 'ui.action') {
    let s = step;
    for (const key of ['target', 'dragTarget'] as const) {
      const t = s[key];
      if (t?.kind !== 'poField') continue;
      const ref = rewriteRef(t.pageObject, r);
      if (ref) {
        s = { ...s, [key]: { ...t, pageObject: ref } };
        changed++;
      }
    }
    out = s;
  }
  if (isContainer(out)) {
    let kids = 0;
    const steps = out.steps.map((c) => {
      const x = rewriteStep(c, r);
      kids += x.changed;
      return x.step;
    });
    if (kids) {
      out = { ...out, steps } as Step;
      changed += kids;
    }
  }
  return { step: out, changed };
}

/** Rewrites the test's references for a page-object rename / move. `changed` 0 = untouched. */
export function renamePageObjectRefs(
  test: TestCase,
  r: PageObjectRename,
): { test: TestCase; changed: number } {
  let changed = 0;
  const steps = test.steps.map((s) => {
    const x = rewriteStep(s, r);
    changed += x.changed;
    return x.step;
  });
  return { test: changed ? { ...test, steps } : test, changed };
}
