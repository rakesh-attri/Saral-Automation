import type { TestCase } from './schemas/testCase';
import { applyOp, type OpResult, type TreeOp } from './tree';

/** One undoable edit: whole-test snapshots keep undo exact when tree and Builder edits interleave. */
export interface OpEntry {
  label: string;
  /** The tree operation, when the edit was one (Builder edits have none). */
  op?: TreeOp | undefined;
  before: TestCase;
  after: TestCase;
}

export interface DocState {
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string | undefined;
  redoLabel?: string | undefined;
}

/**
 * An open test with its operation log. Edits replace `test` with a new object (inputs are never
 * mutated), so `dirty` is a reference check against the last saved snapshot: undoing back to it
 * makes the document clean again.
 */
export class TestDocument {
  private undoStack: OpEntry[] = [];
  private redoStack: OpEntry[] = [];
  private saved: TestCase;

  constructor(
    public test: TestCase,
    readonly limit = 200,
  ) {
    this.saved = test;
  }

  get dirty(): boolean {
    return this.test !== this.saved;
  }

  /** Runs an edit; an edit that returns the same test object is not logged. */
  apply<R extends { test: TestCase }>(
    label: string | ((r: R) => string),
    fn: (test: TestCase) => R,
    op?: TreeOp,
  ): R {
    const before = this.test;
    const r = fn(before);
    if (r.test === before) return r;
    const text = typeof label === 'string' ? label : label(r);
    const top = this.undoStack[this.undoStack.length - 1];
    const key = op?.kind === 'replace' || op?.kind === 'settings' ? op.coalesce : undefined;
    const topKey =
      top?.op?.kind === 'replace' || top?.op?.kind === 'settings' ? top.op.coalesce : undefined;
    if (
      key &&
      top &&
      topKey === key &&
      top.after === before &&
      before !== this.saved &&
      this.redoStack.length === 0
    ) {
      // Same field of the same step edited again: extend the last entry instead of adding one.
      top.after = r.test;
      top.op = op;
      this.test = r.test;
      return r;
    }
    this.undoStack.push({ label: text, op, before, after: r.test });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.test = r.test;
    return r;
  }

  applyOp(op: TreeOp): OpResult {
    return this.apply(
      (r) => r.label,
      (t) => applyOp(t, op),
      op,
    );
  }

  undo(): OpEntry | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push(e);
    this.test = e.before;
    return e;
  }

  redo(): OpEntry | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    this.test = e.after;
    return e;
  }

  markSaved(): void {
    this.saved = this.test;
  }

  /** Replaces the content (e.g. the file changed on disk) and clears the log. */
  reset(test: TestCase): void {
    this.test = test;
    this.saved = test;
    this.undoStack = [];
    this.redoStack = [];
  }

  state(): DocState {
    const u = this.undoStack[this.undoStack.length - 1];
    const r = this.redoStack[this.redoStack.length - 1];
    return {
      dirty: this.dirty,
      canUndo: !!u,
      canRedo: !!r,
      ...(u ? { undoLabel: u.label } : {}),
      ...(r ? { redoLabel: r.label } : {}),
    };
  }
}
