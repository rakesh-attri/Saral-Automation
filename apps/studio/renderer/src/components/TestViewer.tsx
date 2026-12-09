import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import {
  contextAt,
  defaultStep,
  flatten,
  isContainer,
  isDisabled,
  locate,
  newStepId,
  type DropTarget,
  type Step,
  type StepType,
  type TreeOp,
} from '@saral/model';
import type { DocStateDto, ModelErrorDto } from '../../../shared/ipc';
import { ErrorList } from './ErrorList';
import { StepPalette } from './StepPalette';
import { StepYamlEditor } from './StepYamlEditor';
import { EMPTY_SELECTION, StepTree, describeStep, single, type TreeSelection } from './StepTree';

export { describePage, describeStep } from './StepTree';

interface ViewerProps {
  root: string;
  path: string;
  /** Shown in the header when the Builder records into this test. */
  recording?: boolean;
  selection?: TreeSelection;
  onSelection?: (s: TreeSelection) => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

/** The test editor: step tree, toolbar, context menu, palette, YAML editor, undo/redo and Save. */
export function TestViewer({
  root,
  path,
  recording,
  selection: selProp,
  onSelection: onSelProp,
}: ViewerProps) {
  const [doc, setDoc] = useState<DocStateDto | null>(null);
  const [invalid, setInvalid] = useState<ModelErrorDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localSel, setLocalSel] = useState<TreeSelection>(EMPTY_SELECTION);
  const [palette, setPalette] = useState<{ to: DropTarget; where: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const selection = selProp ?? localSel;
  const setSelection = useCallback(
    (s: TreeSelection) => (onSelProp ?? setLocalSel)(s),
    [onSelProp],
  );

  useEffect(() => {
    let live = true;
    window.saral
      .docOpen(root, path)
      .then((r) => {
        if (!live) return;
        if (r.ok) setDoc(r.state);
        else setInvalid(r.error);
      })
      .catch((e: unknown) => live && setError(String((e as Error).message ?? e)));
    const off = window.saral.onDocEvent((e) => {
      if (e.root === root && e.relPath === path) setDoc(e.state);
    });
    return () => {
      live = false;
      off();
    };
  }, [root, path]);

  const done = (s: DocStateDto) => {
    setDoc(s);
    setError(null);
    if (s.selection) setSelection({ ...single(s.selection[0] ?? null), ids: s.selection });
    return s;
  };
  const fail = (e: unknown) => setError(String((e as Error).message ?? e));
  const apply = (op: TreeOp) =>
    window.saral.docApply(root, path, op).then(done, (e: unknown) => {
      fail(e);
      return null;
    });

  if (invalid) return <ErrorList title="Validation errors" errors={[invalid]} />;
  if (!doc)
    return error ? (
      <p role="alert" className="error">
        {error}
      </p>
    ) : (
      <p className="muted">Loading…</p>
    );

  const { test } = doc;
  const ids = selection.ids.filter((id) => locate(test.steps, id));
  const focus = selection.focus ? (locate(test.steps, selection.focus)?.step ?? null) : null;
  const one = ids.length === 1 && ids[0] ? (locate(test.steps, ids[0])?.step ?? null) : null;
  const allDisabled =
    ids.length > 0 &&
    ids.every((id) => {
      const hit = locate(test.steps, id);
      return !!hit && isDisabled(hit.step);
    });
  const editStep = editing ? (locate(test.steps, editing)?.step ?? null) : null;

  const openPalette = (position: DropTarget['position']) => {
    const to: DropTarget = focus
      ? { refId: focus.id, position }
      : { refId: null, position: 'inside' };
    const name = focus ? (focus.label ?? describeStep(focus)) : 'at the end';
    setPalette({
      to,
      where: focus ? `${position === 'inside' ? 'inside' : position} ${name}` : name,
    });
  };
  const pick = async (type: StepType) => {
    if (!palette) return;
    setPalette(null);
    const ctx = contextAt(test, palette.to);
    const step = defaultStep(type, { id: newStepId(test), ...ctx });
    const s = await apply({ kind: 'insert', step, to: palette.to });
    // Placeholder values: open the step's YAML right away.
    if (s?.selection?.[0]) setEditing(s.selection[0]);
  };
  const undo = () => window.saral.docUndo(root, path).then(done, fail);
  const redo = () => window.saral.docRedo(root, path).then(done, fail);
  const save = () => window.saral.docSave(root, path).then(done, fail);

  const moveBy = (delta: -1 | 1) => {
    if (!one) return;
    const at = locate(test.steps, one.id);
    if (!at) return;
    const sib = at.siblings[at.index + delta];
    if (sib)
      void apply({
        kind: 'move',
        ids: [one.id],
        to: { refId: sib.id, position: delta < 0 ? 'before' : 'after' },
      });
  };
  const focusBy = (delta: -1 | 1) => {
    const order = flatten(test.steps).map((s) => s.id);
    const i = selection.focus ? order.indexOf(selection.focus) : -1;
    const next = order[Math.max(0, Math.min(order.length - 1, i + delta))];
    if (next) setSelection(single(next));
  };

  interface Action {
    label: string;
    keys?: string;
    enabled: boolean;
    run: () => unknown;
  }
  type ActionKey =
    | 'addBefore'
    | 'addAfter'
    | 'addChild'
    | 'group'
    | 'ungroup'
    | 'clone'
    | 'disable'
    | 'del'
    | 'rename'
    | 'edit'
    | 'undo'
    | 'redo'
    | 'save';
  const actions: Record<ActionKey, Action> = {
    addBefore: { label: 'Add step before', enabled: !!focus, run: () => openPalette('before') },
    addAfter: {
      label: focus ? 'Add step after' : 'Add step',
      keys: 'Insert',
      enabled: true,
      run: () => openPalette('after'),
    },
    addChild: {
      label: 'Add child step',
      enabled: !!focus && isContainer(focus),
      run: () => openPalette('inside'),
    },
    group: {
      label: 'Group',
      keys: `${mod}G`,
      enabled: ids.length > 0,
      run: () => apply({ kind: 'group', ids }),
    },
    ungroup: {
      label: 'Ungroup',
      keys: `${mod}Shift+G`,
      enabled: one?.type === 'group',
      run: () => one && apply({ kind: 'ungroup', id: one.id }),
    },
    clone: {
      label: 'Clone',
      keys: `${mod}D`,
      enabled: ids.length > 0,
      run: () => apply({ kind: 'clone', ids }),
    },
    disable: {
      label: allDisabled ? 'Enable' : 'Disable',
      keys: `${mod}/`,
      enabled: ids.length > 0,
      run: () => apply({ kind: 'setDisabled', ids, disabled: !allDisabled }),
    },
    del: {
      label: 'Delete',
      keys: 'Del',
      enabled: ids.length > 0,
      run: () => apply({ kind: 'delete', ids }),
    },
    rename: { label: 'Rename', keys: 'F2', enabled: !!one, run: () => one && setRenaming(one.id) },
    edit: { label: 'Edit YAML', keys: 'F4', enabled: !!one, run: () => one && setEditing(one.id) },
    undo: {
      label: doc.undoLabel ? `Undo ${doc.undoLabel}` : 'Undo',
      keys: `${mod}Z`,
      enabled: doc.canUndo,
      run: undo,
    },
    redo: {
      label: doc.redoLabel ? `Redo ${doc.redoLabel}` : 'Redo',
      keys: `${mod}Y`,
      enabled: doc.canRedo,
      run: redo,
    },
    save: { label: 'Save', keys: `${mod}S`, enabled: doc.dirty, run: save },
  };
  const runAction = (a: Action | undefined) => {
    setMenu(null);
    if (a?.enabled) void a.run();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [role=dialog]')) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    let a: Action | undefined;
    if (ctrl && k === 'z') a = e.shiftKey ? actions.redo : actions.undo;
    else if (ctrl && k === 'y') a = actions.redo;
    else if (ctrl && k === 's') a = actions.save;
    else if (ctrl && k === 'g') a = e.shiftKey ? actions.ungroup : actions.group;
    else if (ctrl && k === 'd') a = actions.clone;
    else if (ctrl && k === '/') a = actions.disable;
    else if (ctrl && k === 'a') {
      e.preventDefault();
      const all = flatten(test.steps).map((s) => s.id);
      setSelection({ ids: all, anchor: all[0] ?? null, focus: all[all.length - 1] ?? null });
      return;
    } else if (e.key === 'Delete') a = actions.del;
    else if (e.key === 'F2') a = actions.rename;
    else if (e.key === 'F4' || (e.key === 'Enter' && !ctrl)) a = actions.edit;
    else if (e.key === 'Insert') a = actions.addAfter;
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveBy(e.key === 'ArrowUp' ? -1 : 1);
      return;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      focusBy(e.key === 'ArrowUp' ? -1 : 1);
      return;
    } else if (e.key === 'Escape') {
      setMenu(null);
      setSelection(EMPTY_SELECTION);
      return;
    } else return;
    e.preventDefault();
    runAction(a);
  };

