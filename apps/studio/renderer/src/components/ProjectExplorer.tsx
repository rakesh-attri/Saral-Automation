import { useMemo, useState } from 'react';
import type { FileKind } from '@saral/model';
import type { GitFileStatus, ProjectFileDto } from '../../../shared/ipc';
import { GIT_STATUS_CLASS, GIT_STATUS_LABEL, GIT_STATUS_SHORT } from './GitPanel';
import { endExternalDrag, startTestDrag } from '../fieldDrag';

const GROUPS: { label: string; kinds: FileKind[]; prefix: string }[] = [
  { label: 'Tests', kinds: ['test'], prefix: 'tests/' },
  { label: 'Page Objects', kinds: ['pageObject'], prefix: 'pageobjects/' },
  { label: 'Data', kinds: ['data'], prefix: 'data/' },
  { label: 'Plans', kinds: ['plan'], prefix: 'plans/' },
  { label: 'Environments', kinds: ['environment'], prefix: 'environments/' },
  { label: 'Connections', kinds: ['connection'], prefix: 'connections/' },
  { label: 'Project', kinds: ['project'], prefix: '' },
];

interface Dir {
  dirs: Map<string, Dir>;
  files: ProjectFileDto[];
}

function buildTree(files: ProjectFileDto[], prefix: string): Dir {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.slice(prefix.length).split('/');
    parts.pop();
    let d = root;
    for (const p of parts) {
      let next = d.dirs.get(p);
      if (!next) d.dirs.set(p, (next = { dirs: new Map(), files: [] }));
      d = next;
    }
    d.files.push(f);
  }
  return root;
}

interface Props {
  files: ProjectFileDto[];
  selected: string | null;
  onSelect: (path: string) => void;
  /** Tests with unsaved changes. */
  dirty?: ReadonlySet<string> | undefined;
  /** Tests with recovered (autosaved) unsaved changes waiting for Restore / Discard. */
  recovered?: ReadonlySet<string> | undefined;
  /** Right-click a test or data file → Find Usages (Call Test / setup / data references). */
  onFindUsages?: ((path: string, kind: FileKind) => void) | undefined;
  /** Shows the context menu for a file (set by the explorer itself). */
  onMenu?: ((f: ProjectFileDto, x: number, y: number) => void) | undefined;
  /** Run view: run tests (a test, the selected tests) or a folder of tests. */
  onRun?: ((tests: string[], title: string) => void) | undefined;
  onRunFolder?: ((folder: string) => void) | undefined;
  /** Continue recording: opens the test in the Saral Recorder on its start page (M12a-3). */
  onContinueRecording?: ((path: string) => void) | undefined;
  /** Explorer filter: recently opened files (newest first) and favourites. */
  recent?: readonly string[] | undefined;
  favourites?: ReadonlySet<string> | undefined;
  onToggleFavourite?: ((path: string) => void) | undefined;
  /** Test files picked with Ctrl+click (Run selected); set by the explorer itself. */
  picked?: ReadonlySet<string> | undefined;
  onPick?: ((path: string) => void) | undefined;
  onFolderMenu?: ((path: string, x: number, y: number) => void) | undefined;
  /** Git panel: status letter per project file (M, A, ?, D …). */
  gitStatus?: ReadonlyMap<string, GitFileStatus['status']> | undefined;
  /** Right-click a test plan → Run plan. */
  onRunPlan?: ((path: string) => void) | undefined;
  /** New test plan (button above the tree). */
  onNewPlan?: (() => void) | undefined;
}

const TEST_EXT = '.test.yaml';

