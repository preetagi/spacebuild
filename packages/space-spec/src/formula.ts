/**
 * Zero-eval safe deterministic formula engine for Space computed fields.
 * Uses a strict recursive-descent tokenizer, parser, and AST evaluator.
 */

export type FormulaResult = number | string | boolean | null;

type TokenType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'null'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

type AstNode =
  | { kind: 'literal'; value: FormulaResult }
  | { kind: 'ident'; name: string }
  | { kind: 'unary'; op: '-' | '+' | '!'; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; name: string; args: AstNode[] };

const MAX_EXPRESSION_LENGTH = 2000;
const MAX_AST_DEPTH = 64;

const BUILTIN_ARITY: Record<string, { min: number; max: number }> = {
  round: { min: 1, max: 2 },
  min: { min: 1, max: 64 },
  max: { min: 1, max: 64 },
  abs: { min: 1, max: 1 },
  coalesce: { min: 1, max: 64 },
  if: { min: 2, max: 3 },
  days_until: { min: 1, max: 1 },
};

const TWO_CHAR_OPS = new Set(['==', '!=', '>=', '<=', '&&', '||']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '!']);

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expression.length;

  while (i < len) {
    const ch = expression[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(', pos: i });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')', pos: i });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',', pos: i });
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i += 1;
      let str = '';
      let closed = false;
      while (i < len) {
        const cur = expression[i];
        if (cur === '\\') {
          i += 1;
          if (i >= len) {
            throw new Error(`Unterminated escape sequence at position ${i}`);
          }
          const esc = expression[i];
          if (esc === 'n') str += '\n';
          else if (esc === 't') str += '\t';
          else if (esc === 'r') str += '\r';
          else str += esc;
          i += 1;
          continue;
        }
        if (cur === quote) {
          closed = true;
          i += 1;
          break;
        }
        str += cur;
        i += 1;
      }
      if (!closed) {
        throw new Error(`Unterminated string literal starting at position ${start}`);
      }
      tokens.push({ type: 'string', value: str, pos: start });
      continue;
    }

    const isDigit = ch >= '0' && ch <= '9';
    const isLeadingDot =
      ch === '.' && i + 1 < len && expression[i + 1] >= '0' && expression[i + 1] <= '9';
    if (isDigit || isLeadingDot) {
      const start = i;
      let seenDot = ch === '.';
      i += 1;
      while (i < len) {
        const c = expression[i];
        if (c >= '0' && c <= '9') {
          i += 1;
        } else if (c === '.' && !seenDot) {
          seenDot = true;
          i += 1;
        } else {
          break;
        }
      }
      const raw = expression.slice(start, i);
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        throw new Error(`Invalid numeric literal "${raw}" at position ${start}`);
      }
      tokens.push({ type: 'number', value: raw, pos: start });
      continue;
    }

    if (i + 1 < len && TWO_CHAR_OPS.has(expression.slice(i, i + 2))) {
      tokens.push({ type: 'op', value: expression.slice(i, i + 2), pos: i });
      i += 2;
      continue;
    }

    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i += 1;
      continue;
    }

    const isIdentStart =
      (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
    if (isIdentStart) {
      const start = i;
      i += 1;
      while (i < len) {
        const c = expression[i];
        const ok =
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c === '_';
        if (!ok) break;
        i += 1;
      }
      const word = expression.slice(start, i);
      if (word === 'true' || word === 'false') {
        tokens.push({ type: 'boolean', value: word, pos: start });
      } else if (word === 'null') {
        tokens.push({ type: 'null', value: word, pos: start });
      } else {
        tokens.push({ type: 'ident', value: word, pos: start });
      }
      continue;
    }

    throw new Error(`Unexpected character "${ch}" at position ${i}`);
  }

  tokens.push({ type: 'eof', value: '', pos: len });
  return tokens;
}

