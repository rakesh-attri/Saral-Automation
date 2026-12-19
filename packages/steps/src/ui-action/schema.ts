import type { Interaction, Target, UiActionStep } from '@saral/model';
export { UiActionStepSchema as schema } from '@saral/model';

export function describeTarget(t: Target): string {
  switch (t.kind) {
    case 'sfField':
      if (t.area === 'header') return `${t.object} header ${t.field}`;
      if (t.area === 'highlights') return `${t.object} highlights ${t.field}`;
      return `${t.object}.${t.field}`;
    case 'sfPath':
      return t.stage ? `${t.object} path stage ${t.stage}` : `${t.object} path stage`;
    case 'smart':
      return t.name;
    case 'sfControl':
      return `${t.within?.label ? `${t.within.label} ` : t.within ? `${t.within.kind} ` : ''}${t.role} "${t.name}"`;
    case 'sfButton':
    case 'sfAction':
      return `${t.object ? `${t.object} ` : ''}${t.name} button`;
    case 'sfRelatedList':
      return `${t.object} related list ${t.relationship}`;
    case 'sfTab':
      return `tab ${t.name}`;
    case 'poField': {
      const name = t.pageObject.path.replace(/^pageobjects\//, '').replace(/\.po\.ya?ml$/, '');
      return `${name}${t.pageObject.element ? `.${t.pageObject.element}` : ''}`;
    }
    case 'sfListView':
      return `${t.object} list view`;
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
  rowAction: 'Row action on',
  assertTable: 'Assert table',
};

/** Row Scope suffix: `row where Name = "Acme"` / `row 2`, plus the cell column. */
export function describeRow(s: UiActionStep): string {
  if (!s.row) return '';
  const where = s.row.where?.length
    ? `where ${s.row.where.map((w) => `${w.column} ${w.op === 'equals' ? '=' : w.op} "${w.value}"`).join(' and ')}`
    : `${s.row.index ?? ''}`;
  return ` row ${where}${s.row.cell ? ` · ${s.row.cell}` : ''}`;
}

export function describe(s: UiActionStep): string {
  const t = describeTarget(s.target) + describeRow(s);
  if (s.interaction === 'assertTable')
    return `Assert table ${describeTarget(s.target)} ${s.attribute ?? 'column'}${s.column ? ` ${s.column}` : ''}${s.assertion ? ` ${s.assertion.op}${s.assertion.expected !== undefined ? ` "${s.assertion.expected}"` : ''}` : ''}`;
  if (s.interaction === 'rowAction') return `Row action "${s.menuItem ?? ''}" on ${t}`;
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
