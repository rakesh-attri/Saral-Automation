import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  ComponentKind,
  FieldMeta,
  LayoutMeta,
  LayoutMode,
  ObjectMeta,
  ObjectSummary,
} from '@saral/model';
import type { MetadataStatusDto, ReloadResultDto, SearchHitDto } from '../../../shared/ipc';
import type { Usage } from '@saral/model';
import { valueTypeOfField, type FieldDrop } from '@saral/steps/builder';
import { endFieldDrag, startFieldDrag, startObjectDrag } from '../fieldDrag';
import { ElementInfo } from './ElementInfo';
import { ReloadCacheDialog } from './ReloadCacheDialog';
import { EmptyState } from './ui/EmptyState';

interface Props {
  root: string;
  /** Docked beside the test editor: the tree only (no detail pane), for Field drops. */
  docked?: boolean;
  /** Find Usages result clicked: open that file, with the step selected. */
  onOpenStep?: ((path: string, stepId: string | null) => void) | undefined;
}

type Detail =
  | { kind: 'field'; object: ObjectMeta; field: FieldMeta }
  | { kind: 'layout'; layout: LayoutMeta }
  | { kind: 'info'; title: string; rows: [string, string][] };

const COMPONENT_GROUPS: { kind: ComponentKind; label: string }[] = [
  { kind: 'app', label: 'Apps' },
  { kind: 'flexipage', label: 'Lightning Pages' },
  { kind: 'lwc', label: 'LWC' },
  { kind: 'aura', label: 'Aura' },
  { kind: 'vf', label: 'VF' },
];
const MODES: LayoutMode[] = ['Create', 'Edit', 'View'];
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Expandable tree node whose children load on first expand. */
function Branch({
  label,
  load,
  defaultOpen = false,
  dragObject,
}: {
  label: string;
  load: () => Promise<ReactNode>;
  defaultOpen?: boolean;
  /** Object drop: the object this branch drags onto the step tree. */
  dragObject?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [body, setBody] = useState<ReactNode>(null);
  const [loading, setLoading] = useState(defaultOpen);
  const started = useRef(false);
  const begin = () => {
    if (started.current) return;
    started.current = true;
    load()
      .then(setBody)
      .catch((e: unknown) => setBody(<li className="error">{errText(e)}</li>))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    if (defaultOpen) begin();
  });
  return (
    <li>
      <button
        className="node"
        aria-expanded={open}
        draggable={!!dragObject}
        title={dragObject ? 'Drag onto the step tree to add a Salesforce Create' : undefined}
        onDragStart={dragObject ? (e) => startObjectDrag(e.dataTransfer, dragObject) : undefined}
        onDragEnd={dragObject ? () => endFieldDrag() : undefined}
        onClick={() => {
          if (!open && !started.current) {
            setLoading(true);
            begin();
          }
          setOpen(!open);
        }}
      >
        {open ? '▾' : '▸'} {label}
      </button>
      {open && <ul>{loading ? <li className="muted">Loading…</li> : body}</ul>}
    </li>
  );
}

function Leaf({
  label,
  sub,
  onClick,
  drag,
  onMenu,
}: {
  label: string;
  sub?: string;
  onClick: () => void;
  /** Field drop: the field this leaf drags onto the step tree. */
  drag?: FieldDrop;
  /** Right-click (Find Usages). */
  onMenu?: (x: number, y: number) => void;
}) {
  return (
    <li>
      <button
        className="node"
        onClick={onClick}
        draggable={!!drag}
        onDragStart={drag ? (e) => startFieldDrag(e.dataTransfer, drag) : undefined}
        onDragEnd={drag ? () => endFieldDrag() : undefined}
        onContextMenu={
          onMenu
            ? (e) => {
                e.preventDefault();
                onMenu(e.clientX, e.clientY);
              }
            : undefined
        }
      >
        {label}
        {sub && <span className="muted"> {sub}</span>}
      </button>
    </li>
  );
}

