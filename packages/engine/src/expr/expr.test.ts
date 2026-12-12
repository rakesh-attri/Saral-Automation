import { describe, expect, it } from 'vitest';
import { evaluate, evaluateText, ExpressionError, parseTemplate, type EvalScope } from './index';
import { addToDate, formatDate, parseDate } from './dates';

const vars: Record<string, unknown> = {
  name: 'Ada',
  n: 4,
  lead: { Id: '00Q000000000001AAA', Status: 'Open' },
  rows: [{ Name: 'B' }, { Name: 'A' }],
  list: ['a', 'b', 'c'],
};
const scope: EvalScope = {
  lookup: (k) => vars[k],
  testName: 'Create Lead',
  now: () => new Date(2026, 11, 8, 9, 30, 15),
  env: { SARAL_X: 'from-env' },
};
const ev = (t: string) => evaluate(t, scope);

describe('templates', () => {
  it('passes plain text through and interpolates variables', () => {
    expect(ev('hello')).toBe('hello');
    expect(ev('Hi {name}!')).toBe('Hi Ada!');
    expect(ev('{n}')).toBe(4);
    expect(ev('{lead.Status}')).toBe('Open');
    expect(ev('{lead.status}')).toBe('Open');
    expect(ev('{rows.1.Name}')).toBe('A');
  });
  it('returns raw values for a single expression and text for mixed templates', () => {
    expect(ev('{list}')).toEqual(['a', 'b', 'c']);
    expect(ev('x{list}')).toBe('xa;b;c');
  });
  it('supports escapes and braces in quoted strings', () => {
    expect(ev('\\{name\\}')).toBe('{name}');
    expect(ev("{'a}b'}")).toBe('a}b');
    expect(ev('{"it\\"s"}')).toBe('it"s');
  });
  it('evaluates operators', () => {
    expect(ev('{n + 1}')).toBe(5);
    expect(ev('{n * 2 - 3}')).toBe(5);
    expect(ev('{-n}')).toBe(-4);
    expect(ev("{name & '!'}")).toBe('Ada!');
    expect(ev('{n >= 4}')).toBe(true);
    expect(ev("{name = 'Ada'}")).toBe(true);
    expect(ev('{(1 + 2) * 3}')).toBe(9);
  });
  it('knows TODAY and NOW', () => {
    expect(ev('{TODAY}')).toBe('2026-12-08');
    expect(ev('{NOW}')).toBe('2026-12-08T09:30:15');
  });
  it('reports errors with position', () => {
    expect(() => ev('{missing}')).toThrow(/Unknown variable "missing"/);
    expect(() => ev('{lead.Nope}')).toThrow(/has no "Nope"/);
    expect(() => ev('{Nope()}')).toThrow(/Unknown function/);
    expect(() => ev('{1 +}')).toThrow(ExpressionError);
    expect(() => ev('{name')).toThrow(/Missing "}"/);
    expect(() => ev('{#}')).toThrow(/Unexpected character/);
  });
  it('splits into parts', () => {
    expect(parseTemplate('a{b}c').map((p) => p.kind)).toEqual(['text', 'expr', 'text']);
  });
});

