import { EmbeddedActionsParser, Lexer, createToken, type IToken } from 'chevrotain';

/** AST of the expression inside `{…}`. */
export type Expr =
  | { kind: 'literal'; value: string | number | boolean | null }
  | { kind: 'path'; segments: (string | number)[] }
  | { kind: 'call'; name: string; args: Expr[] }
  | { kind: 'unary'; op: '-'; arg: Expr }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr };

export type BinaryOp = '+' | '-' | '*' | '/' | '&' | '=' | '!=' | '<' | '<=' | '>' | '>=';

const WhiteSpace = createToken({ name: 'WhiteSpace', pattern: /\s+/, group: Lexer.SKIPPED });
const StringLit = createToken({
  name: 'StringLit',
  pattern: /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/,
});
const NumberLit = createToken({ name: 'NumberLit', pattern: /\d+(?:\.\d+)?/ });
const Identifier = createToken({ name: 'Identifier', pattern: /[A-Za-z_][A-Za-z0-9_]*/ });
const True = createToken({ name: 'True', pattern: /true\b/i, longer_alt: Identifier });
const False = createToken({ name: 'False', pattern: /false\b/i, longer_alt: Identifier });
const Null = createToken({ name: 'Null', pattern: /null\b/i, longer_alt: Identifier });
const LParen = createToken({ name: 'LParen', pattern: /\(/ });
const RParen = createToken({ name: 'RParen', pattern: /\)/ });
const Comma = createToken({ name: 'Comma', pattern: /,/ });
const Dot = createToken({ name: 'Dot', pattern: /\./ });
const CompareOp = createToken({ name: 'CompareOp', pattern: /<=|>=|!=|==|=|<|>/ });
const AddOp = createToken({ name: 'AddOp', pattern: /[+\-&]/ });
const MulOp = createToken({ name: 'MulOp', pattern: /[*/]/ });

const ALL = [
  WhiteSpace,
  StringLit,
  NumberLit,
  True,
  False,
  Null,
  Identifier,
  LParen,
  RParen,
  Comma,
  Dot,
  CompareOp,
  AddOp,
  MulOp,
];
const lexer = new Lexer(ALL, { positionTracking: 'onlyOffset' });

