import { useEffect, useState } from 'react';
import type { PageObject, PoElement, PoLocator, PoTable } from '@saral/model';
import type { PageObjectDto } from '../../../shared/ipc';

const KINDS: PoLocator['kind'][] = ['id', 'label', 'text', 'css', 'xpath', 'js', 'shadowPath'];
const VALUE_TYPES: PoElement['valueType'][] = [
  'text',
  'number',
  'checkbox',
  'select',
  'date',
  'button',
  'link',
];
const WAITS: PoElement['waits']['before'][] = ['auto', 'none', 'visible', 'enabled', 'pageLoad'];

/** `shadowPath` is edited as `host >> inner`; the others as plain text. */
const locText = (l: PoLocator) => (Array.isArray(l.value) ? l.value.join(' >> ') : l.value);
function withText(kind: PoLocator['kind'], text: string): PoLocator {
  if (kind === 'shadowPath')
    return {
      kind,
      value: text
        .split('>>')
        .map((s) => s.trim())
        .filter(Boolean),
    };
  return { kind, value: text };
}

/** Ranked locator list: kind + value, move up, remove, add. */
export function LocatorList({
  locators,
  onChange,
  counts,
}: {
  locators: PoLocator[];
  onChange: (next: PoLocator[]) => void;
  /** Test locator results, same order (optional). */
  counts?: (number | null)[] | undefined;
}) {
  const set = (i: number, l: PoLocator) => onChange(locators.map((x, j) => (j === i ? l : x)));
  return (
    <table className="po-locators" aria-label="Locators">
      <tbody>
        {locators.map((l, i) => (
          <tr key={i} className={counts?.[i] === 1 ? 'hit' : undefined}>
            <td>{i + 1}</td>
            <td>
              <select
                aria-label={`Locator ${i + 1} kind`}
                value={l.kind}
                onChange={(e) => set(i, withText(e.target.value as PoLocator['kind'], locText(l)))}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </td>
            <td>
              <input
                aria-label={`Locator ${i + 1} value`}
                value={locText(l)}
                onChange={(e) => set(i, withText(l.kind, e.target.value))}
              />
            </td>
            {counts && <td aria-label={`Locator ${i + 1} matches`}>{counts[i] ?? '–'}</td>}
            <td>
              <button
                type="button"
                disabled={i === 0}
                title="Rank higher"
                onClick={() => {
                  const n = [...locators];
                  [n[i - 1], n[i]] = [n[i] as PoLocator, n[i - 1] as PoLocator];
                  onChange(n);
                }}
              >
                ↑
              </button>
              <button
                type="button"
                title="Remove"
                disabled={locators.length === 1}
                onClick={() => onChange(locators.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={5}>
            <button
              type="button"
              onClick={() => onChange([...locators, { kind: 'css', value: '' }])}
            >
              Add locator
            </button>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

function ElementForm({
  el,
  saved,
  onChange,
  onRemove,
  onUsages,
  onRename,
}: {
  el: PoElement;
  /** Saved in the file: renaming goes through Rename everywhere (tests are rewritten). */
  saved: boolean;
  onChange: (e: PoElement) => void;
  onRemove: () => void;
  onUsages: () => void;
  onRename: (to: string) => void;
}) {
  const [renameTo, setRenameTo] = useState<string | null>(null);
  return (
    <fieldset className="po-element" aria-label={`Element ${el.name}`}>
      <legend>{el.name}</legend>
      {saved ? (
        renameTo === null ? (
          <button type="button" onClick={() => setRenameTo(el.name)}>
            Rename everywhere
          </button>
        ) : (
          <span>
            <input
              aria-label="New element name"
              value={renameTo}
              onChange={(e) => setRenameTo(e.target.value)}
            />
            <button
              type="button"
              onClick={() => {
                onRename(renameTo);
                setRenameTo(null);
              }}
            >
              Rename
            </button>
          </span>
        )
      ) : (
        <label>
          Name <input value={el.name} onChange={(e) => onChange({ ...el, name: e.target.value })} />
        </label>
      )}
      <label>
        Label{' '}
        <input
          value={el.label ?? ''}
          onChange={(e) => {
            const { label: _drop, ...rest } = el;
            void _drop;
            onChange(e.target.value ? { ...rest, label: e.target.value } : rest);
          }}
        />
      </label>
      <label>
        Value type{' '}
        <select
          value={el.valueType}
          onChange={(e) => onChange({ ...el, valueType: e.target.value as PoElement['valueType'] })}
        >
          {VALUE_TYPES.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      {(['before', 'after'] as const).map((w) => (
        <label key={w}>
          Wait {w}{' '}
          <select
            value={el.waits[w]}
            onChange={(e) =>
              onChange({
                ...el,
                waits: { ...el.waits, [w]: e.target.value as PoElement['waits']['before'] },
              })
            }
          >
            {WAITS.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      ))}
      <LocatorList locators={el.locators} onChange={(locators) => onChange({ ...el, locators })} />
      <button type="button" onClick={onUsages}>
        Find Usages
      </button>{' '}
      <button type="button" onClick={onRemove}>
        Remove element
      </button>
    </fieldset>
  );
}

function TableForm({
  t,
  onChange,
  onRemove,
}: {
  t: PoTable;
  onChange: (t: PoTable) => void;
  onRemove: () => void;
}) {
  const text = (k: 'row' | 'header' | 'cell', label: string) => (
    <label>
      {label} <input value={t[k]} onChange={(e) => onChange({ ...t, [k]: e.target.value })} />
    </label>
  );
  return (
    <fieldset className="po-element" aria-label={`Table ${t.name}`}>
      <legend>Table {t.name}</legend>
      <label>
        Name <input value={t.name} onChange={(e) => onChange({ ...t, name: e.target.value })} />
      </label>
      {text('row', 'Rows (CSS)')}
      {text('header', 'Header cells (CSS)')}
      {text('cell', 'Cells (CSS)')}
      <label>
        Columns{' '}
        <input
          aria-label="Columns"
          placeholder="from the header"
          value={t.columns.join(', ')}
          onChange={(e) =>
            onChange({
              ...t,
              columns: e.target.value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
      <label>
        Next page (CSS){' '}
        <input
          value={t.next ?? ''}
          onChange={(e) => {
            const { next: _n, ...rest } = t;
            void _n;
            onChange(e.target.value ? { ...rest, next: e.target.value } : rest);
          }}
        />
      </label>
      <LocatorList locators={t.locators} onChange={(locators) => onChange({ ...t, locators })} />
      <button type="button" onClick={onRemove}>
        Remove table
      </button>
    </fieldset>
  );
}

interface Props {
  root: string;
  path: string;
  /** Find Usages of the page object (no element) or one element. */
  onFindUsages: (path: string, element?: string) => void;
  /** After a rename / move: the new path and the tests that were rewritten. */
  onRenamed: (path: string, tests: string[]) => void;
}

/** Page-object editor: form view and source (YAML) view; both validate on save. */
export function PageObjectEditor({ root, path, onFindUsages, onRenamed }: Props) {
  const [dto, setDto] = useState<PageObjectDto | null>(null);
  const [po, setPo] = useState<PageObject | null>(null);
  const [source, setSource] = useState('');
  const [view, setView] = useState<'form' | 'source'>('form');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [moveTo, setMoveTo] = useState<string | null>(null);

  const load = (d: PageObjectDto) => {
    setDto(d);
    setPo(d.pageObject);
    setSource(d.source);
    if (d.error) {
      setView('source');
      setMessage({ text: d.error, error: true });
    }
  };
  useEffect(() => {
    window.saral
      .readPageObject(root, path)
      .then(load)
      .catch((e: unknown) => setMessage({ text: String(e), error: true }));
  }, [root, path]);

  if (!dto) return <p className="muted">{message?.text ?? 'Loading…'}</p>;
  const dirty =
    view === 'source'
      ? source !== dto.source
      : JSON.stringify(po) !== JSON.stringify(dto.pageObject);

  const save = () =>
    window.saral
      .savePageObject(root, path, view === 'source' ? source : (po as PageObject))
      .then((d) => {
        load(d);
        setMessage({ text: 'Saved' });
      })
      .catch((e: unknown) =>
        setMessage({
          text: String((e as Error).message ?? e).replace(
            /^Error invoking remote method '[^']+': (Error: )?/,
            '',
          ),
          error: true,
        }),
      );
  const rename = (input: { to?: string; element?: { from: string; to: string } }) =>
    window.saral
      .renamePageObject(root, { from: path, ...input })
      .then((r) => {
        setMessage({ text: `Updated ${r.tests.length} test${r.tests.length === 1 ? '' : 's'}` });
        onRenamed(r.path, r.tests);
        if (r.path === path) return window.saral.readPageObject(root, path).then(load);
        return undefined;
      })
      .catch((e: unknown) =>
        setMessage({
          text: String((e as Error).message ?? e).replace(
            /^Error invoking remote method '[^']+': (Error: )?/,
            '',
          ),
          error: true,
        }),
      );

  return (
    <section className="po-editor" aria-label="Page object editor">
      <header className="toolbar">
        <strong>{po?.name ?? path}</strong> <code className="muted">{path}</code>
        <span className="spacer" />
        <div role="tablist">
          {(['form', 'source'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              disabled={v === 'form' && !po}
              onClick={() => {
                if (v === view) return;
                if (dirty)
                  return setMessage({ text: 'Save or reload before switching views', error: true });
                setView(v);
              }}
            >
              {v === 'form' ? 'Form' : 'Source'}
            </button>
          ))}
        </div>
        <button onClick={() => void save()} disabled={!dirty}>
          Save
        </button>
        <button onClick={() => onFindUsages(path)}>Find Usages</button>
        <button onClick={() => setMoveTo(path)}>Rename / Move</button>
      </header>
      {moveTo !== null && (
        <form
          className="po-move"
          aria-label="Rename or move page object"
          onSubmit={(e) => {
            e.preventDefault();
            setMoveTo(null);
            void rename({ to: moveTo });
          }}
        >
          <label>
            New path <input value={moveTo} onChange={(e) => setMoveTo(e.target.value)} />
          </label>
          <button type="submit">Rename and update tests</button>
          <button type="button" onClick={() => setMoveTo(null)}>
            Cancel
          </button>
        </form>
      )}
      {message && (
        <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error' : 'muted'}>
          {message.text}
        </p>
      )}
      {view === 'source' || !po ? (
        <textarea
          aria-label="Page object source"
          className="po-source"
          spellCheck={false}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          rows={30}
        />
      ) : (
        <div className="po-form">
          <label>
            Name <input value={po.name} onChange={(e) => setPo({ ...po, name: e.target.value })} />
          </label>
          <label>
            URL (regex){' '}
            <input
              value={po.url ?? ''}
              placeholder="/apex/MyPage"
              onChange={(e) => {
                const { url: _u, ...rest } = po;
                void _u;
                setPo(e.target.value ? { ...rest, url: e.target.value } : rest);
              }}
            />
          </label>
          <label>
            Frame (URL path regex){' '}
            <input
              value={po.frame ?? ''}
              onChange={(e) => {
                const { frame: _f, ...rest } = po;
                void _f;
                setPo(e.target.value ? { ...rest, frame: e.target.value } : rest);
              }}
            />
          </label>
          <h3>Elements</h3>
          {po.elements.map((el, i) => (
            <ElementForm
              key={i}
              el={el}
              saved={dto.pageObject?.elements.some((x) => x.name === el.name) ?? false}
              onRename={(to) => {
                if (dirty) return setMessage({ text: 'Save first, then rename', error: true });
                void rename({ element: { from: el.name, to } });
              }}
              onChange={(next) =>
                setPo({ ...po, elements: po.elements.map((x, j) => (j === i ? next : x)) })
              }
              onRemove={() => setPo({ ...po, elements: po.elements.filter((_, j) => j !== i) })}
              onUsages={() => onFindUsages(path, el.name)}
            />
          ))}
          <button
            type="button"
            onClick={() =>
              setPo({
                ...po,
                elements: [
                  ...po.elements,
                  {
                    name: `element${po.elements.length + 1}`,
                    locators: [{ kind: 'css', value: '' }],
                    valueType: 'text',
                    waits: { before: 'auto', after: 'auto' },
                  },
                ],
              })
            }
          >
            Add element
          </button>
          <h3>Tables</h3>
          {po.tables.map((t, i) => (
            <TableForm
              key={i}
              t={t}
              onChange={(next) =>
                setPo({ ...po, tables: po.tables.map((x, j) => (j === i ? next : x)) })
              }
              onRemove={() => setPo({ ...po, tables: po.tables.filter((_, j) => j !== i) })}
            />
          ))}
          <button
            type="button"
            onClick={() =>
              setPo({
                ...po,
                tables: [
                  ...po.tables,
                  {
                    name: `table${po.tables.length + 1}`,
                    locators: [{ kind: 'css', value: 'table' }],
                    row: 'tbody tr',
                    header: 'thead th',
                    cell: 'td, th',
                    columns: [],
                  },
                ],
              })
            }
          >
            Add table
          </button>
        </div>
      )}
    </section>
  );
}
