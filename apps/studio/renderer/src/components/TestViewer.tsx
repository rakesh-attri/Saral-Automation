import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  callDropStep,
  contextAt,
  defaultStep,
  describeType,
  objectDropStep,
  storedVariables,
  withDroppedField,
  findStep,
  flatten,
  isContainer,
  isDisabled,
  locate,
  newStepId,
  resolveEvidence,
  UiActionStepSchema,
  type DropTarget,
  type StepType,
  type TreeOp,
  type Usage,
  type UsageQuery,
} from '@saral/model';
import type { DocStateDto, DraftInfoDto, ModelErrorDto } from '../../../shared/ipc';
import { collapsibleIds, useCollapsed, visibleSteps } from '../uiState';
import type { ExistingStep } from './BuilderPanel';
import { ErrorList } from './ErrorList';
import { MetadataExplorer, UsageList } from './MetadataExplorer';
import { TestSettings } from './TestSettings';
import { EffectiveEvidenceContext, useProjectEvidence } from './EvidenceFields';
import { fieldDropStep } from '@saral/steps/builder';
import { PropertiesPanel } from './properties/PropertiesPanel';
import { StepPalette } from './StepPalette';
import { EMPTY_SELECTION, StepTree, describeStep, single, type TreeSelection } from './StepTree';

export { describePage, describeStep } from './StepTree';

interface ViewerProps {
  root: string;
  path: string;
  /** Shown in the header when the Builder records into this test. */
  recording?: boolean;
  selection?: TreeSelection;
  onSelection?: (s: TreeSelection) => void;
  /** A recovered draft was restored or discarded. */
  onDraftResolved?: () => void;
  /** Re-run Step: load the selected UI Action into the Saral Recorder's side panel. */
  onRerunStep?: (e: ExistingStep) => void;
  /** Find Usages result clicked: open that test with the step selected. */
  onOpenStep?: (path: string, stepId: string | null) => void;
  /** Files under `data/` (Test settings offers them for the Data source). */
  dataFiles?: readonly string[];
  /** Debugger: breakpoints, the paused step and Run to here. */
  debug?: TestDebugProps | undefined;
  /**
   * Docked Recorder: no title and path line (the window header shows them) and no properties
   * panel (steps are edited in the step card); the tree takes the whole width.
   */
  compact?: boolean;
}