function unquote(raw: string): string {
  return raw
    .slice(1, -1)
    .replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

class ExprParser extends EmbeddedActionsParser {
  constructor() {
    super(ALL, { recoveryEnabled: false });
    this.performSelfAnalysis();
  }

  expression = this.RULE('expression', (): Expr => {
    let left = this.SUBRULE(this.additive);
    this.OPTION(() => {
      const op = this.CONSUME(CompareOp).image;
      const right = this.SUBRULE2(this.additive);
      left = { kind: 'binary', op: (op === '==' ? '=' : op) as BinaryOp, left, right };
    });
    return left;
  });

  additive = this.RULE('additive', (): Expr => {
    let left = this.SUBRULE(this.multiplicative);
    this.MANY(() => {
      const op = this.CONSUME(AddOp).image as BinaryOp;
      const right = this.SUBRULE2(this.multiplicative);
      left = { kind: 'binary', op, left, right };
    });
    return left;
  });

  multiplicative = this.RULE('multiplicative', (): Expr => {
    let left = this.SUBRULE(this.unary);
    this.MANY(() => {
      const op = this.CONSUME(MulOp).image as BinaryOp;
      const right = this.SUBRULE2(this.unary);
      left = { kind: 'binary', op, left, right };
    });
    return left;
  });

  unary = this.RULE('unary', (): Expr => {
    return this.OR([
      {
        GATE: () => this.LA(1).image === '-',
        ALT: () => {
          this.CONSUME(AddOp);
          return { kind: 'unary', op: '-', arg: this.SUBRULE(this.unary) } as Expr;
        },
      },
      { ALT: () => this.SUBRULE(this.primary) },
    ]);
  });

  primary = this.RULE('primary', (): Expr => {
    return this.OR([
      { ALT: () => ({ kind: 'literal', value: unquote(this.CONSUME(StringLit).image) }) as Expr },
      { ALT: () => ({ kind: 'literal', value: Number(this.CONSUME(NumberLit).image) }) as Expr },
      { ALT: () => (this.CONSUME(True), { kind: 'literal', value: true }) as Expr },
      { ALT: () => (this.CONSUME(False), { kind: 'literal', value: false }) as Expr },
      { ALT: () => (this.CONSUME(Null), { kind: 'literal', value: null }) as Expr },
      {
        ALT: () => {
          this.CONSUME(LParen);
          const e = this.SUBRULE(this.expression);
          this.CONSUME(RParen);
          return e;
        },
      },
      { ALT: () => this.SUBRULE(this.reference) },
    ]);
  });

  /** `Name(args…)` or a dotted path `a.b.0.c`. */
  reference = this.RULE('reference', (): Expr => {
    const name = this.CONSUME(Identifier).image;
    return this.OR([
      {
        ALT: () => {
          this.CONSUME(LParen);
          const args: Expr[] = [];
          this.MANY_SEP({ SEP: Comma, DEF: () => args.push(this.SUBRULE(this.expression)) });
          this.CONSUME(RParen);
          return { kind: 'call', name, args } as Expr;
        },
      },
      {
        ALT: () => {
          const segments: (string | number)[] = [name];
          this.MANY(() => {
            this.CONSUME(Dot);
            this.OR2([
              { ALT: () => segments.push(this.CONSUME2(Identifier).image) },
              { ALT: () => segments.push(Number(this.CONSUME(NumberLit).image)) },
            ]);
          });
          return { kind: 'path', segments } as Expr;
        },
      },
    ]);
  });
}

const parser = new ExprParser();

export class ExpressionError extends Error {
  constructor(
    message: string,
    readonly source: string,
    readonly offset?: number,
  ) {
    super(`${message} in "${source}"${offset !== undefined ? ` at ${offset}` : ''}`);
    this.name = 'ExpressionError';
  }
}

/** Parses the text between braces (without the braces). */
export function parseExpression(source: string): Expr {
  const lexed = lexer.tokenize(source);
  const lexErr = lexed.errors[0];
  if (lexErr)
    throw new ExpressionError(
      `Unexpected character "${source[lexErr.offset] ?? ''}"`,
      source,
      lexErr.offset,
    );
  parser.input = lexed.tokens;
  const ast = parser.expression();
  const err = parser.errors[0];
  if (err) {
    const tok: IToken = err.token;
    throw new ExpressionError(
      Number.isNaN(tok.startOffset) ? 'Unexpected end of expression' : `Unexpected "${tok.image}"`,
      source,
      Number.isNaN(tok.startOffset) ? source.length : tok.startOffset,
    );
  }
  return ast;
}

export type TemplatePart =
  { kind: 'text'; text: string } | { kind: 'expr'; source: string; expr: Expr };

/**
 * Splits a value template into literal text and `{expression}` parts. `\{` and `\}` are literal
 * braces; quotes inside an expression may contain braces.
 */
export function parseTemplate(template: string): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let text = '';
  for (let i = 0; i < template.length; i++) {
    const ch = template[i];
    if (ch === '\\' && (template[i + 1] === '{' || template[i + 1] === '}')) {
      text += template[++i];
      continue;
    }
    if (ch !== '{') {
      text += ch;
      continue;
    }
    let j = i + 1;
    let quote: string | null = null;
    for (; j < template.length; j++) {
      const c = template[j];
      if (quote) {
        if (c === '\\') j++;
        else if (c === quote) quote = null;
      } else if (c === "'" || c === '"') quote = c;
      else if (c === '}') break;
    }
    if (j >= template.length) throw new ExpressionError('Missing "}"', template, i);
    if (text) parts.push({ kind: 'text', text });
    text = '';
    const source = template.slice(i + 1, j);
    parts.push({ kind: 'expr', source, expr: parseExpression(source) });
    i = j;
  }
  if (text) parts.push({ kind: 'text', text });
  return parts;
}
