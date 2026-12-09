import { useMemo, useState } from 'react';
import type { FileKind } from '@saral/model';
import type { ProjectFileDto } from '../../../shared/ipc';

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
}

function Folder({
  label,
  dir,
  selected,
  onSelect,
  dirty,
  recovered,
}: { label: string; dir: Dir } & Omit<Props, 'files'>) {
  const [open, setOpen] = useState(true);
  return (
    <li role="treeitem" aria-expanded={open} aria-selected={false}>
      <button className="node folder" onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} {label}
      </button>
      {open && (
        <ul role="group">
          {[...dir.dirs].map(([name, d]) => (
            <Folder
              key={name}
              label={name}
              dir={d}
              selected={selected}
              onSelect={onSelect}
              dirty={dirty}
              recovered={recovered}
            />
          ))}
          {dir.files.map((f) => (
            <li key={f.path} role="treeitem" aria-selected={selected === f.path}>
              <button
                className={`node file${selected === f.path ? ' selected' : ''}`}
                onClick={() => onSelect(f.path)}
                title={f.path}
              >
                {f.path.split('/').pop()}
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
                {f.hasError && (
                  <span className="badge" aria-label="has errors">
                    !
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function ProjectExplorer({ files, selected, onSelect, dirty, recovered }: Props) {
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
    <ul role="tree" aria-label="Project explorer" className="tree">
      {groups.map((g) => (
        <Folder
          key={g.label}
          label={g.label}
          dir={g.dir}
          selected={selected}
          onSelect={onSelect}
          dirty={dirty}
          recovered={recovered}
        />
      ))}
    </ul>
  );
}
