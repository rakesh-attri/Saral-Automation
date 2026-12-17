import { z } from 'zod';
import type { FieldMeta, LayoutMeta, LightningPageMeta } from './schemas/metadata';

/** One field of a Layout baseline. `parts`: the API names of a compound field's parts (Name, Address). */
export const LayoutBaselineFieldSchema = z.strictObject({
  field: z.string().min(1),
  label: z.string().optional(),
  parts: z.array(z.string()).optional(),
  /** null: not known (a view page does not show required markers). */
  required: z.boolean().nullable().optional(),
  readOnly: z.boolean().optional(),
  /** Shown only when a visibility rule holds: not reported when the page leaves it out. */
  conditional: z.boolean().optional(),
});
export type LayoutBaselineField = z.infer<typeof LayoutBaselineFieldSchema>;

export const LayoutBaselineSectionSchema = z.strictObject({
  heading: z.string(),
  fields: z.array(LayoutBaselineFieldSchema),
  /** Shown only when a visibility rule holds. */
  conditional: z.boolean().optional(),
});

/** Layout baseline: a saved record-page layout (`layouts/**\/*.layout.yaml`). */
export const LayoutBaselineSchema = z.strictObject({
  object: z.string().min(1),
  mode: z.enum(['new', 'edit', 'view']),
  recordType: z.string().nullable().optional(),
  /**
   * Where it was read: `page` (Capture Page Layout), `metadata` (the page layout in the Metadata
   * Cache) or `lightningPage` (a Lightning record page's field sections).
   */
  source: z.enum(['page', 'metadata', 'lightningPage']).optional(),
  /** `lightningPage` source: the page's name. */
  lightningPage: z.string().optional(),
  sections: z.array(LayoutBaselineSectionSchema),
});
export type LayoutBaseline = z.infer<typeof LayoutBaselineSchema>;

export const LAYOUT_CHECKS = ['sections', 'fieldOrder', 'required', 'readOnly'] as const;
export type LayoutCheck = (typeof LAYOUT_CHECKS)[number];

export interface LayoutDifference {
  check: LayoutCheck;
  message: string;
}

/** Page Context mode → the baseline mode (`clone` reads like `new`). */
export function baselineMode(mode: string | null | undefined): LayoutBaseline['mode'] {
  return mode === 'new' || mode === 'clone' ? 'new' : mode === 'edit' ? 'edit' : 'view';
}

/** The page layout in the Metadata Cache as a Layout baseline (blank spaces dropped). */
export function baselineFromMeta(meta: LayoutMeta, recordType?: string | null): LayoutBaseline {
  const mode = meta.mode === 'Create' ? 'new' : meta.mode === 'Edit' ? 'edit' : 'view';
  return {
    object: meta.object,
    mode,
    recordType: recordType ?? null,
    source: 'metadata',
    sections: meta.sections.map((s) => ({
      heading: s.heading,
      fields: s.rows.flatMap((row) =>
        row
          .filter((i) => i.fields.length > 0)
          .map((i): LayoutBaselineField => {
            const compound = i.fields.length > 1;
            return {
              field: compound ? i.label : (i.fields[0] as string),
              label: i.label,
              ...(compound ? { parts: i.fields } : {}),
              required: mode === 'view' ? null : i.required,
              readOnly: !i.editable,
            };
          }),
      ),
    })),
  };
}

/**
 * A Lightning record page's field sections (Dynamic Forms) as a Layout baseline. Required and
 * read-only come from the page's own setting, else from the field: required when the field is,
 * read-only when it cannot be set in this mode. Compound fields (Name, Address) use their parts.
 */
export function baselineFromLightningPage(
  page: LightningPageMeta,
  object: { apiName: string; fields: readonly FieldMeta[] },
  mode: LayoutBaseline['mode'],
  recordType?: string | null,
): LayoutBaseline {
  const byName = new Map(object.fields.map((f) => [f.apiName.toLowerCase(), f]));
  const partsOf = (name: string) =>
    object.fields.filter(
      (f) => f.compoundFieldName?.toLowerCase() === name.toLowerCase() && f.apiName !== name,
    );
  const editable = (f: FieldMeta) =>
    !f.calculated && (mode === 'new' ? f.createable : f.updateable);
  return {
    object: object.apiName,
    mode,
    recordType: recordType ?? null,
    source: 'lightningPage',
    lightningPage: page.name,
    sections: page.sections.map((s) => ({
      heading: s.heading,
      ...(s.conditional ? { conditional: true } : {}),
      fields: s.fields.map((pf): LayoutBaselineField => {
        const meta = byName.get(pf.field.toLowerCase());
        const parts = partsOf(pf.field);
        const all = parts.length ? parts : meta ? [meta] : [];
        const required =
          pf.behavior === 'required' || (pf.behavior !== 'readonly' && all.some((f) => f.required));
        const readOnly =
          pf.behavior === 'readonly' || (all.length > 0 && !all.some((f) => editable(f)));
        return {
          field: meta?.apiName ?? pf.field,
          ...(meta && meta.label !== meta.apiName ? { label: meta.label } : {}),
          ...(parts.length ? { parts: parts.map((p) => p.apiName) } : {}),
          required: mode === 'view' ? null : required && !readOnly,
          readOnly,
          ...(pf.conditional ? { conditional: true } : {}),
        };
      }),
    })),
  };
}

const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();