describe('functions', () => {
  it('dates', () => {
    expect(ev('{DateAdd(TODAY, 3)}')).toBe('2026-12-11');
    expect(ev("{DateAdd('2026-01-31', 1, 'months')}")).toBe('2026-02-28');
    expect(ev("{DateAdd('2026-12-08T10:00', 90, 'minutes')}")).toBe('2026-12-08T11:30:00');
    expect(ev("{DateFormat('2026-12-08', 'dd/MM/yyyy')}")).toBe('08/12/2026');
    expect(ev("{DateParse('12/8/2026', 'M/d/yyyy')}")).toBe('2026-12-08');
    expect(ev("{DateParse('Dec 8, 2026 3:05 PM', 'MMM d, yyyy h:mm a')}")).toBe(
      '2026-12-08T15:05:00',
    );
  });
  it('numbers', () => {
    expect(ev('{NumberFormat(1234.5)}')).toBe('1,234.50');
    expect(ev("{NumberFormat(1234.5, 1, 'de-DE')}")).toBe('1.234,5');
    expect(ev('{Round(2.345, 2)}')).toBe(2.35);
    expect(ev('{Round(2.5)}')).toBe(3);
    expect(() => ev("{Round('x')}")).toThrow(/not a number/);
  });
  it('strings', () => {
    expect(ev("{StringReplace('a-b-c', '-', '+')}")).toBe('a+b+c');
    expect(ev("{StringTrim('  x ')}")).toBe('x');
    expect(ev("{StringNormalize(' a \t b  ')}")).toBe('a b');
    expect(ev('{Upper(name)}')).toBe('ADA');
    expect(ev("{Concat(name, '-', n)}")).toBe('Ada-4');
  });
  it('lists and logic', () => {
    expect(ev('{Count(list)}')).toBe(3);
    expect(ev('{Count(rows)}')).toBe(2);
    expect(ev("{Count('a;b')}")).toBe(2);
    expect(ev('{IsSorted(list)}')).toBe(true);
    expect(ev("{IsSorted(list, 'desc')}")).toBe(false);
    expect(ev("{IsSorted('10;9;1', 'desc')}")).toBe(true);
    expect(ev('{Not(true)}')).toBe(false);
    expect(ev("{Not('')}")).toBe(true);
    expect(ev("{If(n > 3, 'big', 'small')}")).toBe('big');
  });
  it('environment, test name, unique ids', () => {
    expect(ev("{GetEnvironmentVariable('SARAL_X')}")).toBe('from-env');
    expect(ev("{GetEnvironmentVariable('NOPE', 'dflt')}")).toBe('dflt');
    expect(ev('{TestCaseName()}')).toBe('Create Lead');
    const a = evaluateText('{UniqueId()}', scope);
    const b = evaluateText('{UniqueId()}', scope);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[a-z0-9]+$/);
    expect(evaluateText('{UniqueId(6)}', scope)).toHaveLength(6);
  });
  it('function names are case-insensitive and extensible', () => {
    expect(ev('{upper(name)}')).toBe('ADA');
    expect(
      evaluate('{Twice(n)}', { ...scope, functions: { Twice: (_e, v) => Number(v) * 2 } }),
    ).toBe(8);
  });
});

describe('date helpers', () => {
  it('format/parse round trip', () => {
    const d = new Date(2026, 0, 5, 7, 8, 9);
    expect(formatDate(d, "yyyy-MM-dd'T'HH:mm:ss")).toBe('2026-01-05T07:08:09');
    expect(parseDate('05.01.26', 'dd.MM.yy')).toBe('2026-01-05');
    expect(addToDate('2024-02-29', 1, 'years')).toBe('2025-03-01');
    expect(() => addToDate('nope', 1)).toThrow(/Not a date/);
  });
});

describe('regex match, split and run functions', () => {
  it('RegexMatch returns the match and its groups', () => {
    expect(ev('{RegexMatch("Case 00001234 opened", "Case (\\\\d+) (\\\\w+)")}')).toEqual([
      'Case 00001234 opened',
      '00001234',
      'opened',
    ]);
    expect(ev('{RegexMatch("abc", "(x)?b")}')).toEqual(['b', '']);
    expect(ev('{RegexMatch("abc", "z")}')).toEqual([]);
    expect(ev('{RegexMatch("ABC", "b", "i")}')).toEqual(['B']);
    expect(ev('{Count(RegexMatch("ab", "(a)(b)"))}')).toBe(3);
    expect(() => ev('{RegexMatch("a", "(")}')).toThrow(/RegexMatch/);
  });
  it('StringSplit returns a list that Count accepts', () => {
    expect(ev('{StringSplit("a,b,,c", ",")}')).toEqual(['a', 'b', '', 'c']);
    expect(ev('{Count(StringSplit("a,b,c", ","))}')).toBe(3);
    expect(ev('{Count(StringSplit("", ","))}')).toBe(0);
    expect(ev('{StringSplit("a.b", ".")}')).toEqual(['a', 'b']); // literal, not a pattern
    expect(ev('{StringSplit("ab", "")}')).toEqual(['a', 'b']);
  });
  it('EnvironmentName and TestPath come from the run context', () => {
    const run: EvalScope = {
      ...scope,
      environment: 'uat',
      testPath: 'tests/lead/CreateLead.test.yaml',
    };
    expect(evaluate('{EnvironmentName()}', run)).toBe('uat');
    expect(evaluate('{TestPath()}', run)).toBe('tests/lead/CreateLead.test.yaml');
    expect(ev('{EnvironmentName()}')).toBe('');
    expect(ev('{TestPath()}')).toBe('');
  });
});
