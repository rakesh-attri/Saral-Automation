import type { VariableScope } from '@saral/model';

/** Lookup order: innermost (test) to outermost (env). */
export const SCOPE_ORDER: readonly VariableScope[] = ['test', 'callable', 'plan', 'env'];

/** Variables in four scopes. Names are case-sensitive; lookup falls back to case-insensitive. */
export class VariableStore {
  private readonly scopes = new Map<VariableScope, Map<string, unknown>>(
    SCOPE_ORDER.map((s) => [s, new Map()]),
  );

  constructor(init: Partial<Record<VariableScope, Record<string, unknown>>> = {}) {
    for (const s of SCOPE_ORDER)
      for (const [k, v] of Object.entries(init[s] ?? {})) this.set(k, v, s);
  }

  private map(scope: VariableScope): Map<string, unknown> {
    let m = this.scopes.get(scope);
    if (!m) this.scopes.set(scope, (m = new Map()));
    return m;
  }

  set(name: string, value: unknown, scope: VariableScope = 'test'): void {
    this.map(scope).set(name, value);
  }

  has(name: string): boolean {
    return this.get(name) !== undefined;
  }

  get(name: string): unknown {
    for (const s of SCOPE_ORDER) {
      const m = this.map(s);
      if (m.has(name)) return m.get(name);
    }
    const lower = name.toLowerCase();
    for (const s of SCOPE_ORDER)
      for (const [k, v] of this.map(s)) if (k.toLowerCase() === lower) return v;
    return undefined;
  }

  /** Scope that currently provides `name`, if any. */
  scopeOf(name: string): VariableScope | undefined {
    return SCOPE_ORDER.find((s) => this.map(s).has(name));
  }

  /** Effective values (inner scopes win). */
  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const s of [...SCOPE_ORDER].reverse()) for (const [k, v] of this.map(s)) out[k] = v;
    return out;
  }

  scope(scope: VariableScope): Record<string, unknown> {
    return Object.fromEntries(this.map(scope));
  }
}