function FileRow({
  f,
  selected,
  onSelect,
  dirty,
  recovered,
  onMenu,
  favourites,
  onToggleFavourite,
  picked,
  onPick,
  gitStatus,
  showPath = false,
}: { f: ProjectFileDto; showPath?: boolean } & Omit<Props, 'files'>) {
  const name = f.path.split('/').pop() ?? f.path;
  // Tests show without `.test.yaml` (M12a-6); screen readers and the tooltip keep the full name.
  const ext = f.kind === 'test' && name.endsWith(TEST_EXT) ? TEST_EXT : '';
  const shown = ext ? name.slice(0, -ext.length) : name;
  const git = gitStatus?.get(f.path);
  return (
    <li role="treeitem" aria-selected={selected === f.path || (picked?.has(f.path) ?? false)}>
      <button
        className={`node file${selected === f.path ? ' selected' : ''}${picked?.has(f.path) ? ' picked' : ''}`}
        onClick={(e) => {
          if ((e.ctrlKey || e.metaKey) && f.kind === 'test' && onPick) onPick(f.path);
          else onSelect(f.path);
        }}
        title={f.kind === 'test' ? `${f.path} (drag onto a test to call it)` : f.path}
        draggable={f.kind === 'test'}
        onDragStart={f.kind === 'test' ? (e) => startTestDrag(e.dataTransfer, f.path) : undefined}
        onDragEnd={f.kind === 'test' ? () => endExternalDrag() : undefined}
        onContextMenu={
          onMenu
            ? (e) => {
                e.preventDefault();
                onMenu(f, e.clientX, e.clientY);
              }
            : undefined
        }
      >
        {showPath ? (
          f.path
        ) : (
          <>
            {shown}
            {ext && <span className="file-ext">{ext}</span>}
          </>
        )}
        {dirty?.has(f.path) && (
          <span className="dirty" aria-label="unsaved changes">
            {' '}
            ●
          </span>
        )}
        {recovered?.has(f.path) && (
          <span className="badge" aria-label="recovered changes" title="Recovered changes">
            ↺
          </span>
        )}
        {git && (
          <span
            className={`git-badge git-${GIT_STATUS_CLASS[git] ?? 'm'}`}
            aria-label={`git ${GIT_STATUS_LABEL[git] ?? ''}`}
            title={`Git: ${GIT_STATUS_LABEL[git] ?? git}`}
          >
            {GIT_STATUS_SHORT[git] ?? git}
          </span>
        )}
        {f.hasError && (
          <span className="badge" aria-label="has errors">
            !
          </span>
        )}
      </button>
      {onToggleFavourite && (
        <button
          className={`star${favourites?.has(f.path) ? ' on' : ''}`}
          aria-label="Favourite"
          title={`Favourite: ${name}`}
          aria-pressed={favourites?.has(f.path) ?? false}
          onClick={() => onToggleFavourite(f.path)}
        >
          {favourites?.has(f.path) ? '★' : '☆'}
        </button>
      )}
    </li>
  );
}

function Folder(props: { label: string; dir: Dir; path: string } & Omit<Props, 'files'>) {
  const { label, dir, path, onFolderMenu } = props;
  const [open, setOpen] = useState(true);
  return (
    <li role="treeitem" aria-expanded={open} aria-selected={false}>
      <button
        className="node folder"
        onClick={() => setOpen(!open)}
        onContextMenu={
          onFolderMenu && path.startsWith('tests')
            ? (e) => {
                e.preventDefault();
                onFolderMenu(path, e.clientX, e.clientY);
              }
            : undefined
        }
      >
        {open ? '▾' : '▸'} {label}
      </button>
      {open && (
        <ul role="group">
          {[...dir.dirs].map(([name, d]) => (
            <Folder key={name} {...props} label={name} dir={d} path={`${path}/${name}`} />
          ))}
          {dir.files.map((f) => (
            <FileRow key={f.path} {...props} f={f} />
          ))}
        </ul>
      )}
    </li>
  );
}

type FilterMode = 'all' | 'recent' | 'favourites';