/** Whether two baseline fields name the same layout item (API name, compound part or label). */
export function sameLayoutField(a: LayoutBaselineField, b: LayoutBaselineField): boolean {
  if (norm(a.field) === norm(b.field)) return true;
  if (a.parts?.some((p) => norm(p) === norm(b.field))) return true;
  if (b.parts?.some((p) => norm(p) === norm(a.field))) return true;
  return !!a.label && !!b.label && norm(a.label) === norm(b.label);
}

const show = (f: LayoutBaselineField) =>
  f.label && f.label !== f.field ? `${f.label} (${f.field})` : f.field;
const head = (h: string) => (h ? `"${h}"` : '(no heading)');

/**
 * Compares the expected layout with the actual one and lists every difference: missing or extra
 * sections and section order (`sections`), missing / extra / moved fields and the field order in
 * each section (`fieldOrder`), and required / read-only flags.
 */
export function compareLayouts(
  expected: LayoutBaseline,
  actual: LayoutBaseline,
  opts: { checks?: readonly LayoutCheck[]; ignoreFields?: readonly string[] } = {},
): LayoutDifference[] {
  const checks = new Set(opts.checks?.length ? opts.checks : LAYOUT_CHECKS);
  const ignored = (f: LayoutBaselineField) =>
    (opts.ignoreFields ?? []).some((n) => sameLayoutField(f, { field: n, label: n }));
  const strip = (b: LayoutBaseline) =>
    b.sections.map((s) => ({
      heading: s.heading,
      // A section whose fields all depend on visibility rules (or has none) may not render.
      conditional: !!s.conditional || s.fields.every((f) => f.conditional),
      fields: s.fields.filter((f) => !ignored(f)),
    }));
  const exp = strip(expected);
  const act = strip(actual);
  const out: LayoutDifference[] = [];

  if (checks.has('sections')) {
    const eh = exp.map((s) => s.heading);
    const ah = act.map((s) => s.heading);
    for (const s of exp)
      if (!s.conditional && !ah.some((x) => norm(x) === norm(s.heading)))
        out.push({ check: 'sections', message: `Section ${head(s.heading)} is missing` });
    for (const h of ah)
      if (!eh.some((x) => norm(x) === norm(h)))
        out.push({ check: 'sections', message: `Extra section ${head(h)}` });
    const ce = eh.filter((h) => ah.some((x) => norm(x) === norm(h)));
    const ca = ah.filter((h) => eh.some((x) => norm(x) === norm(h)));
    if (ce.map(norm).join('|') !== ca.map(norm).join('|'))
      out.push({
        check: 'sections',
        message: `Section order: expected ${ce.map(head).join(', ')}; page shows ${ca.map(head).join(', ')}`,
      });
  }

  const find = (f: LayoutBaselineField) => {
    for (const s of act) {
      const hit = s.fields.find((x) => sameLayoutField(f, x));
      if (hit) return { section: s.heading, field: hit };
    }
    return null;
  };

  for (const s of exp) {
    for (const f of s.fields) {
      const hit = find(f);
      if (!hit) {
        if (checks.has('fieldOrder') && !f.conditional && !s.conditional)
          out.push({
            check: 'fieldOrder',
            message: `Field ${show(f)} is missing (expected in section ${head(s.heading)})`,
          });
        continue;
      }
      if (checks.has('fieldOrder') && norm(hit.section) !== norm(s.heading))
        out.push({
          check: 'fieldOrder',
          message: `Field ${show(f)} is in section ${head(hit.section)}, expected ${head(s.heading)}`,
        });
      const er = f.required;
      const ar = hit.field.required;
      if (checks.has('required') && typeof er === 'boolean' && typeof ar === 'boolean' && er !== ar)
        out.push({
          check: 'required',
          message: `Field ${show(f)} is ${ar ? '' : 'not '}required, expected ${er ? '' : 'not '}required`,
        });
      const eo = f.readOnly;
      const ao = hit.field.readOnly;
      if (checks.has('readOnly') && typeof eo === 'boolean' && typeof ao === 'boolean' && eo !== ao)
        out.push({
          check: 'readOnly',
          message: `Field ${show(f)} is ${ao ? 'read-only' : 'editable'}, expected ${eo ? 'read-only' : 'editable'}`,
        });
    }
  }

  if (checks.has('fieldOrder')) {
    for (const s of act)
      for (const f of s.fields)
        if (!exp.some((e) => e.fields.some((x) => sameLayoutField(x, f))))
          out.push({
            check: 'fieldOrder',
            message: `Extra field ${show(f)} in section ${head(s.heading)}`,
          });
    // Order inside each section, over the fields both sides have in that section.
    for (const e of exp) {
      const a = act.find((x) => norm(x.heading) === norm(e.heading));
      if (!a) continue;
      const ef = e.fields.filter((f) => a.fields.some((x) => sameLayoutField(f, x)));
      const af = a.fields.filter((f) => e.fields.some((x) => sameLayoutField(f, x)));
      const same =
        ef.length === af.length &&
        ef.every((f, i) => sameLayoutField(f, af[i] as LayoutBaselineField));
      if (!same)
        out.push({
          check: 'fieldOrder',
          message: `Field order in section ${head(e.heading)}: expected ${ef.map((f) => f.field).join(', ')}; page shows ${af.map((f) => f.field).join(', ')}`,
        });
    }
  }
  return out;
}
