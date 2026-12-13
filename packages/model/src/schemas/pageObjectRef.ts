import { z } from 'zod';

export const PAGE_OBJECT_PATH = /^pageobjects\/.+\.po\.ya?ml$/;

/**
 * Reference to a Page object (and optionally one of its elements or tables) by project path.
 * Refs written before M10 pointed at `*.po.ts` with `export` / `field`; they load as `.po.yaml`
 * with `element` so the next save writes the new form.
 */
export const PageObjectRefSchema = z.preprocess(
  (raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
    const r = raw as Record<string, unknown>;
    if (!('export' in r) && !(typeof r['path'] === 'string' && r['path'].endsWith('.po.ts')))
      return raw;
    const { field, ...rest } = r;
    const out: Record<string, unknown> = { ...rest };
    delete out['export'];
    if (typeof out['path'] === 'string') out['path'] = out['path'].replace(/\.po\.ts$/, '.po.yaml');
    if (field !== undefined && out['element'] === undefined) out['element'] = field;
    return out;
  },
  z.strictObject({
    path: z.string().regex(PAGE_OBJECT_PATH, 'Expected pageobjects/**/*.po.yaml'),
    /** Element or table name inside the Page object. */
    element: z.string().min(1).optional(),
  }),
);
export type PageObjectRef = z.infer<typeof PageObjectRefSchema>;
