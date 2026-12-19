import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import {
  callDropStep,
  canMove,
  describeType,
  fieldDropAction,
  flatten,
  objectDropStep,
  placementProblem,
  isContainer,
  isDisabled,
  type DropTarget,
  type PageContext,
  type Step,
  type Target,
  type TestCase,
  type TreeOp,
} from '@saral/model';
import { describeNavigateTarget } from '@saral/steps/ui';
import type { FieldDrop } from '@saral/steps/builder';
import { activeExternalDrag, endExternalDrag, type ExternalDrag } from '../fieldDrag';

const MODE_LABEL = { new: 'New', edit: 'Edit', view: 'View', clone: 'Clone' } as const;

export function describePage(p: PageContext): string {
  const where =
    p.object ??
    p.page ??
    p.app ??
    p.pageObject?.path.replace(/^pageobjects\//, '').replace(/\.po\.ya?ml$/, '') ??
    p.kind;
  return [where, p.mode && MODE_LABEL[p.mode], p.recordType].filter(Boolean).join(' · ');
}

function describeTarget(t: Target): string {
  switch (t.kind) {
    case 'sfField':
      return t.area === 'header'
        ? `${t.object} header · ${t.field}`
        : t.area === 'highlights'
          ? `${t.object} highlights · ${t.field}`
          : t.field;
    case 'sfPath':
      return t.stage ? `${t.object} path · ${t.stage}` : `${t.object} path · current stage`;
    case 'sfControl':
      return t.within?.label ? `${t.within.label} · ${t.name}` : t.name;
    case 'smart':
      return t.name;
    case 'sfButton':
    case 'sfAction':
    case 'sfTab':
      return t.name;
    case 'sfRelatedList':
      return `${t.relationship} related list`;
    case 'poField':
      return `${t.pageObject.path.replace(/^pageobjects\//, '').replace(/\.po\.ya?ml$/, '')}${t.pageObject.element ? `.${t.pageObject.element}` : ''}`;
    case 'sfListView':
      return `${t.object} list view`;
  }
}

const describeRow = (s: Extract<Step, { type: 'ui.action' }>): string =>
  !s.row
    ? ''
    : ` row ${s.row.where?.length ? `where ${s.row.where.map((w) => `${w.column} = "${w.value}"`).join(' and ')}` : (s.row.index ?? '')}${s.row.cell ? ` · ${s.row.cell}` : ''}`;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function describeStep(s: Step): string {
  switch (s.type) {
    case 'ui.pageContext':
      return `Page context: ${describePage(s.page)} (${s.connection})`;
    case 'group':
      return `Group: ${s.name}`;
    case 'ui.action': {
      const target = describeTarget(s.target) + describeRow(s);
      if (s.value) return `${cap(s.interaction)} ${target} = "${s.value.expr}"`;
      if (s.assertion)
        return `${cap(s.interaction)} ${target} ${s.assertion.op}${s.assertion.expected !== undefined ? ` "${s.assertion.expected}"` : ''}`;
      return `${cap(s.interaction)} ${target}`;
    }
    case 'ui.connect':
      return `Connect: ${s.connection}`;
    case 'ui.navigate':
      return `Navigate: ${describeNavigateTarget(s.to)}`;
    case 'sf.create':
      return `Create ${s.object} (${s.connection})`;
    case 'sf.query':
      return `Query: ${s.soql}`;
    case 'sf.delete':
      return `Delete ${s.object} ${s.ids}`;
    case 'setValues':
      return `Set ${s.values.map((v) => `${v.name} = "${v.expr}"`).join(', ')}`;
    case 'assert':
      return `Assert ${s.actual} ${s.op}${s.expected !== undefined ? ` "${s.expected}"` : ''}`;
    case 'ui.pageMessage': {
      const what = s.source === 'toast' ? 'toast' : 'Salesforce error';
      if (s.action === 'close') return `Check Salesforce message: close ${what}`;
      if (s.action === 'read') return `Check Salesforce message: read ${what}`;
      return `Check Salesforce message: ${what} ${s.op}${s.expected !== undefined ? ` "${s.expected}"` : ''}`;
    }
    case 'sleep':
      return `Sleep ${s.ms} ms`;
    case 'ui.dialog':
      return `Handle dialog: ${s.response}${s.expectedMessage !== undefined ? ` "${s.expectedMessage}"` : ''}`;
    case 'waitUntil':
      return `Wait until ${s.condition} (${s.attempts} × ${s.intervalMs} ms)`;
    case 'if':
      return `If ${s.condition}`;
    case 'elseIf':
      return `Else if ${s.condition}`;
    case 'forEach': {
      const o = s.over;
      const what = o.kind === 'list' ? o.expr : o.kind === 'query' ? o.soql : o.file;
      return `For Each ${s.as} in ${what}`;
    }
    case 'while':
      return `While ${s.condition}`;
    case 'switch':
      return `Switch ${s.value}`;
    case 'case':
      return `Case ${s.values.map((v) => `"${v}"`).join(', ')}`;
    case 'fail':
      return `Fail: ${s.message}`;
    case 'callTest':
      return `Call ${s.test}${s.session === 'new' ? ' (new session)' : ''}`;
    case 'sf.read':
      return `Read ${s.object} ${s.recordId}`;
    case 'sf.update':
      return `Update ${s.object} ${s.recordId} (${Object.keys(s.fields).join(', ')})`;
    case 'sf.bulk':
      return `Bulk ${s.operation} ${s.object} ${s.records}`;
    case 'sf.convertLead':
      return `Convert Lead ${s.leadId}`;
    case 'sf.approval':
      return `Approval: ${s.action} ${s.recordId}`;
    case 'sf.registerCleanup':
      return `Register cleanup: ${s.ids}`;
    case 'ui.fillFields':
      return `Fill fields from ${s.row}`;
    case 'writeExcel':
      return `Write Excel ${s.file} [${s.sheet}] (${s.mode})`;
    case 'readFile':
      return `Read file ${s.source}`;
    case 'ui.consoleTab':
      return s.action === 'open'
        ? `Open console ${s.subtab ? 'sub-tab' : 'tab'} for ${s.record ?? ''}`
        : `${s.action === 'switch' ? 'Switch to' : 'Close'} console ${s.subtab ? 'sub-tab' : 'tab'} "${s.tab ?? ''}"`;
    case 'listCompare':
      return `List Compare ${s.actual} with ${s.expected}`;
    default:
      // A step type added without a case here still gets a readable row.
      return describeType((s as Step).type);
  }
}

/** Multi-selection in the tree: `anchor` is where Shift ranges start, `focus` the last clicked step. */
export interface TreeSelection {
  ids: string[];
  anchor: string | null;
  focus: string | null;
}

export const EMPTY_SELECTION: TreeSelection = { ids: [], anchor: null, focus: null };

export const single = (id: string | null): TreeSelection =>
  id ? { ids: [id], anchor: id, focus: id } : EMPTY_SELECTION;

/** Click / Ctrl+click / Shift+click over the tree's document order. */
export function clickSelection(
  test: TestCase,
  sel: TreeSelection,
  id: string,
  mods: { toggle: boolean; range: boolean },
): TreeSelection {
  if (mods.range && sel.anchor) {
    const order = flatten(test.steps).map((s) => s.id);
    const a = order.indexOf(sel.anchor);
    const b = order.indexOf(id);
    if (a >= 0 && b >= 0) {
      const ids = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      return { ids, anchor: sel.anchor, focus: id };
    }
  }
  if (mods.toggle) {
    const has = sel.ids.includes(id);
    const ids = has ? sel.ids.filter((x) => x !== id) : [...sel.ids, id];
    return { ids, anchor: id, focus: has ? (ids[ids.length - 1] ?? null) : id };
  }
  // A plain click always selects. To clear (Saral Recorder: insert at the end), use Ctrl+click,
  // Escape, or a click on empty tree space.
  return single(id);
}

interface Guide {
  id: string;
  position: DropTarget['position'];
  problem: string | null;
}

/** Where on a row the pointer is: top quarter before, bottom quarter after, middle inside containers. */
export function dropPosition(
  offsetY: number,
  height: number,
  container: boolean,
): DropTarget['position'] {
  const h = height > 0 ? height : 20;
  if (!container) return offsetY < h / 2 ? 'before' : 'after';
  if (offsetY < h * 0.25) return 'before';
  if (offsetY > h * 0.75) return 'after';
  return 'inside';
}

export interface StepTreeProps {
  test: TestCase;
  selection: TreeSelection;
  onSelection: (s: TreeSelection) => void;
  /** Tree edits (drag-and-drop move, inline rename). */
  onOp: (op: TreeOp) => void;
  onEdit?: ((id: string) => void) | undefined;
  onContextMenu?: ((id: string, x: number, y: number) => void) | undefined;
  /** Step being renamed inline (F2). */
  renaming?: string | null | undefined;
  onRenameDone?: (() => void) | undefined;
  readOnly?: boolean | undefined;
  /** Containers whose children are hidden. */
  collapsed?: ReadonlySet<string> | undefined;
  /** Collapse / expand one container (chevron, arrow keys, drag hover). */
  onToggle?: ((id: string, expand: boolean) => void) | undefined;
  /**
   * Field drop from the Metadata Explorer: a new UI step at a place `fieldDropAction` accepted
   * (`insert`), or the field added to a Salesforce Create / Update / Read step (`addField`).
   */
  onFieldDrop?:
    ((d: FieldDrop, action: { insert: DropTarget } | { addField: string }) => void) | undefined;
  /** Object drop from the Metadata Explorer: a Salesforce Create at `to`. */
  onObjectDrop?: ((object: string, to: DropTarget) => void) | undefined;
  /** Call by drag: a test dragged from the project explorer, as a Call Test at `to`. */
  onTestDrop?: ((path: string, to: DropTarget) => void) | undefined;
  /** Debugger: steps with a breakpoint (a dot before the step). */
  breakpoints?: ReadonlySet<string> | undefined;
  onToggleBreakpoint?: ((id: string) => void) | undefined;
  /** The step a debug run is paused at. */
  pausedStepId?: string | null | undefined;
  /** Last run's status per step (Docked Recorder): `running`, `passed`, `failed`, `skipped`. */
  stepStatus?: Readonly<Record<string, string>> | undefined;
}

/** Where an outside drag dropped at `to` goes (or why it cannot). */
function externalAction(
  test: TestCase,
  d: ExternalDrag,
  to: DropTarget,
): { problem: string } | { insert: DropTarget } | { addField: string } {
  switch (d.kind) {
    case 'field':
      return fieldDropAction(test, d.field.object, d.field.field, to);
    case 'object': {
      const r = objectDropStep(test, d.object, to, 's_drop');
      return 'problem' in r ? r : { insert: to };
    }
    case 'test': {
      const problem = placementProblem(test, [callDropStep(d.path, null, 's_drop')], to);
      return problem ? { problem } : { insert: to };
    }
  }
}

const DRAG_TYPE = 'application/x-saral-steps';
const END: DropTarget = { refId: null, position: 'after' };
/** How long a drag must hover over a collapsed container before it opens. */
export const DRAG_EXPAND_MS = 700;

/** The step tree used by Studio's test editor and while the Builder records. */
export function StepTree(p: StepTreeProps) {
  const [guide, setGuide] = useState<Guide | null>(null);
  const dragging = useRef<string[] | null>(null);
  const hover = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const collapsed = p.collapsed;
  const isCollapsed = (s: Step) => !!collapsed?.has(s.id) && isContainer(s) && s.steps.length > 0;
  const clearHover = () => {
    if (hover.current) clearTimeout(hover.current.timer);
    hover.current = null;
  };
  useEffect(() => clearHover, []);

  const click = (e: MouseEvent, id: string) => {
    e.stopPropagation();
    p.onSelection(
      clickSelection(p.test, p.selection, id, {
        toggle: e.ctrlKey || e.metaKey,
        range: e.shiftKey,
      }),
    );
  };

  const dragStart = (e: DragEvent, id: string) => {
    e.stopPropagation();
    const ids = p.selection.ids.includes(id) ? p.selection.ids : [id];
    if (!p.selection.ids.includes(id)) p.onSelection(single(id));
    dragging.current = ids;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
  };

  /** The outside drag this tree accepts, if one is on. */
  const external = (dt: DataTransfer): ExternalDrag | null => {
    if (dragging.current || p.readOnly) return null;
    const d = activeExternalDrag(dt);
    if (!d) return null;
    const handled =
      d.kind === 'field' ? p.onFieldDrop : d.kind === 'object' ? p.onObjectDrop : p.onTestDrop;
    return handled ? d : null;
  };

  /** Runs an accepted outside drop. */
  const dropExternal = (d: ExternalDrag, to: DropTarget) => {
    const a = externalAction(p.test, d, to);
    if ('problem' in a) return;
    if (d.kind === 'field') p.onFieldDrop?.(d.field, a);
    else if ('insert' in a) {
      if (d.kind === 'object') p.onObjectDrop?.(d.object, a.insert);
      else p.onTestDrop?.(d.path, a.insert);
    }
  };

  const dragOver = (e: DragEvent<HTMLDivElement>, step: Step) => {
    const ids = dragging.current;
    const field = ids ? null : external(e.dataTransfer);
    if (!ids && !field) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const position = dropPosition(e.clientY - rect.top, rect.height, isContainer(step));
    const to: DropTarget = { refId: step.id, position };
    const action = field ? externalAction(p.test, field, to) : null;
    const problem = action
      ? 'problem' in action
        ? action.problem
        : null
      : canMove(p.test, ids ?? [], to);
    // Hovering a collapsed container with a drag opens it after a moment.
    if (position === 'inside' && isCollapsed(step)) {
      if (hover.current?.id !== step.id) {
        clearHover();
        const id = step.id;
        hover.current = { id, timer: setTimeout(() => p.onToggle?.(id, true), DRAG_EXPAND_MS) };
      }
    } else if (hover.current?.id === step.id) clearHover();
    if (guide?.id !== step.id || guide.position !== position || guide.problem !== problem)
      setGuide({ id: step.id, position, problem });
    if (problem === null) {
      e.preventDefault();
      e.dataTransfer.dropEffect = field ? 'copy' : 'move';
    } else e.dataTransfer.dropEffect = 'none';
  };

  const drop = (e: DragEvent, step: Step) => {
    e.preventDefault();
    e.stopPropagation();
    const ids = dragging.current;
    const g = guide;
    clearHover();
    dragging.current = null;
    setGuide(null);
    const field = ids ? null : external(e.dataTransfer);
    endExternalDrag();
    if (field && g?.id === step.id && !g.problem) {
      dropExternal(field, { refId: step.id, position: g.position });
      return;
    }
    if (!ids || !g || g.id !== step.id || g.problem) return;
    p.onOp({ kind: 'move', ids, to: { refId: step.id, position: g.position } });
  };

  const end = () => {
    clearHover();
    dragging.current = null;
    setGuide(null);
  };

  const node = (step: Step) => {
    const selected = p.selection.ids.includes(step.id);
    const g = guide?.id === step.id ? guide : null;
    const cls = [
      'row',
      `step ${step.type.replace('.', '-')}`,
      g && `drop-${g.position}`,
      g?.problem && 'drop-bad',
      p.selection.focus === step.id && 'focus',
      p.pausedStepId === step.id && 'paused',
      p.stepStatus?.[step.id] && `run-${p.stepStatus[step.id]}`,
    ]
      .filter(Boolean)
      .join(' ');
    const text = step.label ?? describeStep(step);
    const folded = isCollapsed(step);
    const hasKids = isContainer(step) && step.steps.length > 0;
    return (
      <li
        key={step.id}
        role="treeitem"
        aria-selected={selected}
        aria-expanded={hasKids ? !folded : undefined}
        aria-disabled={isDisabled(step) || undefined}
        className={
          [isDisabled(step) && 'disabled', selected && 'selected'].filter(Boolean).join(' ') ||
          undefined
        }
      >
        <div
          className={cls}
          data-step-id={step.id}
          title={g?.problem ?? undefined}
          draggable={!p.readOnly && p.renaming !== step.id}
          onClick={(e) => click(e, step.id)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            p.onEdit?.(step.id);
          }}
          onContextMenu={(e) => {
            if (!p.onContextMenu) return;
            e.preventDefault();
            e.stopPropagation();
            if (!selected) p.onSelection(single(step.id));
            p.onContextMenu(step.id, e.clientX, e.clientY);
          }}
          onDragStart={(e) => dragStart(e, step.id)}
          onDragOver={(e) => dragOver(e, step)}
          onDragLeave={() => {
            setGuide((cur) => (cur?.id === step.id ? null : cur));
            if (hover.current?.id === step.id) clearHover();
          }}
          onDrop={(e) => drop(e, step)}
          onDragEnd={end}
        >
          {p.onToggleBreakpoint && (
            <button
              type="button"
              className={`breakpoint${p.breakpoints?.has(step.id) ? ' on' : ''}`}
              tabIndex={-1}
              aria-label={`Breakpoint on ${text}`}
              aria-pressed={p.breakpoints?.has(step.id) ?? false}
              title="Breakpoint: a debug run pauses before this step"
              onClick={(e) => {
                e.stopPropagation();
                p.onToggleBreakpoint?.(step.id);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            />
          )}
          {hasKids ? (
            <button
              type="button"
              className="twisty"
              tabIndex={-1}
              aria-label={`${folded ? 'Expand' : 'Collapse'} ${step.id}`}
              aria-expanded={!folded}
              onClick={(e) => {
                e.stopPropagation();
                p.onToggle?.(step.id, folded);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              {folded ? '▸' : '▾'}
            </button>
          ) : (
            <span className="twisty" />
          )}
          {p.renaming === step.id ? (
            <RenameInput
              initial={step.type === 'group' ? step.name : (step.label ?? '')}
              onDone={(name) => {
                if (name !== null) p.onOp({ kind: 'rename', id: step.id, name });
                p.onRenameDone?.();
              }}
            />
          ) : (
            <>
              {text}
              <span className="muted"> {step.id}</span>
              {isDisabled(step) && <span className="chip">disabled</span>}
              {folded && isContainer(step) && (
                <span className="chip" title="Collapsed">
                  {step.steps.length} {step.steps.length === 1 ? 'step' : 'steps'}
                </span>
              )}
            </>
          )}
        </div>
        {hasKids && !folded && <ul role="group">{step.steps.map(node)}</ul>}
      </li>
    );
  };

  return (
    <ul
      role="tree"
      aria-label="Steps"
      aria-multiselectable="true"
      className="tree steps"
      onClick={() => p.onSelection(EMPTY_SELECTION)}
      // Outside drags dropped below the last step go to the end of the test.
      onDragOver={(e) => {
        const d = external(e.dataTransfer);
        if (!d) return;
        const a = externalAction(p.test, d, END);
        if ('problem' in a) {
          e.dataTransfer.dropEffect = 'none';
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        const d = external(e.dataTransfer);
        endExternalDrag();
        if (!d) return;
        e.preventDefault();
        dropExternal(d, END);
      }}
    >
      {p.test.steps.map(node)}
    </ul>
  );
}

function RenameInput({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (name: string | null) => void;
}) {
  const [v, setV] = useState(initial);
  return (
    <input
      aria-label="Step name"
      autoFocus
      value={v}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') onDone(v);
        if (e.key === 'Escape') onDone(null);
      }}
      onBlur={() => onDone(null)}
    />
  );
}
