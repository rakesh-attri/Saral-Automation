/**
 * Loads tests written before the vocabulary rename (2026-12) and maps old ids to the current ones
 * (see docs/GLOSSARY.md). Applied to every step during parsing, so the in-memory model, and every
 * file saved from it, only ever holds the new ids. Old ids are listed only here.
 */

/** Old step type id → current id. */
export const LEGACY_STEP_TYPES: Readonly<Record<string, string>> = {
  'ui.onScreen': 'ui.pageContext',
};
/** Old `ui.action` interaction → current interaction. */
export const LEGACY_INTERACTIONS: Readonly<Record<string, string>> = {
  setByIndex: 'selectByPosition',
};
/** Old `ui.action` flag → current flag. */
export const LEGACY_FLAGS: Readonly<Record<string, string>> = {
  tabOff: 'leaveField',
};
/** Old variable scope → current scope. */
export const LEGACY_SCOPES: Readonly<Record<string, string>> = {
  callable: 'reusable',
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function renameKeys(obj: Record<string, unknown>, map: Readonly<Record<string, string>>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const to = map[k];
    // A file holding both spellings keeps the new one.
    if (to !== undefined) {
      if (!(to in obj)) out[to] = v;
    } else out[k] = v;
  }
  return out;
}

/**
 * Returns `raw` with legacy ids on this step replaced (a shallow copy; the input is not mutated).
 * Child steps are migrated when the schema parses them. Non-step values are returned unchanged so
 * the schema reports them as usual.
 */
export function migrateLegacyStep(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  let step: Record<string, unknown> = raw;
  const patch = (key: string, value: unknown) => {
    if (step === raw) step = { ...raw };
    step[key] = value;
  };
  const type = typeof raw['type'] === 'string' ? raw['type'] : undefined;
  const newType = type !== undefined ? LEGACY_STEP_TYPES[type] : undefined;
  if (newType !== undefined) patch('type', newType);

  const interaction = raw['interaction'];
  if (typeof interaction === 'string' && LEGACY_INTERACTIONS[interaction] !== undefined)
    patch('interaction', LEGACY_INTERACTIONS[interaction]);

  const flags = raw['flags'];
  if (isRecord(flags) && Object.keys(flags).some((k) => k in LEGACY_FLAGS))
    patch('flags', renameKeys(flags, LEGACY_FLAGS));

  const values = raw['values'];
  if (Array.isArray(values) && type === 'setValues') {
    const mapped = values.map((v: unknown) =>
      isRecord(v) && typeof v['scope'] === 'string' && LEGACY_SCOPES[v['scope']] !== undefined
        ? { ...v, scope: LEGACY_SCOPES[v['scope']] }
        : v,
    );
    if (mapped.some((v, i) => v !== values[i])) patch('values', mapped);
  }
  // Before Evidence (M12a-6) every saved step held `screenshot: onFailure`, the old default: it is
  // read as `inherit` so test, plan and project Evidence apply.
  const options = raw['options'];
  if (isRecord(options) && options['screenshot'] === 'onFailure')
    patch('options', { ...options, screenshot: 'inherit' });
  return step;
}
