import { LineCounter, parseDocument, stringify, isNode, type Document } from 'yaml';
import type { z } from 'zod';

export interface ModelIssue {
  path: string;
  message: string;
  line: number;
  column: number;
}

/** Validation or syntax error tied to a file and line. Serializable via `toJSON`. */
export class ModelValidationError extends Error {
  constructor(
    readonly file: string,
    readonly issues: ModelIssue[],
  ) {
    super(issues.map((i) => formatIssue(file, i)).join('\n'));
    this.name = 'ModelValidationError';
  }
  toJSON(): { file: string; issues: ModelIssue[] } {
    return { file: this.file, issues: this.issues };
  }
}

export function formatIssue(file: string, i: ModelIssue): string {
  return `${file}:${i.line}:${i.column}${i.path ? ` ${i.path}` : ''}: ${i.message}`;
}

/** Finds the deepest existing node along `path` and returns its start offset. */
function offsetFor(doc: Document, path: readonly PropertyKey[]): number {
  for (let n = path.length; n >= 0; n--) {
    const node: unknown = doc.getIn(path.slice(0, n) as unknown[], true);
    if (isNode(node) && node.range) return node.range[0];
  }
  return 0;
}

export function parseYaml<S extends z.ZodType>(text: string, schema: S, file: string): z.output<S> {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false });
  const pos = (offset: number) => lineCounter.linePos(offset);
  if (doc.errors.length > 0) {
    throw new ModelValidationError(
      file,
      doc.errors.map((e) => {
        const { line, col } = pos(e.pos[0]);
        return { path: '', message: e.message.split('\n')[0] ?? e.message, line, column: col };
      }),
    );
  }
  const result = schema.safeParse(doc.toJS() ?? {});
  if (result.success) return result.data;
  throw new ModelValidationError(
    file,
    result.error.issues.map((issue) => {
      const { line, col } = pos(offsetFor(doc, issue.path));
      return { path: issue.path.map(String).join('.'), message: issue.message, line, column: col };
    }),
  );
}

/** Validates then serializes. Throws ModelValidationError (line 0) if the value is invalid. */
export function toYaml<S extends z.ZodType>(
  value: z.input<S>,
  schema: S,
  file = '<memory>',
): string {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ModelValidationError(
      file,
      result.error.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.message,
        line: 0,
        column: 0,
      })),
    );
  }
  return stringify(result.data, { lineWidth: 0 });
}