export function MetadataExplorer({ root, docked = false, onOpenStep }: Props) {
  /** Right-click menu on a field: Find Usages. */
  const [menu, setMenu] = useState<{ x: number; y: number; object: string; field: string } | null>(
    null,
  );
  const [usages, setUsages] = useState<{ title: string; list: Usage[] | null } | null>(null);
  const [conns, setConns] = useState<string[]>([]);
  const [conn, setConn] = useState<string | null>(null);
  const [status, setStatus] = useState<MetadataStatusDto | null>(null);
  const [objects, setObjects] = useState<ObjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHitDto[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reloadOpen, setReloadOpen] = useState(false);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    void window.saral.listConnections(root).then((list) => {
      const names = list.map((c) => c.connection.name);
      setConns(names);
      setConn((c) => c ?? names[0] ?? null);
    });
  }, [root]);

  useEffect(() => {
    if (!conn) return;
    let live = true;
    window.saral
      .metadataStatus(root, conn)
      .then((s) => {
        if (!live) return;
        setStatus(s);
        return window.saral.metadataObjects(root, conn).then((o) => live && setObjects(o));
      })
      .catch((e: unknown) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [root, conn, generation]);

  useEffect(
    () =>
      window.saral.onMetadataProgress((e) => {
        if (e.root === root && e.conn === conn)
          setStatus((s) => (s ? { ...s, warmUp: e.progress } : s));
      }),
    [root, conn],
  );

  /** The query the current `hits` answer (the hint waits for the answer). */
  const [searched, setSearched] = useState('');
  useEffect(() => {
    if (!conn || !query.trim()) return;
    let live = true;
    const t = setTimeout(() => {
      void window.saral.metadataSearch(root, conn, query).then((h) => {
        if (!live) return;
        setHits(h.filter((x) => x.kind === 'field'));
        setSearched(query);
      });
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [root, conn, query]);

  const visibleObjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (objects ?? []).filter((o) => o.layoutable);
    return q
      ? list.filter((o) => o.apiName.toLowerCase().includes(q) || o.label.toLowerCase().includes(q))
      : list;
  }, [objects, query]);

  const resetView = () => {
    setObjects(null);
    setError(null);
    setDetail(null);
  };

  if (!conn)
    return (
      <p className="muted">Add a connection first (Connections panel), then browse its org.</p>
    );
  const c = conn;

  const findFieldUsages = (object: string, field: string) => {
    setMenu(null);
    const title = `${object}.${field}`;
    setUsages({ title, list: null });
    window.saral
      .findUsages(root, { kind: 'field', object, field })
      .then((list) => setUsages({ title, list }))
      .catch((e: unknown) => setError(errText(e)));
  };
  const fieldMenu = (object: string, field: string) => (x: number, y: number) =>
    setMenu({ x, y, object, field });
  const drag = (object: string, field: string, dataType: string): FieldDrop => ({
    object,
    field,
    valueType: valueTypeOfField({ dataType }),
  });

  const showField = async (object: string, field: string) => {
    const o = await window.saral.metadataObject(root, c, object);
    const f = o.fields.find((x) => x.apiName === field);
    if (f) setDetail({ kind: 'field', object: o, field: f });
  };

  const objectBranch = (o: ObjectSummary) => (
    <Branch
      key={`${generation}:${o.apiName}`}
      label={`${o.label} (${o.apiName})`}
      dragObject={o.apiName}
      load={async () => {
        const meta = await window.saral.metadataObject(root, c, o.apiName);
        return (
          <>
            <Branch
              label={`Fields (${meta.fields.length})`}
              load={async () =>
                meta.fields.map((f) => (
                  <Leaf
                    key={f.apiName}
                    label={f.label}
                    sub={`${f.apiName} · ${f.dataType}`}
                    onClick={() => setDetail({ kind: 'field', object: meta, field: f })}
                    drag={drag(meta.apiName, f.apiName, f.dataType)}
                    onMenu={fieldMenu(meta.apiName, f.apiName)}
                  />
                ))
              }
            />
            <Branch
              label={`Record Types (${meta.recordTypes.length})`}
              load={async () =>
                meta.recordTypes.map((r) => (
                  <Leaf
                    key={r.id}
                    label={r.name}
                    sub={r.id}
                    onClick={() =>
                      setDetail({
                        kind: 'info',
                        title: r.name,
                        rows: [
                          ['Id', r.id],
                          ['Master', String(r.master)],
                          ['Available', String(r.available)],
                          ['Default for user', String(r.defaultForUser)],
                        ],
                      })
                    }
                  />
                ))
              }
            />
            <Branch
              label="Layouts"
              load={async () =>
                MODES.map((m) => (
                  <Leaf
                    key={m}
                    label={m === 'Create' ? 'Create (New)' : m}
                    onClick={() =>
                      void window.saral
                        .metadataLayout(root, c, meta.apiName, m, null)
                        .then((layout) => setDetail({ kind: 'layout', layout }))
                        .catch((e: unknown) => setError(errText(e)))
                    }
                  />
                ))
              }
            />
            <Branch
              label="Actions"
              load={async () => {
                const actions = await window.saral.metadataActions(root, c, meta.apiName);
                return actions.length
                  ? actions.map((a) => (
                      <Leaf
                        key={a.apiName}
                        label={a.label}
                        sub={`${a.apiName} · ${a.type}`}
                        onClick={() =>
                          setDetail({
                            kind: 'info',
                            title: a.label,
                            rows: [
                              ['API name', a.apiName],
                              ['Type', a.type],
                              ['Source', a.source],
                            ],
                          })
                        }
                      />
                    ))
                  : [
                      <li key="none" className="muted">
                        None
                      </li>,
                    ];
              }}
            />
          </>
        );
      }}
    />
  );

  const warm = status?.warmUp;
  return (
    <div className={`metadata-explorer${docked ? ' docked' : ''}`} aria-label="Metadata Explorer">
      <div className="metadata-explorer-tree">
        <div className="toolbar">
          <select
            aria-label="Connection"
            value={c}
            onChange={(e) => {
              resetView();
              setConn(e.target.value);
            }}
          >
            {conns.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <button onClick={() => setReloadOpen(true)}>Sync Metadata…</button>
        </div>
        {status && (
          <p className="muted small">
            {status.orgName} · {status.orgId}
            {warm && warm.done < warm.total && ` · warming up ${warm.done}/${warm.total}`}
          </p>
        )}
        {status && !status.lastSync && status.cachedObjects === 0 && (
          <EmptyState
            title="No metadata yet"
            action="Sync Metadata"
            onAction={() => setReloadOpen(true)}
          >
            Sync Metadata copies the org’s objects, fields, layouts and apps to this computer, so
            Studio can name fields in steps and find them on the page.
          </EmptyState>
        )}
        <input
          type="search"
          placeholder="Search objects and fields"
          aria-label="Search metadata"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {error && <p className="error">{error}</p>}
        {query.trim() && hits.length > 0 && (
          <ul className="tree" aria-label="Field matches">
            {hits.map((h) =>
              h.kind === 'field' ? (
                <Leaf
                  key={`${h.object}.${h.field}`}
                  label={`${h.object}.${h.label}`}
                  sub={`${h.field} · ${h.dataType}`}
                  onClick={() => void showField(h.object, h.field)}
                  drag={drag(h.object, h.field, h.dataType)}
                  onMenu={fieldMenu(h.object, h.field)}
                />
              ) : null,
            )}
          </ul>
        )}
        {query.trim() && searched === query && hits.length === 0 && (
          <p className="muted" role="note" aria-label="Search hint">
            No field matches. Fields are searched in the objects opened so far; to search another
            object, start with the object name, e.g. &quot;Lead Status&quot;.
          </p>
        )}
        <ul className="tree" aria-label="Org metadata">
          {objects === null && !error ? (
            <li className="muted">Loading objects…</li>
          ) : (
            <Branch
              key={`objects:${generation}:${query}`}
              label={`Objects (${visibleObjects.length})`}
              defaultOpen
              load={async () => visibleObjects.map(objectBranch)}
            />
          )}
          {COMPONENT_GROUPS.map((g) => (
            <Branch
              key={`${generation}:${g.kind}`}
              label={g.label}
              load={async () => {
                const q = query.trim().toLowerCase();
                const list = (await window.saral.metadataComponents(root, c, g.kind)).filter(
                  (x) =>
                    !q || x.name.toLowerCase().includes(q) || x.label.toLowerCase().includes(q),
                );
                return list.length
                  ? list.map((x) => (
                      <Leaf
                        key={x.id}
                        label={x.label}
                        sub={x.name}
                        onClick={() =>
                          setDetail({
                            kind: 'info',
                            title: x.label,
                            rows: [
                              ['Name', x.name],
                              ['Id', x.id],
                              ...(x.object ? [['Object', x.object] as [string, string]] : []),
                              ...(x.subtype ? [['Type', x.subtype] as [string, string]] : []),
                              ...(x.lastModified
                                ? [['Last modified', x.lastModified] as [string, string]]
                                : []),
                            ],
                          })
                        }
                      />
                    ))
                  : [
                      <li key="none" className="muted">
                        None
                      </li>,
                    ];
              }}
            />
          ))}
        </ul>
      </div>
      {menu && (
        <div className="menu-backdrop" onClick={() => setMenu(null)}>
          <ul
            role="menu"
            aria-label="Field menu"
            className="context-menu"
            style={{ left: menu.x, top: menu.y }}
          >
            <li role="menuitem" onClick={() => findFieldUsages(menu.object, menu.field)}>
              Find Usages
            </li>
          </ul>
        </div>
      )}
      {usages && (
        <UsageList
          title={usages.title}
          list={usages.list}
          onClose={() => setUsages(null)}
          onOpen={onOpenStep}
        />
      )}
      {!docked && (
        <div className="metadata-explorer-detail">
          {detail?.kind === 'field' && (
            <ElementInfo
              key={`${detail.object.apiName}.${detail.field.apiName}`}
              root={root}
              conn={c}
              object={detail.object}
              field={detail.field}
            />
          )}
          {detail?.kind === 'layout' && <LayoutView layout={detail.layout} />}
          {detail?.kind === 'info' && (
            <div>
              <h3>{detail.title}</h3>
              <dl>
                {detail.rows.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {!detail && (
            <p className="muted">
              Select a field, layout or component. Drag a field onto a test&apos;s UI Page Context,
              or right-click it for Find Usages.
            </p>
          )}
        </div>
      )}
      {reloadOpen && (
        <ReloadCacheDialog
          root={root}
          conn={c}
          onClose={(r: ReloadResultDto | null) => {
            setReloadOpen(false);
            if (r) {
              resetView();
              setGeneration((g) => g + 1);
            }
          }}
        />
      )}
    </div>
  );
}

function LayoutView({ layout }: { layout: LayoutMeta }) {
  return (
    <div aria-label="Layout">
      <h3>
        {layout.object} · {layout.mode === 'Create' ? 'New' : layout.mode} layout
      </h3>
      {layout.sections.map((s) => (
        <section key={s.id} className="layout-section">
          <h4>{s.heading || <span className="muted">(no heading)</span>}</h4>
          <table>
            <tbody>
              {s.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((item, j) => (
                    <td key={j}>
                      {item.fields.length ? (
                        <>
                          {item.label}
                          {item.required && <span className="error"> *</span>}
                          <div className="muted small">{item.fields.join(', ')}</div>
                        </>
                      ) : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

/** Find Usages results; a click opens the test with the step selected. */
export function UsageList({
  title,
  list,
  onClose,
  onOpen,
}: {
  title: string;
  list: Usage[] | null;
  onClose: () => void;
  onOpen?: ((path: string, stepId: string | null) => void) | undefined;
}) {
  return (
    <section className="usages" aria-label={`Usages of ${title}`}>
      <header>
        <strong>Usages of {title}</strong>
        {list && <span className="muted"> · {list.length}</span>}
        <span className="spacer" />
        <button onClick={onClose}>Close</button>
      </header>
      {list === null ? (
        <p className="muted">Searching…</p>
      ) : list.length === 0 ? (
        <p className="muted">No test, connection or environment references it.</p>
      ) : (
        <ul>
          {list.map((u, i) => (
            <li key={`${u.path}:${u.stepId ?? ''}:${i}`}>
              <button
                className="node"
                disabled={!onOpen}
                onClick={() => onOpen?.(u.path, u.stepId)}
              >
                {u.path}
                {u.stepId && <code> {u.stepId}</code>} · {u.what}
                {u.trail.length > 0 && (
                  <span className="muted small"> ({u.trail.join(' › ')})</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
