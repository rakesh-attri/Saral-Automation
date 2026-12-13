import { z } from 'zod';

/** Locator kinds of a Page-object element, tried in the listed (ranked) order. */
export const LocatorKindSchema = z.enum([
  'id',
  'label',
  'text',
  'css',
  'xpath',
  'js',
  'shadowPath',
]);
export type LocatorKind = z.infer<typeof LocatorKindSchema>;

/**
 * One locator. Page objects describe non-metadata pages, so CSS / XPath are allowed here (never in
 * steps). `js` is a script string evaluated only inside the browser page: it gets `root` (the
 * scope element) and returns the element. `shadowPath` lists one CSS selector per shadow root.
 */
export const PoLocatorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('id'), value: z.string().min(1) }),
  z.strictObject({ kind: z.literal('label'), value: z.string().min(1) }),
  z.strictObject({ kind: z.literal('text'), value: z.string().min(1) }),
  z.strictObject({ kind: z.literal('css'), value: z.string().min(1) }),
  z.strictObject({ kind: z.literal('xpath'), value: z.string().min(1) }),
  z.strictObject({ kind: z.literal('js'), value: z.string().min(1).meta({ multiline: true }) }),
  z.strictObject({ kind: z.literal('shadowPath'), value: z.array(z.string().min(1)).min(1) }),
]);
export type PoLocator = z.infer<typeof PoLocatorSchema>;

const PoWaitSchema = z.enum(['auto', 'none', 'visible', 'enabled', 'pageLoad']);

export const PoElementSchema = z.strictObject({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Element name: letters, digits and _'),
  label: z.string().optional(),
  locators: z.array(PoLocatorSchema).min(1),
  /** How a value is set and read. */
  valueType: z
    .enum(['text', 'number', 'checkbox', 'select', 'date', 'button', 'link'])
    .default('text'),
  waits: z
    .strictObject({ before: PoWaitSchema.default('auto'), after: PoWaitSchema.default('auto') })
    .prefault({}),
});
export type PoElement = z.infer<typeof PoElementSchema>;

export const PoTableSchema = z.strictObject({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Table name: letters, digits and _'),
  locators: z.array(PoLocatorSchema).min(1),
  /** CSS of the data rows inside the table. */
  row: z.string().min(1).default('tbody tr'),
  /** CSS of the header cells. */
  header: z.string().min(1).default('thead th'),
  /** CSS of the cells inside a row. */
  cell: z.string().min(1).default('td, th'),
  /** Column names in order; empty = read from the header. */
  columns: z.array(z.string().min(1)).default([]),
  /** CSS of the "next page" control, for Row Scope pagination. */
  next: z.string().optional(),
});
export type PoTable = z.infer<typeof PoTableSchema>;

export const PageObjectSchema = z
  .strictObject({
    name: z.string().min(1),
    description: z.string().optional(),
    /** URL path (regex) the page shows, checked by a pageObject UI Page Context. */
    url: z.string().optional(),
    /** Frame the page lives in (Visualforce in Lightning), by URL path regex. */
    frame: z.string().optional(),
    elements: z.array(PoElementSchema).default([]),
    tables: z.array(PoTableSchema).default([]),
  })
  .superRefine((po, ctx) => {
    const seen = new Set<string>();
    [...po.elements, ...po.tables].forEach((e, i) => {
      if (seen.has(e.name))
        ctx.addIssue({
          code: 'custom',
          path: [i < po.elements.length ? 'elements' : 'tables'],
          message: `Duplicate name ${e.name}`,
        });
      seen.add(e.name);
    });
    for (const re of [po.url, po.frame])
      if (re !== undefined)
        try {
          new RegExp(re);
        } catch {
          ctx.addIssue({ code: 'custom', message: `Not a valid regular expression: ${re}` });
        }
  });
export type PageObject = z.infer<typeof PageObjectSchema>;
