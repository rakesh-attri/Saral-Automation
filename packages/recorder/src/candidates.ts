import type { PoLocator, RowScope, Target } from '@saral/model';
import type { RawCapture } from './capture';

/** Ids that frameworks generate per render (`input-42`, `ext-gen123`, `j_id0:j_id1`): not stable. */
const GENERATED_ID = /(^|[-_:])\d{2,}($|[-_:])|^(ext-gen|j_id|ember|input-|combobox-|lgt-)|\d{4,}/i;
const STABLE_ATTRS = [
  'name',
  'data-id',
  'data-testid',
  'data-test',
  'aria-label',
  'placeholder',
  'title',
];
const q = (s: string) => s.replace(/["\\]/g, '\\$&');

/**
 * An XPath string literal for `s`. XPath has no escape character: text with a double quote goes
 * in single quotes, text with both kinds is built with `concat()` (M12a-3).
 */
export function xpathLiteral(s: string): string {
  if (!s.includes('"')) return `"${s}"`;
  if (!s.includes("'")) return `'${s}'`;
  return `concat(${s
    .split('"')
    .map((part) => `"${part}"`)
    .join(`, '"', `)})`;
}

function cssFor(tag: string, attrs: Record<string, string>): string | null {
  const id = attrs['id'];
  if (id && !GENERATED_ID.test(id)) return `${tag}#${CSS_ESCAPE(id)}`;
  for (const a of STABLE_ATTRS) {
    const v = attrs[a];
    if (v && v.length < 80) return `${tag}[${a}="${q(v)}"]`;
  }
  return null;
}
function CSS_ESCAPE(id: string): string {
  return /^[A-Za-z][\w-]*$/.test(id) ? id : `\\${id.charCodeAt(0).toString(16)} ${id.slice(1)}`;
}

/**
 * Locator candidates for an element that is not a Salesforce field (Visualforce, a site page, an
 * external page, a custom component), best first: id, label, text, CSS (through the custom
 * component host when there is one), XPath, then JS. The Saral Recorder counts their live
 * matches (Test locator) so the user picks one that matches exactly one element.
 */
export function poCandidates(c: RawCapture): PoLocator[] {
  const out: PoLocator[] = [];
  const add = (l: PoLocator) => {
    if (!out.some((x) => x.kind === l.kind && JSON.stringify(x.value) === JSON.stringify(l.value)))
      out.push(l);
  };
  const id = c.attrs['id'];
  if (id && !GENERATED_ID.test(id)) add({ kind: 'id', value: id });
  if (c.label) add({ kind: 'label', value: c.label });
  const clickable = /^(a|button|span|label|h\d|td|th|li)$/.test(c.tag);
  if (clickable && c.text && c.text.length <= 60) add({ kind: 'text', value: c.text });
  const own = cssFor(c.tag, c.attrs);
  // Closest custom-component host on the path: a shadow path keeps the target inside it.
  const hostEntry = c.path.find(
    (p, i) =>
      i > 0 &&
      p.tag.includes('-') &&
      !/^(lightning|force|records|one|lst|flexipage|runtime_|laf)-/.test(p.tag),
  );
  if (own) {
    if (hostEntry) {
      const host = cssFor(hostEntry.tag, hostEntry.attrs) ?? hostEntry.tag;
      add({ kind: 'shadowPath', value: [host, own] });
    }
    add({ kind: 'css', value: own });
  } else {
    // No stable attribute: the parent's stable attribute plus the tag.
    const parent = c.path.slice(1).find((p) => cssFor(p.tag, p.attrs));
    if (parent) add({ kind: 'css', value: `${cssFor(parent.tag, parent.attrs) ?? ''} ${c.tag}` });
  }
  if (id && !GENERATED_ID.test(id))
    add({ kind: 'xpath', value: `//${c.tag}[@id=${xpathLiteral(id)}]` });
  else if (c.attrs['name'])
    add({ kind: 'xpath', value: `//${c.tag}[@name=${xpathLiteral(c.attrs['name'])}]` });
  else if (clickable && c.text && c.text.length <= 60)
    add({ kind: 'xpath', value: `//${c.tag}[normalize-space()=${xpathLiteral(c.text)}]` });
  if (own && !hostEntry)
    add({ kind: 'js', value: `return root.querySelector(${JSON.stringify(own)});` });
  return out;
}

/** Suggested element name from the capture: label / text / name, camel-cased. */
export function poElementName(c: RawCapture): string {
  const raw = c.label ?? c.attrs['name'] ?? c.attrs['aria-label'] ?? c.text ?? c.tag;
  const words = raw
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 4);
  const name = words
    .map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()))
    .join('');
  return /^[A-Za-z]/.test(name) ? name : `element${name}`;
}

/**
 * Row Scope draft for a click inside a list view / related list row: the table target and a
 * where condition on the row's name column (or its first non-empty column), plus the clicked
 * cell's column. Null when the capture is not in a table row.
 */
export function rowDraft(
  c: RawCapture,
  page: { kind: string; object?: string | undefined },
  url: string,
): { target: Target; row: RowScope } | null {
  const r = c.row;
  if (!r || !r.columns.length) return null;
  let target: Target | null = null;
  const rel = /\/lightning\/r\/(\w+)\/\w{15,18}\/related\/(\w+)\/view/.exec(new URL(url).pathname);
  if (rel) target = { kind: 'sfRelatedList', object: rel[1] ?? '', relationship: rel[2] ?? '' };
  else if (c.relatedList?.relationship && page.object)
    target = {
      kind: 'sfRelatedList',
      object: page.object,
      relationship: c.relatedList.relationship,
    };
  else if (page.kind === 'sfList' && page.object)
    target = { kind: 'sfListView', object: page.object };
  if (!target) return null;
  const pairs = r.columns.map((column, i) => ({ column, text: r.cells[i] ?? '' }));
  const usable = pairs.filter(
    (p) => p.column && p.text && !/^(row number|action)$/i.test(p.column),
  );
  const key = usable.find((p) => /name$/i.test(p.column)) ?? usable[0];
  if (!key) return null;
  const clicked = r.column >= 0 ? pairs[r.column] : undefined;
  return {
    target,
    row: {
      where: [{ column: key.column, op: 'equals', value: key.text }],
      paginate: true,
      ...(clicked?.column && !/^action$/i.test(clicked.column) ? { cell: clicked.column } : {}),
    },
  };
}
