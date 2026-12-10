import type { Interaction, Target, UiActionStep } from '@saral/model';
export { UiActionStepSchema as schema } from '@saral/model';

export function describeTarget(t: Target): string {
  switch (t.kind) {
    case 'sfField':
      return `${t.object}.${t.field}`;
    case 'sfButton':
    case 'sfAction':
      return `${t.object ? `${t.object} ` : ''}${t.name} button`;
    case 'sfRelatedList':
      return `${t.object} related list ${t.relationship}`;
    case 'sfTab':
      return `tab ${t.name}`;
    case 'poField':
      return `${t.pageObject.path}#${t.pageObject.export}${t.pageObject.field ? `.${t.pageObject.field}` : ''}`;
  }
}

const VERB: Record<Interaction, string> = {
  set: 'Set',
  selectByPosition: 'Select by position',
  clear: 'Clear',
  read: 'Read',
  assert: 'Assert',
  click: 'Click',
  clickAndConfirm: 'Click and confirm',
  clickAndCancel: 'Click and cancel',
  doubleClick: 'Double click',
  rightClick: 'Right click',
  hover: 'Hover',
  select: 'Select',
  deselect: 'Deselect',
  upload: 'Upload to',
  dragTo: 'Drag',
  readAttribute: 'Read attribute of',
  assertState: 'Assert state of',
};

export function describe(s: UiActionStep): string {
  const t = describeTarget(s.target);
  if (s.value) return `${VERB[s.interaction]} ${t} = "${s.value.expr}"`;
  if (s.assertion)
    return `${VERB[s.interaction]} ${t} ${s.assertion.op}${s.assertion.expected !== undefined ? ` "${s.assertion.expected}"` : ''}`;
  return `${VERB[s.interaction]} ${t}`;
}

/** Interactions that need a value. */
export const NEEDS_VALUE: ReadonlySet<Interaction> = new Set([
  'set',
  'selectByPosition',
  'select',
  'deselect',
  'upload',
]);
