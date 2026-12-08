import { z } from 'zod';

export const PageObjectRefSchema = z.strictObject({
  path: z.string().regex(/^pageobjects\/.+\.po\.ts$/, 'Expected pageobjects/**/*.po.ts'),
  export: z.string().min(1),
  field: z.string().min(1).optional(),
});
export type PageObjectRef = z.infer<typeof PageObjectRefSchema>;
