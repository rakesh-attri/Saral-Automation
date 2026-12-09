import { z } from 'zod';

/**
 * Autosaved unsaved edits of one test (`.saral/drafts/<hash>.json`), kept until the test is saved
 * or discarded so they can be restored after a crash. `test` is validated separately with
 * `TestCaseSchema`, so a draft that no longer validates can still be reported and discarded.
 */
export const DraftFileSchema = z.strictObject({
  version: z.literal(1),
  /** Project-relative test path. */
  relPath: z.string().min(1),
  /** ISO time the draft was written. */
  savedAt: z.string().min(1),
  /** sha256 of the test file when the edits started; differs when the file changed since. */
  baseHash: z.string().nullable(),
  test: z.unknown(),
});
export type DraftFile = z.infer<typeof DraftFileSchema>;