  const button = (key: ActionKey) => {
    const a = actions[key];
    return (
      <button
        key={key}
        disabled={!a.enabled}
        title={a.keys ? `${a.label} (${a.keys})` : a.label}
        onClick={() => runAction(a)}
      >
        {key === 'undo' ? 'Undo' : key === 'redo' ? 'Redo' : a.label}
      </button>
    );
  };

  return (
    <article className="test-viewer" tabIndex={0} onKeyDown={onKeyDown} aria-label="Test editor">
      <h2>
        {test.name}
        {doc.dirty && (
          <span className="dirty" aria-label="unsaved changes" title="Unsaved changes">
            {' '}
            ●
          </span>
        )}
      </h2>
      <p className="muted">
        {path} · {test.id}
        {test.tags.length > 0 && ` · ${test.tags.join(', ')}`}
        {recording && ' · recording — new steps go after the selected step'}
      </p>
      {test.description && <p>{test.description}</p>}
      <div className="tree-toolbar" role="toolbar" aria-label="Step actions">
        {(['addBefore', 'addAfter', 'addChild'] as const).map(button)}
        <span className="sep" />
        {(['group', 'ungroup', 'clone', 'disable', 'del', 'edit'] as const).map(button)}
        <span className="sep" />
        {(['undo', 'redo', 'save'] as const).map(button)}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {test.steps.length === 0 && (
        <p className="muted">No steps yet — Add step or record with the Builder.</p>
      )}
      <StepTree
        test={test}
        selection={selection}
        onSelection={setSelection}
        onOp={(op) => void apply(op)}
        onEdit={setEditing}
        renaming={renaming}
        onRenameDone={() => setRenaming(null)}
        onContextMenu={(_id, x, y) => setMenu({ x, y })}
      />
      {menu && (
        <div
          className="menu-backdrop"
          onClick={() => setMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(null);
          }}
        >
          <ul
            role="menu"
            aria-label="Step menu"
            className="context-menu"
            style={{ left: menu.x, top: menu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            {(
              [
                'addBefore',
                'addAfter',
                'addChild',
                '-',
                'group',
                'ungroup',
                'clone',
                'disable',
                'del',
                '-',
                'rename',
                'edit',
              ] as const
            ).map((key: ActionKey | '-', i) =>
              key === '-' ? (
                <li key={`sep${i}`} role="separator" />
              ) : (
                <li
                  key={key}
                  role="menuitem"
                  aria-disabled={!actions[key].enabled}
                  onClick={() => runAction(actions[key])}
                >
                  {actions[key].label}
                  {actions[key].keys && <span className="muted"> {actions[key].keys}</span>}
                </li>
              ),
            )}
          </ul>
        </div>
      )}
      {palette && (
        <StepPalette
          where={palette.where}
          onPick={(t) => void pick(t)}
          onClose={() => setPalette(null)}
        />
      )}
      {editStep && (
        <StepYamlEditor
          key={editStep.id}
          step={editStep}
          onClose={() => setEditing(null)}
          onApply={async (step: Step) => {
            const s = await window.saral.docApply(root, path, {
              kind: 'replace',
              id: editStep.id,
              step,
            });
            done(s);
          }}
        />
      )}
    </article>
  );
}
