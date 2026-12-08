import {
  BUILTIN_FUNCTIONS,
  toNumber,
  toText,
  type ExprFunction,
  type FunctionEnv,
} from './functions';
import { ExpressionError, parseTemplate, type Expr, type TemplatePart } from './parser';
import { toCanonical } from './dates';

/** Resolves the first segment of a path (`{lead}` in `{lead.Id}`); `undefined` = unknown. */
export type VariableLookup = (name: string) => unknown;

export interface EvalScope extends FunctionEnv {
  lookup: VariableLookup;
  functions?: Record<string, ExprFunction>;
}

const cache = new Map<string, TemplatePart[]>();
function parts(template: string): TemplatePart[] {
  let p = cache.get(template);
  if (!p) {
    p = parseTemplate(template);
    if (cache.size > 2000) cache.clear();
    cache.set(template, p);
  }
  return p;
}

/** Looks up `key` on an object case-insensitively (Salesforce field names are). */
function member(obj: unknown, key: string | number): unknown {
  if (obj === null || obj === undefined) return undefined;
  if (Array.isArray(obj) && typeof key === 'number') return obj[key];
  if (typeof obj !== 'object') return undefined;
  const rec = obj as Record<string, unknown>;
  if (String(key) in rec) return rec[String(key)];
  const lower = String(key).toLowerCase();
  const hit = Object.keys(rec).find((k) => k.toLowerCase() === lower);
  return hit === undefined ? undefined : rec[hit];
}

function findFunction(scope: EvalScope, name: string): ExprFunction | undefined {
  const all = { ...BUILTIN_FUNCTIONS, ...scope.functions };
  if (all[name]) return all[name];
  const lower = name.toLowerCase();
  const key = Object.keys(all).find((k) => k.toLowerCase() === lower);
  return key ? all[key] : undefined;
}

function compare(a: unknown, b: unknown): number {
  const na = Number(a),
    nb = Number(b);
  if (toText(a) !== '' && toText(b) !== '' && !Number.isNaN(na) && !Number.isNaN(nb))
    return na - nb;
  return toText(a).localeCompare(toText(b));
}

export function evalExpr(e: Expr, scope: EvalScope, source = ''): unknown {
  switch (e.kind) {
    case 'literal':
      return e.value;
    case 'path': {
      const [head, ...rest] = e.segments;
      let v = scope.lookup(String(head));
      if (v === undefined && rest.length === 0) {
        const up = String(head).toUpperCase();
        if (up === 'TODAY') return toCanonical(scope.now(), false);
        if (up === 'NOW') return toCanonical(scope.now(), true);
      }
      if (v === undefined) throw new ExpressionError(`Unknown variable "${String(head)}"`, source);
      for (const seg of rest) {
        v = member(v, seg);
        if (v === undefined)
          throw new ExpressionError(`"${e.segments.join('.')}" has no "${String(seg)}"`, source);
      }
      return v;
    }
    case 'call': {
      const fn = findFunction(scope, e.name);
      if (!fn) throw new ExpressionError(`Unknown function "${e.name}"`, source);
      try {
        return fn(scope, ...e.args.map((a) => evalExpr(a, scope, source)));
      } catch (err) {
        if (err instanceof ExpressionError) throw err;
        throw new ExpressionError(`${e.name}: ${(err as Error).message}`, source);
      }
    }
    case 'unary':
      return -toNumber(evalExpr(e.arg, scope, source));
    case 'binary': {
      const l = evalExpr(e.left, scope, source);
      const r = evalExpr(e.right, scope, source);
      switch (e.op) {
        case '&':
          return toText(l) + toText(r);
        case '+':
          return typeof l === 'number' && typeof r === 'number' ? l + r : toNumber(l) + toNumber(r);
        case '-':
          return toNumber(l) - toNumber(r);
        case '*':
          return toNumber(l) * toNumber(r);
        case '/':
          return toNumber(l) / toNumber(r);
        case '=':
          return toText(l) === toText(r);
        case '!=':
          return toText(l) !== toText(r);
        case '<':
          return compare(l, r) < 0;
        case '<=':
          return compare(l, r) <= 0;
        case '>':
          return compare(l, r) > 0;
        case '>=':
          return compare(l, r) >= 0;
      }
    }
  }
}

/**
 * Evaluates a value template. A template that is exactly one `{…}` returns the raw value
 * (list, record, number…); anything else returns text.
 */
export function evaluate(template: string, scope: EvalScope): unknown {
  const p = parts(template);
  const only = p[0];
  if (p.length === 1 && only?.kind === 'expr') return evalExpr(only.expr, scope, only.source);
  return p
    .map((x) => (x.kind === 'text' ? x.text : toText(evalExpr(x.expr, scope, x.source))))
    .join('');
}

export function evaluateText(template: string, scope: EvalScope): string {
  return toText(evaluate(template, scope));
}

/** Throws ExpressionError when the template does not parse (for editors / lint). */
export function validateTemplate(template: string): void {
  parseTemplate(template);
}
