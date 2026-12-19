import { useEffect, useState } from 'react';
import type { PoElement, PoLocator } from '@saral/model';
import type { DraftStep } from '@saral/recorder';
import { LocatorList } from './PageObjectEditor';

const pascal = (s: string) =>
  s
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');

/**
 * Default page-object path for a draft: the custom component (`c-saral-row-table` →
 * `SaralRowTable`), the Visualforce page, the frame, the object's record or list page
 * (`lead/LeadRecord`), or the site path (M12a-5).
 */
export function suggestPoPath(d: DraftStep): string {
  const t = d.target;
  if (t.kind === 'smart' && t.within?.kind === 'component' && t.within.label)
    return `pageobjects/${pascal(t.within.label.replace(/^c-/, '')) || 'Component'}.po.yaml`;
  const pc = d.pageContext;
  if (pc.object && (pc.kind === 'sfRecord' || pc.kind === 'sfList'))
    return `pageobjects/${pc.object.toLowerCase()}/${pascal(pc.object)}${pc.kind === 'sfList' ? 'List' : 'Record'}.po.yaml`;
  const base =
    pc.page ??
    d.frame?.url.split('/').filter(Boolean).pop() ??
    (pc.kind === 'community' ? 'SitePage' : 'Page');
  const name = base.replace(/[^A-Za-z0-9_]/g, '') || 'Page';
  return `pageobjects/${name.charAt(0).toUpperCase()}${name.slice(1)}.po.yaml`;
}

/** Whether the unknown element is a control a value is set into (input, select, textarea). */
export const isInput = (d: DraftStep): boolean =>
  d.value !== null ||
  d.interaction === 'set' ||
  (d.target.kind === 'unknown' && /^(input|select|textarea)\b/.test(d.target.description));

const VALUE_TYPES: PoElement['valueType'][] = [
  'text',
  'number',
  'checkbox',
  'select',
  'date',
  'button',
  'link',
];

/**
 * New page-object element: the element is not a Salesforce field, so the Saral Recorder offers
 * ranked locator candidates with a live match count (Test locator); Save to page object writes
 * it into a new or existing page object and the step then targets it.
 */
export function PoElementForm({
  root,
  draft,
  onSaved,
}: {
  root: string;
  draft: DraftStep;
  onSaved: (path: string, element: PoElement) => void;
}) {
  const [path, setPath] = useState(() => suggestPoPath(draft));
  const [name, setName] = useState(draft.poName || 'element1');
  const [valueType, setValueType] = useState<PoElement['valueType']>(
    !isInput(draft)
      ? 'button'
      : draft.target.kind === 'unknown' && draft.target.description.startsWith('select')
        ? 'select'
        : 'text',
  );
  const [locators, setLocators] = useState<PoLocator[]>(
    draft.poCandidates.length ? draft.poCandidates : [{ kind: 'css', value: '' }],
  );
  const [counts, setCounts] = useState<(number | null)[]>([]);
  const [known, setKnown] = useState<{ path: string; name: string }[]>([]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  useEffect(() => {
    window.saral.listPageObjects(root).then(setKnown, () => setKnown([]));
  }, [root]);

  const test = () =>
    window.saral
      .builderTestPoLocators(locators, draft.frame)
      .then((r) => {
        setCounts(r.counts);
        const first = r.counts.findIndex((c) => c === 1);
        setMsg(
          first >= 0
            ? { text: `Locator ${first + 1} matches exactly one element ✓` }
            : { text: 'No locator matches exactly one element', error: true },
        );
      })
      .catch((e: unknown) => setMsg({ text: String(e), error: true }));
  // Count the candidates once when the form opens.
  useEffect(() => {
    void test();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = () => {
    const element: PoElement = {
      name,
      locators: locators.filter((l) => (Array.isArray(l.value) ? l.value.length : l.value.trim())),
      valueType,
      waits: { before: 'auto', after: 'auto' },
    };
    return window.saral
      .addPoElement(root, path, element, null)
      .then(() => onSaved(path, element))
      .catch((e: unknown) =>
        setMsg({
          text: String((e as Error).message ?? e).replace(
            /^Error invoking remote method '[^']+': (Error: )?/,
            '',
          ),
          error: true,
        }),
      );
  };

  const hit = counts.findIndex((c) => c === 1);
  return (
    <fieldset className="po-new" aria-label="New page-object element">
      <legend>New page-object element</legend>
      <h3
        className="po-new-title"
        title={draft.target.kind === 'unknown' ? draft.target.description : name}
      >
        <span className="truncate">{name}</span>
        <span className="muted small">· {isInput(draft) ? 'Set' : 'Click'}</span>
      </h3>
      <p className="muted small">
        Not a Salesforce field: save it to a page object, then Save &amp; Run.
      </p>
      <div className="po-new-grid">
        <label>
          Page object
          <input
            aria-label="Page object path"
            list="po-paths"
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
          <datalist id="po-paths">
            {known.map((k) => (
              <option key={k.path} value={k.path}>
                {k.name}
              </option>
            ))}
          </datalist>
        </label>
        <label>
          Element name
          <input aria-label="Element name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <div className="po-new-actions">
        <button type="button" className="primary" onClick={() => void save()}>
          Save to page object
        </button>
        <button type="button" onClick={() => void test()}>
          Test locator
        </button>
      </div>
      {msg && (
        <p role="status" className={msg.error ? 'error' : 'muted'}>
          {msg.text}
        </p>
      )}
      <details className="advanced">
        <summary title="Value type and the locators that find this element">
          Advanced{' '}
          <span className="muted small">
            {valueType} · {locators.length} locator{locators.length === 1 ? '' : 's'}
            {hit >= 0 ? ` · locator ${hit + 1} matches` : ''}
          </span>
        </summary>
        <label>
          Value type
          <select
            aria-label="Element value type"
            value={valueType}
            onChange={(e) => setValueType(e.target.value as PoElement['valueType'])}
          >
            {VALUE_TYPES.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <LocatorList
          locators={locators}
          counts={counts}
          onChange={(l) => {
            setLocators(l);
            setCounts([]);
          }}
        />
      </details>
    </fieldset>
  );
}