export interface TestDebugProps {
  breakpoints: ReadonlySet<string>;
  onToggleBreakpoint: (id: string) => void;
  pausedStepId: string | null;
  /** Set while a debug run of this test is paused. */
  onRunToHere?: ((id: string) => void) | undefined;
  /** Last run's status per step (Docked Recorder). */
  stepStatus?: Readonly<Record<string, string>> | undefined;
  /** Run from step (Docked Recorder): a step-menu action. */
  onRunFrom?: ((id: string) => void) | undefined;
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
  onDraftResolved,
  onRerunStep,
  onOpenStep,
  dataFiles = [],
  compact = false,
  debug,
}: ViewerProps) {
  /** Test settings form shown above the tree. */
  const [settings, setSettings] = useState(false);
  /** Find Usages from the step menu (step type, variable). */
  const [usages, setUsages] = useState<{ title: string; list: Usage[] | null } | null>(null);
  /** Metadata Explorer docked beside the tree, for Field drops. */
  const [explorer, setExplorer] = useState(false);
  const [draft, setDraft] = useState<DraftInfoDto | null>(null);
  const [doc, setDoc] = useState<DocStateDto | null>(null);
  const [invalid, setInvalid] = useState<ModelErrorDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localSel, setLocalSel] = useState<TreeSelection>(EMPTY_SELECTION);
  const [palette, setPalette] = useState<{ to: DropTarget; where: string } | null>(null);
  /** "Edit as YAML" in the properties panel. */
  const [yaml, setYaml] = useState(false);
  /** Bumped to move keyboard focus into the properties form. */
  const [focusForm, setFocusForm] = useState<number | undefined>(undefined);
  /** Applies a form edit still waiting for its debounce (before Save, undo, tree edits). */
  const flushForm = useRef<(() => Promise<void>) | null>(null);
  const [formPending, setFormPending] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const selection = selProp ?? localSel;
  const setSelection = useCallback(
    (s: TreeSelection) => (onSelProp ?? setLocalSel)(s),
    [onSelProp],
  );

  const [collapsed, setCollapsed] = useCollapsed(root, path, doc?.test.steps ?? null);
  const projectEvidence = useProjectEvidence(root);
  const toggle = useCallback(
    (id: string, expand: boolean) => {
      const next = new Set(collapsed);
      if (expand) next.delete(id);
      else next.add(id);
      setCollapsed(next);
    },
    [collapsed, setCollapsed],
  );

  // A selected step inside a collapsed container (palette insert, undo, Builder) is revealed.
  const focusId = selection.focus;
  useEffect(() => {
    if (!doc || !focusId) return;
    const at = locate(doc.test.steps, focusId);
    const hidden = at?.ancestors.filter((a) => collapsed.has(a.id)) ?? [];
    if (hidden.length === 0) return;
    const next = new Set(collapsed);
    for (const a of hidden) next.delete(a.id);
    setCollapsed(next);
  }, [doc, focusId, collapsed, setCollapsed]);

  useEffect(() => {
    let live = true;
    window.saral
      .docOpen(root, path)
      .then((r) => {
        if (!live) return;
        if (r.ok) {
          setDoc(r.state);
          setDraft(r.draft ?? null);
        } else setInvalid(r.error);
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
  const send = (op: TreeOp) =>
    window.saral.docApply(root, path, op).then(done, (e: unknown) => {
      fail(e);
      return null;
    });
  /**
   * A Properties edit: applied without moving the selection. Its apply can land after the user
   * clicked another step (that click flushes it), which must stay selected (B12).
   */
  const sendEdit = (op: TreeOp) =>
    window.saral.docApply(root, path, op).then(
      (s) => {
        setDoc(s);
        setError(null);
        return s;
      },
      (e: unknown) => {
        fail(e);
        return null;
      },
    );
  const flushed = async () => {
    await flushForm.current?.();
  };
  const apply = async (op: TreeOp) => {
    await flushed();
    return send(op);
  };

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
    await apply({ kind: 'insert', step, to: palette.to });
    // Placeholder values: fill them in the properties form right away.
    setYaml(false);
    setFocusForm((n) => (n ?? 0) + 1);
  };
  const findUsages = (title: string, q: UsageQuery) => {
    setMenu(null);
    setUsages({ title, list: null });
    void flushed()
      .then(() => window.saral.findUsages(root, q))
      .then(
        (list) => setUsages({ title, list }),
        (e: unknown) => {
          setUsages(null);
          fail(e);
        },
      );
  };
  /** Call by drag: the called test's inputs and outputs become the Call Test's. */
  const dropTest = async (testPath: string, to: DropTarget) => {
    const r = await window.saral.readTest(root, testPath).catch(() => null);
    const step = callDropStep(testPath, r?.ok ? r.test : null, newStepId(test));
    await apply({ kind: 'insert', step, to });
    setYaml(false);
    setFocusForm((n) => (n ?? 0) + 1);
  };
  const resolveDraft = async (restore: boolean) => {
    try {
      if (restore) done(await window.saral.docRestoreDraft(root, path));
      else await window.saral.docDiscardDraft(root, path);
      setDraft(null);
      onDraftResolved?.();
    } catch (e) {
      fail(e);
    }
  };
  const undo = () => flushed().then(() => window.saral.docUndo(root, path).then(done, fail));
  const redo = () => flushed().then(() => window.saral.docRedo(root, path).then(done, fail));
  const save = () => flushed().then(() => window.saral.docSave(root, path).then(done, fail));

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
    const order = visibleSteps(test.steps, collapsed).map((s) => s.id);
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
    | 'yaml'
    | 'rerun'
    | 'runFrom'
    | 'expandAll'
    | 'collapseAll'
    | 'undo'
    | 'redo'
    | 'save';
  const rerunPage = one ? (findStep(test.steps, one.id)?.pageStep?.page ?? null) : null;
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
    edit: {
      label: 'Edit properties',
      keys: 'F4',
      enabled: !!one,
      run: () => setFocusForm((n) => (n ?? 0) + 1),
    },
    yaml: {
      label: yaml ? 'Edit as form' : 'Edit as YAML',
      keys: `${mod}Shift+E`,
      enabled: !!one,
      run: () => setYaml((y) => !y),
    },
    rerun: {
      label: 'Re-run Step',
      enabled: !!recording && !!onRerunStep && one?.type === 'ui.action' && !!rerunPage,
      run: async () => {
        if (one?.type !== 'ui.action' || !rerunPage || !onRerunStep) return;
        await flushForm.current?.();
        onRerunStep({ stepId: one.id, step: one, pageContext: rerunPage });
      },
    },
    runFrom: {
      label: 'Run from here',
      enabled: !!debug?.onRunFrom && !!one,
      run: async () => {
        if (!one || !debug?.onRunFrom) return;
        await flushForm.current?.();
        debug.onRunFrom(one.id);
      },
    },
    expandAll: {
      label: 'Expand all',
      keys: `${mod}Shift+]`,
      enabled: collapsed.size > 0,
      run: () => setCollapsed(new Set()),
    },
    collapseAll: {
      label: 'Collapse all',
      keys: `${mod}Shift+[`,
      enabled: collapsibleIds(test.steps).some((id) => !collapsed.has(id)),
      run: () => setCollapsed(new Set(collapsibleIds(test.steps))),
    },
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
    save: { label: 'Save', keys: `${mod}S`, enabled: doc.dirty || formPending, run: save },
  };
  const runAction = (a: Action | undefined) => {
    setMenu(null);
    if (a?.enabled) void a.run();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (t.closest('input, textarea, select, button, [role=dialog], .props-panel')) {
      // Inside a form only Save and the YAML toggle reach the editor.
      if (!t.closest('[role=dialog]') && ctrl && (k === 's' || (e.shiftKey && k === 'e'))) {
        e.preventDefault();
        runAction(k === 's' ? actions.save : actions.yaml);
      }
      return;
    }
    let a: Action | undefined;
    if (ctrl && k === 'z') a = e.shiftKey ? actions.redo : actions.undo;
    else if (ctrl && k === 'y') a = actions.redo;
    else if (ctrl && k === 's') a = actions.save;
    else if (ctrl && k === 'g') a = e.shiftKey ? actions.ungroup : actions.group;
    else if (ctrl && e.shiftKey && k === 'e') a = actions.yaml;
    else if (ctrl && e.shiftKey && (e.key === ']' || e.key === '}' || e.code === 'BracketRight'))
      a = actions.expandAll;
    else if (ctrl && e.shiftKey && (e.key === '[' || e.key === '{' || e.code === 'BracketLeft'))
      a = actions.collapseAll;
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
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey) {
      e.preventDefault();
      const at = selection.focus ? locate(test.steps, selection.focus) : null;
      if (!at) return;
      const s = at.step;
      const kids = isContainer(s) && s.steps.length > 0;
      if (e.key === 'ArrowLeft') {
        if (kids && !collapsed.has(s.id)) toggle(s.id, false);
        else {
          const parent = at.ancestors[at.ancestors.length - 1];
          if (parent) setSelection(single(parent.id));
        }
      } else if (kids && collapsed.has(s.id)) toggle(s.id, true);
      else if (kids && isContainer(s) && s.steps[0]) setSelection(single(s.steps[0].id));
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

  const effectiveEvidence = resolveEvidence({ test: test.evidence, project: projectEvidence });

  return (
    <EffectiveEvidenceContext.Provider value={effectiveEvidence}>
      <article
        className={`test-viewer${compact ? ' compact' : ''}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        aria-label="Test editor"
      >
        {!compact && (
          <>
            <h2 className="truncate" title={test.name}>
              {test.name}
              {doc.dirty && (
                <span className="dirty" aria-label="unsaved changes" title="Unsaved changes">
                  {' '}
                  ●
                </span>
              )}
            </h2>
            <p className="muted truncate test-path" title={`${path} · ${test.id}`}>
              {path} · {test.id}
              {test.tags.length > 0 && ` · ${test.tags.join(', ')}`}
              {recording && ' · recording — new steps go after the selected step'}
            </p>
            {test.description && <p>{test.description}</p>}
          </>
        )}
        {compact ? (
          // Docked Recorder: the everyday actions; the rest are in the step menu (right-click).
          <div className="tree-toolbar" role="toolbar" aria-label="Step actions">
            {button('addAfter')}
            {button('del')}
            {recording && onRerunStep && button('rerun')}
            {debug?.onRunFrom && button('runFrom')}
            <span className="sep" />
            {(['undo', 'redo', 'save'] as const).map(button)}
          </div>
        ) : (
          <div className="tree-toolbar" role="toolbar" aria-label="Step actions">
            <span className="toolbar-group">
              {(['addBefore', 'addAfter', 'addChild'] as const).map(button)}
            </span>
            <span className="toolbar-group">
              {(['group', 'ungroup', 'clone', 'disable', 'del', 'yaml'] as const).map(button)}
              {recording && onRerunStep && button('rerun')}
              {debug?.onRunFrom && button('runFrom')}
            </span>
            <span className="toolbar-group">
              {(['expandAll', 'collapseAll'] as const).map(button)}
              <button
                aria-pressed={explorer}
                title="Drag fields onto a UI Page Context or an API step, objects onto the tree"
                onClick={() => setExplorer((x) => !x)}
              >
                Metadata Explorer
              </button>
              <button aria-pressed={settings} onClick={() => setSettings((x) => !x)}>
                Test settings
              </button>
            </span>
            <span className="toolbar-group">{(['undo', 'redo', 'save'] as const).map(button)}</span>
          </div>
        )}
        {draft && (
          <div className="draft-banner" role="group" aria-label="Recovered changes">
            <span>
              Unsaved changes from {new Date(draft.savedAt).toLocaleString()} were recovered.
            </span>
            {draft.stale && (
              <span className="warn">
                The file changed on disk since — restoring replaces those changes.
              </span>
            )}
            {draft.error ? (
              <ErrorList title="The recovered changes are no longer valid" errors={[draft.error]} />
            ) : (
              <button onClick={() => void resolveDraft(true)}>Restore</button>
            )}
            <button onClick={() => void resolveDraft(false)}>Discard</button>
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {test.steps.length === 0 && (
          <p className="muted">No steps yet — Add step or record with the Saral Recorder.</p>
        )}
        {settings && (
          <TestSettings
            root={root}
            test={test}
            dataFiles={dataFiles}
            onApply={send}
            onClose={() => setSettings(false)}
          />
        )}
        {usages && (
          <UsageList
            title={usages.title}
            list={usages.list}
            onClose={() => setUsages(null)}
            onOpen={onOpenStep}
          />
        )}
        <div className="editor-split">
          <StepTree
            test={test}
            selection={selection}
            onSelection={setSelection}
            onOp={(op) => void apply(op)}
            onEdit={() =>
              // Docked Recorder: a double-clicked UI Action opens in the step card.
              compact ? void actions.rerun.run() : setFocusForm((n) => (n ?? 0) + 1)
            }
            renaming={renaming}
            onRenameDone={() => setRenaming(null)}
            onContextMenu={(_id, x, y) => setMenu({ x, y })}
            collapsed={collapsed}
            onToggle={toggle}
            breakpoints={debug?.breakpoints}
            onToggleBreakpoint={debug?.onToggleBreakpoint}
            pausedStepId={debug?.pausedStepId}
            stepStatus={debug?.stepStatus}
            onFieldDrop={(d, action) => {
              if ('insert' in action) {
                void apply({
                  kind: 'insert',
                  step: UiActionStepSchema.parse(fieldDropStep(d, newStepId(test))),
                  to: action.insert,
                });
                return;
              }
              const target = locate(test.steps, action.addField)?.step;
              if (target)
                void apply({
                  kind: 'replace',
                  id: target.id,
                  step: withDroppedField(target, d.field),
                  field: d.field,
                });
            }}
            onObjectDrop={(object, to) => {
              const r = objectDropStep(test, object, to, newStepId(test));
              if ('step' in r)
                void apply({ kind: 'insert', step: r.step, to }).then(() =>
                  setFocusForm((n) => (n ?? 0) + 1),
                );
            }}
            onTestDrop={(testPath, to) => void dropTest(testPath, to)}
          />
          {explorer && <MetadataExplorer root={root} docked onOpenStep={onOpenStep} />}
          {!compact && (
            <PropertiesPanel
              root={root}
              test={test}
              ids={ids}
              onApply={sendEdit}
              flushRef={flushForm}
              onPending={setFormPending}
              onSelect={(id) => setSelection(single(id))}
              focusToken={focusForm}
              yaml={yaml}
              onYaml={setYaml}
            />
          )}
        </div>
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
                  // Docked Recorder: no properties panel to edit in.
                  ...(compact ? [] : (['edit', 'yaml'] as const)),
                  ...(recording && onRerunStep ? (['rerun'] as const) : []),
                  ...(debug?.onRunFrom ? (['runFrom'] as const) : []),
                  '-',
                  'expandAll',
                  'collapseAll',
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
              {one && <li role="separator" />}
              {one && debug && (
                <li
                  role="menuitem"
                  onClick={() => {
                    debug.onToggleBreakpoint(one.id);
                    setMenu(null);
                  }}
                >
                  {debug.breakpoints.has(one.id) ? 'Remove breakpoint' : 'Add breakpoint'}
                </li>
              )}
              {one && debug?.onRunToHere && (
                <li
                  role="menuitem"
                  onClick={() => {
                    debug.onRunToHere?.(one.id);
                    setMenu(null);
                  }}
                >
                  Run to here
                </li>
              )}
              {one && (
                <li
                  role="menuitem"
                  onClick={() =>
                    findUsages(`${describeType(one.type)} steps`, {
                      kind: 'stepType',
                      type: one.type,
                    })
                  }
                >
                  Find Usages of {describeType(one.type)} steps
                </li>
              )}
              {one &&
                [...new Set(storedVariables(one))].map((v) => (
                  <li
                    key={`var:${v}`}
                    role="menuitem"
                    onClick={() => findUsages(`variable ${v}`, { kind: 'variable', name: v })}
                  >
                    Find Usages of variable {v}
                  </li>
                ))}
              {one?.type === 'callTest' && (
                <li
                  role="menuitem"
                  onClick={() => findUsages(one.test, { kind: 'reusableTest', path: one.test })}
                >
                  Find Usages of {one.test}
                </li>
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
      </article>
    </EffectiveEvidenceContext.Provider>
  );
}
