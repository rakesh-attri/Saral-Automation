import type { VariableScope } from '@saral/model';

/**
 * Fixed scopes, lookup order innermost (test) to outermost (env). `folder` is shared by the tests
 * of one folder in a run, `run` by every test of the run.
 */
export const SCOPE_ORDER: readonly VariableScope[] = ['test', 'folder', 'run', 'plan', 'env'];

/** Run and folder scopes a runner shares between the tests of one run. */
export interface SharedScopes {
  run?: Map<string, unknown>;
  folder?: Map<string, unknown>;
}

/**
 * Scopes that live on a stack: one frame per running Call Test (`reusable`), group (or loop
 * iteration, or branch) and step, dropped when it ends.
 */
export type StackScope = Extract<VariableScope, 'reusable' | 'group' | 'step'>;
const isFrame = (s: VariableScope): s is StackScope =>
  s === 'group' || s === 'step' || s === 'reusable';

interface Frame {
  kind: StackScope;
  vars: Map<string, unknown>;
}

/**
 * Variables in scopes. `step`, `group` and `reusable` are frames pushed while a step, group or
 * Call Test runs and dropped when it ends. A `reusable` frame isolates the called test: frames
 * opened by the caller are not visible inside it. Outside any group, the group scope is the
 * call's (`reusable`) scope, and outside any call that is the test scope. Lookup goes from the
 * innermost visible frame out, then test → plan → env. Names are case-sensitive; lookup falls
 * back to case-insensitive.
 */
export class VariableStore {
  private readonly scopes = new Map<VariableScope, Map<string, unknown>>(
    SCOPE_ORDER.map((s) => [s, new Map()]),
  );
  private readonly frames: Frame[] = [];

  constructor(
    init: Partial<Record<VariableScope, Record<string, unknown>>> = {},
    shared: SharedScopes = {},
  ) {
    if (shared.run) this.scopes.set('run', shared.run);
    if (shared.folder) this.scopes.set('folder', shared.folder);
    for (const s of [...SCOPE_ORDER, 'reusable'] as const)
      for (const [k, v] of Object.entries(init[s] ?? {})) this.set(k, v, s);
  }

  /** Frames the running code can see: up to and including the innermost `reusable` frame. */
  private visible(): Frame[] {
    const out: Frame[] = [];
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (!f) continue;
      out.push(f);
      if (f.kind === 'reusable') break;
    }
    return out;
  }

  private map(scope: VariableScope): Map<string, unknown> {
    if (isFrame(scope)) {
      const f = this.visible().find((x) => x.kind === scope);
      if (f) return f.vars;
      return this.map(scope === 'reusable' ? 'test' : 'reusable');
    }
    let m = this.scopes.get(scope);
    if (!m) this.scopes.set(scope, (m = new Map()));
    return m;
  }

  /** Lookup order: visible frames innermost first, then the fixed scopes. */
  private maps(): [VariableScope, Map<string, unknown>][] {
    return [
      ...this.visible().map((f): [VariableScope, Map<string, unknown>] => [f.kind, f.vars]),
      ...SCOPE_ORDER.map((s): [VariableScope, Map<string, unknown>] => [s, this.map(s)]),
    ];
  }

  /** A Call Test, group or step starts: its scope gets a fresh frame. */
  pushFrame(kind: StackScope, vars: Record<string, unknown> = {}): void {
    this.frames.push({ kind, vars: new Map(Object.entries(vars)) });
  }

  /** It ends: its frame, and every value stored in it, is dropped. Returns those values. */
  popFrame(kind: StackScope): Record<string, unknown> {
    const top = this.frames[this.frames.length - 1];
    if (!top || top.kind !== kind)
      throw new Error(`Variable frames out of order: ending ${kind}, open ${top?.kind ?? 'none'}`);
    this.frames.pop();
    return Object.fromEntries(top.vars);
  }

  /** Whether a Call Test is running (a `reusable` frame is open). */
  inCall(): boolean {
    return this.frames.some((f) => f.kind === 'reusable');
  }

  set(name: string, value: unknown, scope: VariableScope = 'test'): void {
    this.map(scope).set(name, value);
  }

  has(name: string): boolean {
    return this.get(name) !== undefined;
  }

  get(name: string): unknown {
    const maps = this.maps();
    for (const [, m] of maps) if (m.has(name)) return m.get(name);
    const lower = name.toLowerCase();
    for (const [, m] of maps) for (const [k, v] of m) if (k.toLowerCase() === lower) return v;
    return undefined;
  }

  /** Scope that currently provides `name`, if any. */
  scopeOf(name: string): VariableScope | undefined {
    return this.maps().find(([, m]) => m.has(name))?.[0];
  }

  /** Effective values (inner scopes win). */
  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [, m] of this.maps().reverse()) for (const [k, v] of m) out[k] = v;
    return out;
  }

  /** Every visible variable with the scope that provides it (inner scopes win). */
  entries(): { name: string; scope: VariableScope; value: unknown }[] {
    const seen = new Set<string>();
    const out: { name: string; scope: VariableScope; value: unknown }[] = [];
    for (const [scope, m] of this.maps())
      for (const [name, value] of m)
        if (!seen.has(name)) {
          seen.add(name);
          out.push({ name, scope, value });
        }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every value in the fixed scopes, outer scopes included (shadowed ones too). */
  declared(): { name: string; scope: VariableScope; value: unknown }[] {
    return SCOPE_ORDER.flatMap((scope) =>
      [...this.map(scope)].map(([name, value]) => ({ name, scope, value })),
    );
  }

  scope(scope: VariableScope): Record<string, unknown> {
    return Object.fromEntries(this.map(scope));
  }
}
