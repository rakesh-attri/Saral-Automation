import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import {
  canMove,
  describeType,
  fieldDropTarget,
  flatten,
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
import { activeFieldDrag, endFieldDrag } from '../fieldDrag';

const MODE_LABEL = { new: 'New', edit: 'Edit', view: 'View', clone: 'Clone' } as const;

export function describePage(p: PageContext): string {
  const where = p.object ?? p.page ?? p.app ?? p.pageObject?.export ?? p.kind;
  return [where, p.mode && MODE_LABEL[p.mode], p.recordType].filter(Boolean).join(' · ');
}

function describeTarget(t: Target): string {
  switch (t.kind) {
    case 'sfField':
      return t.field;
    case 'sfButton':
    case 'sfAction':
    case 'sfTab':
      return t.name;
    case 'sfRelatedList':
      return `${t.relationship} related list`;
    case 'poField':
      return `${t.pageObject.export}${t.pageObject.field ? `.${t.pageObject.field}` : ''}`;
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function describeStep(s: Step): string {
  switch (s.type) {
    case 'ui.pageContext':
      return `Page context: ${describePage(s.page)} (${s.connection})`;
    case 'group':
      return `Group: ${s.name}`;
    case 'ui.action': {
      const target = describeTarget(s.target);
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
    case 'sleep':
      return `Sleep ${s.ms} ms`;
    case 'ui.dialog':
      return `Handle dialog: ${s.response}${s.expectedMessage !== undefined ? ` "${s.expectedMessage}"` : ''}`;
    case 'waitUntil':
      return `Wait until ${s.condition} (${s.attempts} × ${s.intervalMs} ms)`;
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
  // Clicking the only selected step clears the selection (Builder: insert at the end).
  if (sel.ids.length === 1 && sel.ids[0] === id) return EMPTY_SELECTION;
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
  /** Field drop from the Metadata Explorer, at a place `fieldDropTarget` accepted. */
  onFieldDrop?: ((d: FieldDrop, to: DropTarget) => void) | undefined;
}

const DRAG_TYPE = 'application/x-saral-steps';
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

  /** Where a Field drop on `step` would go, or why it cannot. */
  const fieldTarget = (d: FieldDrop, step: Step, position: DropTarget['position']) => {
    const r = fieldDropTarget(p.test, d.object, { refId: step.id, position });
    return 'problem' in r ? { to: null, problem: r.problem } : { to: r.to, problem: null };
  };

  const dragOver = (e: DragEvent<HTMLDivElement>, step: Step) => {
    const ids = dragging.current;
    const field = ids || p.readOnly || !p.onFieldDrop ? null : activeFieldDrag(e.dataTransfer);
    if (!ids && !field) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const position = dropPosition(e.clientY - rect.top, rect.height, isContainer(step));
    const problem = field
      ? fieldTarget(field, step, position).problem
      : canMove(p.test, ids ?? [], { refId: step.id, position });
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
    const field = ids ? null : activeFieldDrag(e.dataTransfer);
    endFieldDrag();
    if (field && p.onFieldDrop && g?.id === step.id && !g.problem) {
      const t = fieldTarget(field, step, g.position);
      if (t.to) p.onFieldDrop(field, t.to);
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