class FormulaParser {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.pos] ?? this.tokens[this.tokens.length - 1];
  }

  private consume(): Token {
    const tok = this.peek();
    if (tok.type !== 'eof') {
      this.pos += 1;
    }
    return tok;
  }

  parse(): AstNode {
    const node = this.parseOr(0);
    const trailing = this.peek();
    if (trailing.type !== 'eof') {
      throw new Error(`Unexpected token "${trailing.value}" at position ${trailing.pos}`);
    }
    return node;
  }

  private checkDepth(depth: number): void {
    if (depth > MAX_AST_DEPTH) {
      throw new Error(`Formula exceeds maximum nesting depth of ${MAX_AST_DEPTH}`);
    }
  }

  private parseOr(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseAnd(depth + 1);
    while (this.peek().type === 'op' && this.peek().value === '||') {
      const op = this.consume().value;
      const right = this.parseAnd(depth + 1);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAnd(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseEquality(depth + 1);
    while (this.peek().type === 'op' && this.peek().value === '&&') {
      const op = this.consume().value;
      const right = this.parseEquality(depth + 1);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseEquality(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseComparison(depth + 1);
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '==' || this.peek().value === '!=')
    ) {
      const op = this.consume().value;
      const right = this.parseComparison(depth + 1);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseComparison(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseAdditive(depth + 1);
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '<' ||
        this.peek().value === '<=' ||
        this.peek().value === '>' ||
        this.peek().value === '>=')
    ) {
      const op = this.consume().value;
      const right = this.parseAdditive(depth + 1);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseMultiplicative(depth + 1);
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '+' || this.peek().value === '-')
    ) {
      const op = this.consume().value;
      const right = this.parseMultiplicative(depth + 1);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseUnary(depth + 1);
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary(depth + 1);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(depth: number): AstNode {
    this.checkDepth(depth);
    const tok = this.peek();
    if (tok.type === 'op' && (tok.value === '-' || tok.value === '+' || tok.value === '!')) {
      this.consume();
      const arg = this.parseUnary(depth + 1);
      return { kind: 'unary', op: tok.value, arg };
    }
    return this.parsePrimary(depth + 1);
  }

  private parsePrimary(depth: number): AstNode {
    this.checkDepth(depth);
    const tok = this.peek();

    if (tok.type === 'number') {
      this.consume();
      return { kind: 'literal', value: Number(tok.value) };
    }
    if (tok.type === 'string') {
      this.consume();
      return { kind: 'literal', value: tok.value };
    }
    if (tok.type === 'boolean') {
      this.consume();
      return { kind: 'literal', value: tok.value === 'true' };
    }
    if (tok.type === 'null') {
      this.consume();
      return { kind: 'literal', value: null };
    }
    if (tok.type === 'lparen') {
      this.consume();
      const expr = this.parseOr(depth + 1);
      const close = this.peek();
      if (close.type !== 'rparen') {
        throw new Error(`Expected ")" at position ${close.pos}`);
      }
      this.consume();
      return expr;
    }
    if (tok.type === 'ident') {
      this.consume();
      if (this.peek().type === 'lparen') {
        this.consume();
        const args: AstNode[] = [];
        if (this.peek().type !== 'rparen') {
          args.push(this.parseOr(depth + 1));
          while (this.peek().type === 'comma') {
            this.consume();
            args.push(this.parseOr(depth + 1));
          }
        }
        const close = this.peek();
        if (close.type !== 'rparen') {
          throw new Error(`Expected ")" after function arguments at position ${close.pos}`);
        }
        this.consume();
        return { kind: 'call', name: tok.value, args };
      }
      return { kind: 'ident', name: tok.value };
    }

    throw new Error(
      tok.type === 'eof'
        ? `Unexpected end of formula at position ${tok.pos}`
        : `Unexpected token "${tok.value}" at position ${tok.pos}`
    );
  }
}

function validateAstFunctions(
  node: AstNode,
  helpers?: Record<string, unknown>
): void {
  if (node.kind === 'unary') {
    validateAstFunctions(node.arg, helpers);
    return;
  }
  if (node.kind === 'binary') {
    validateAstFunctions(node.left, helpers);
    validateAstFunctions(node.right, helpers);
    return;
  }
  if (node.kind === 'call') {
    const spec = BUILTIN_ARITY[node.name];
    const hasCustomHelper = Boolean(helpers && typeof helpers[node.name] === 'function');
    if (!spec && !hasCustomHelper) {
      throw new Error(`Unknown formula function "${node.name}"`);
    }
    if (spec && (node.args.length < spec.min || node.args.length > spec.max)) {
      throw new Error(
        `Function "${node.name}" expects ${spec.min === spec.max ? spec.min : `${spec.min}..${spec.max}`} arguments, got ${node.args.length}`
      );
    }
    for (const arg of node.args) {
      validateAstFunctions(arg, helpers);
    }
  }
}

function parseFormulaAst(
  expression: string,
  validateBuiltins = true,
  helpers?: Record<string, unknown>
): AstNode {
  if (typeof expression !== 'string' || expression.trim().length === 0) {
    throw new Error('Formula expression must be a non-empty string');
  }
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Formula expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} chars`);
  }
  const tokens = tokenize(expression);
  const parser = new FormulaParser(tokens);
  const ast = parser.parse();
  if (validateBuiltins) {
    validateAstFunctions(ast, helpers);
  }
  return ast;
}

/**
 * Validates formula syntax and built-in function names/arities without using eval.
 */
export function validateFormulaSyntax(expression: string): { valid: boolean; error?: string } {
  try {
    parseFormulaAst(expression, true);
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function normalizeResult(value: unknown): FormulaResult {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  return null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toNumberOrZero(value: unknown): number {
  return toFiniteNumber(value) ?? 0;
}

function computeDaysUntil(dateInput: unknown, nowRef: unknown): number | null {
  if (typeof dateInput !== 'string') return null;
  const trimmed = dateInput.trim();
  if (!trimmed) return null;

  let targetUtcMidnight: number;
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]) - 1;
    const day = Number(isoDateMatch[3]);
    const dt = new Date(Date.UTC(year, month, day));
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month ||
      dt.getUTCDate() !== day
    ) {
      return null;
    }
    targetUtcMidnight = dt.getTime();
  } else {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    targetUtcMidnight = Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate()
    );
  }

  let nowDate: Date;
  if (nowRef instanceof Date) {
    nowDate = nowRef;
  } else if (typeof nowRef === 'string' || typeof nowRef === 'number') {
    const parsedNow = new Date(nowRef);
    nowDate = Number.isNaN(parsedNow.getTime()) ? new Date() : parsedNow;
  } else {
    nowDate = new Date();
  }

  const todayUtcMidnight = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate()
  );

  return Math.round((targetUtcMidnight - todayUtcMidnight) / 86_400_000);
}

function evalNode(
  node: AstNode,
  rowValues: Record<string, unknown>,
  helpers?: Record<string, unknown>
): FormulaResult {
  switch (node.kind) {
    case 'literal':
      return node.value;

    case 'ident': {
      if (Object.prototype.hasOwnProperty.call(rowValues, node.name)) {
        return normalizeResult(rowValues[node.name]);
      }
      if (helpers && Object.prototype.hasOwnProperty.call(helpers, node.name)) {
        const helperVal = helpers[node.name];
        if (typeof helperVal !== 'function') {
          return normalizeResult(helperVal);
        }
      }
      return null;
    }

    case 'unary': {
      const val = evalNode(node.arg, rowValues, helpers);
      if (node.op === '!') {
        return !val;
      }
      const num = toNumberOrZero(val);
      if (node.op === '-') {
        return num === 0 ? 0 : -num;
      }
      return num;
    }

    case 'binary': {
      if (node.op === '&&') {
        const left = evalNode(node.left, rowValues, helpers);
        if (!left) return false;
        return Boolean(evalNode(node.right, rowValues, helpers));
      }
      if (node.op === '||') {
        const left = evalNode(node.left, rowValues, helpers);
        if (left) return true;
        return Boolean(evalNode(node.right, rowValues, helpers));
      }

      const left = evalNode(node.left, rowValues, helpers);
      const right = evalNode(node.right, rowValues, helpers);

      switch (node.op) {
        case '==': {
          if (left === null && right === null) return true;
          return left === right;
        }
        case '!=': {
          if (left === null && right === null) return false;
          return left !== right;
        }
        case '<':
        case '<=':
        case '>':
        case '>=': {
          if (left === null || right === null) return false;
          const leftNum = toFiniteNumber(left);
          const rightNum = toFiniteNumber(right);
          let cmp: number | null = null;
          if (leftNum !== null && rightNum !== null) {
            cmp = leftNum < rightNum ? -1 : leftNum > rightNum ? 1 : 0;
          } else if (typeof left === 'string' && typeof right === 'string') {
            cmp = left < right ? -1 : left > right ? 1 : 0;
          }
          if (cmp === null) return false;
          if (node.op === '<') return cmp < 0;
          if (node.op === '<=') return cmp <= 0;
          if (node.op === '>') return cmp > 0;
          return cmp >= 0;
        }
        case '+': {
          if (typeof left === 'string' && typeof right === 'string') {
            return left + right;
          }
          if (typeof left === 'string' || typeof right === 'string') {
            const leftNum = toFiniteNumber(left);
            const rightNum = toFiniteNumber(right);
            if (leftNum !== null && rightNum !== null) {
              return normalizeResult(leftNum + rightNum);
            }
            const leftStr = left === null ? '' : String(left);
            const rightStr = right === null ? '' : String(right);
            return leftStr + rightStr;
          }
          return normalizeResult(toNumberOrZero(left) + toNumberOrZero(right));
        }
        case '-':
          return normalizeResult(toNumberOrZero(left) - toNumberOrZero(right));
        case '*':
          return normalizeResult(toNumberOrZero(left) * toNumberOrZero(right));
        case '/': {
          const divisor = toNumberOrZero(right);
          if (divisor === 0) return 0;
          return normalizeResult(toNumberOrZero(left) / divisor);
        }
        case '%': {
          const divisor = toNumberOrZero(right);
          if (divisor === 0) return 0;
          return normalizeResult(toNumberOrZero(left) % divisor);
        }
        default:
          return null;
      }
    }

    case 'call': {
      switch (node.name) {
        case 'if': {
          if (node.args.length < 2) return null;
          const cond = evalNode(node.args[0], rowValues, helpers);
          if (cond) {
            return evalNode(node.args[1], rowValues, helpers);
          }
          return node.args.length >= 3
            ? evalNode(node.args[2], rowValues, helpers)
            : null;
        }
        case 'coalesce': {
          for (const arg of node.args) {
            const val = evalNode(arg, rowValues, helpers);
            if (val !== null) return val;
          }
          return null;
        }
        case 'round': {
          if (node.args.length < 1) return 0;
          const x = toNumberOrZero(evalNode(node.args[0], rowValues, helpers));
          const decRaw =
            node.args.length >= 2
              ? toNumberOrZero(evalNode(node.args[1], rowValues, helpers))
              : 0;
          const decimals = Math.max(0, Math.min(10, Math.trunc(decRaw)));
          const factor = 10 ** decimals;
          const rounded = Math.round((x + Number.EPSILON) * factor) / factor;
          return normalizeResult(rounded === 0 ? 0 : rounded);
        }
        case 'abs': {
          if (node.args.length < 1) return 0;
          return normalizeResult(Math.abs(toNumberOrZero(evalNode(node.args[0], rowValues, helpers))));
        }
        case 'min':
        case 'max': {
          const nums: number[] = [];
          for (const arg of node.args) {
            const val = evalNode(arg, rowValues, helpers);
            const num = toFiniteNumber(val);
            if (num !== null) nums.push(num);
          }
          if (nums.length === 0) return 0;
          return node.name === 'min' ? Math.min(...nums) : Math.max(...nums);
        }
        case 'days_until': {
          if (node.args.length < 1) return null;
          const dateVal = evalNode(node.args[0], rowValues, helpers);
          return computeDaysUntil(dateVal, helpers?.now);
        }
        default: {
          const customFn = helpers?.[node.name];
          if (typeof customFn === 'function') {
            const evalArgs = node.args.map((arg) => evalNode(arg, rowValues, helpers));
            return normalizeResult(customFn(...evalArgs));
          }
          return null;
        }
      }
    }
  }
}

/**
 * Deterministically evaluates a safe arithmetic/logical formula against record values.
 * Never uses eval/new Function and never throws or returns NaN/Infinity.
 */
export function evaluateFormula(
  expression: string,
  rowValues: Record<string, unknown> = {},
  helpers?: Record<string, unknown>
): FormulaResult {
  try {
    const safeRow =
      rowValues && typeof rowValues === 'object' && !Array.isArray(rowValues)
        ? rowValues
        : {};
    const ast = parseFormulaAst(expression, true, helpers);
    return evalNode(ast, safeRow, helpers);
  } catch {
    return null;
  }
}