export function ProjectExplorer(props: Props) {
  const { files, onFindUsages, onRun, onRunFolder, recent = [], favourites } = props;
  const [menu, setMenu] = useState<{ f: ProjectFileDto; x: number; y: number } | null>(null);
  const [folderMenu, setFolderMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<FilterMode>('all');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const pick = (path: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q && mode === 'all') return null;
    const byPath = new Map(files.map((f) => [f.path, f]));
    const base =
      mode === 'recent'
        ? recent.flatMap((p) => byPath.get(p) ?? [])
        : mode === 'favourites'
          ? files.filter((f) => favourites?.has(f.path))
          : files;
    return base.filter((f) => !q || f.path.toLowerCase().includes(q));
  }, [files, q, mode, recent, favourites]);
  const shared = {
    ...props,
    picked,
    onPick: onRun ? pick : undefined,
    onMenu:
      onFindUsages || onRun || props.onRunPlan
        ? (f: ProjectFileDto, x: number, y: number) => setMenu({ f, x, y })
        : undefined,
    onFolderMenu: onRunFolder
      ? (path: string, x: number, y: number) => setFolderMenu({ path, x, y })
      : undefined,
  };
  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({
        ...g,
        dir: buildTree(
          files.filter((f) => g.kinds.includes(f.kind)),
          g.prefix,
        ),
      })),
    [files],
  );
  return (
    <>
      <div className="explorer-filter" role="search" aria-label="Explorer filter">
        <input
          type="search"
          aria-label="Filter files"
          placeholder="Filter files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div role="radiogroup" aria-label="Show">
          {(
            [
              ['all', 'All'],
              ['recent', 'Recent'],
              ['favourites', 'Favourites'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              role="radio"
              aria-checked={mode === m}
              className={mode === m ? 'on' : undefined}
              onClick={() => setMode(m)}
            >
              {label}
            </button>
          ))}
        </div>
        {props.onNewPlan && (
          <button className="link" onClick={props.onNewPlan}>
            New test plan
          </button>
        )}
        {onRun && picked.size > 0 && (
          <div className="picked-bar">
            <button
              onClick={() => {
                onRun([...picked].sort(), `${picked.size} selected tests`);
                setPicked(new Set());
              }}
            >
              Run selected ({picked.size})
            </button>
            <button onClick={() => setPicked(new Set())}>Clear</button>
          </div>
        )}
      </div>
      {filtered ? (
        <ul role="tree" aria-label="Project explorer" className="tree">
          {filtered.length === 0 && (
            <li className="muted" role="none">
              {mode === 'favourites' && !q
                ? 'No favourites yet: star a file.'
                : mode === 'recent' && !q
                  ? 'No recently opened files.'
                  : 'No files match.'}
            </li>
          )}
          {filtered.map((f) => (
            <FileRow key={f.path} {...shared} f={f} showPath />
          ))}
        </ul>
      ) : (
        <ul role="tree" aria-label="Project explorer" className="tree">
          {groups.map((g) => (
            <Folder
              key={g.label}
              {...shared}
              label={g.label}
              dir={g.dir}
              path={g.prefix.replace(/\/$/, '')}
            />
          ))}
        </ul>
      )}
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
            aria-label="File menu"
            className="context-menu"
            style={{ left: menu.x, top: menu.y }}
          >
            {onRun && menu.f.kind === 'test' && (
              <li
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onRun([menu.f.path], menu.f.path);
                }}
              >
                Run
              </li>
            )}
            {props.onContinueRecording && menu.f.kind === 'test' && (
              <li
                role="menuitem"
                title="Open this test in the Saral Recorder on its start page and add steps"
                onClick={() => {
                  setMenu(null);
                  props.onContinueRecording?.(menu.f.path);
                }}
              >
                Continue recording
              </li>
            )}
            {props.onRunPlan && menu.f.kind === 'plan' && (
              <li
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  props.onRunPlan?.(menu.f.path);
                }}
              >
                Run plan
              </li>
            )}
            {(menu.f.kind === 'test' || menu.f.kind === 'data' || menu.f.kind === 'pageObject') &&
              onFindUsages && (
                <li
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    onFindUsages(menu.f.path, menu.f.kind);
                  }}
                >
                  Find Usages
                </li>
              )}
            {props.onToggleFavourite && (
              <li
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  props.onToggleFavourite?.(menu.f.path);
                }}
              >
                {favourites?.has(menu.f.path) ? 'Remove from favourites' : 'Add to favourites'}
              </li>
            )}
          </ul>
        </div>
      )}
      {folderMenu && (
        <div
          className="menu-backdrop"
          onClick={() => setFolderMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setFolderMenu(null);
          }}
        >
          <ul
            role="menu"
            aria-label="Folder menu"
            className="context-menu"
            style={{ left: folderMenu.x, top: folderMenu.y }}
          >
            <li
              role="menuitem"
              onClick={() => {
                setFolderMenu(null);
                onRunFolder?.(folderMenu.path);
              }}
            >
              Run folder
            </li>
          </ul>
        </div>
      )}
    </>
  );
}
