import { Token, TokenType } from './tokens.js';
import { COMPONENT_GRAMMAR, GRAMMAR_LIMITS } from '../agent/schema.js';

const PARAM_COMPONENTS = COMPONENT_GRAMMAR.map((spec) => ({ prefix: spec.prefix, type: spec.token, argCount: spec.maxArgs }));
const STRUCTURAL_PREFIXES = ['card-[', 'row-[', 'col-[', 'primary-[', 'supporting-[', 'secondary-['];
const PARTIAL_PREFIXES = [...PARAM_COMPONENTS.map((spec) => spec.prefix), ...STRUCTURAL_PREFIXES, 'divider'];

/** Incremental lexer. A token is emitted only after its end is unambiguous. */
export class StreamLexer {
  private buffer = '';
  private byteCount = 0;
  private failed = false;
  public push(chunk: string): Token[] {
    if (this.failed) return [];
    if (typeof chunk !== 'string') { this.failed = true; return [{ type: TokenType.ERROR, raw: '', parts: ['Input chunk must be a string.'] }]; }
    this.byteCount += new TextEncoder().encode(chunk).byteLength;
    if (this.byteCount > GRAMMAR_LIMITS.maxBytes) {
      this.failed = true; this.buffer = '';
      return [{ type: TokenType.ERROR, raw: '', parts: [`Input exceeds the ${GRAMMAR_LIMITS.maxBytes}-byte limit.`] }];
    }
    this.buffer += chunk; return this.drain(false);
  }
  public flush(): Token[] { return this.drain(true); }
  public reset(): void { this.buffer = ''; this.byteCount = 0; this.failed = false; }

  private drain(isFinal: boolean): Token[] {
    const tokens: Token[] = [];
    let idx = 0;
    while (idx < this.buffer.length) {
      while (idx < this.buffer.length && /\s/.test(this.buffer[idx])) idx++;
      if (idx >= this.buffer.length) break;
      const remaining = this.buffer.slice(idx);

      if (remaining[0] === ']') {
        tokens.push({ type: TokenType.CONTAINER_END, raw: ']', parts: [] }); idx++; continue;
      }
      const structural = STRUCTURAL_PREFIXES.find((prefix) => remaining.startsWith(prefix));
      if (structural) {
        const role = structural === 'primary-[' ? 'primary' : structural === 'supporting-[' ? 'supporting' : structural === 'secondary-[' ? 'secondary' : undefined;
        const type = role ? TokenType.SECTION_START : structural === 'card-[' ? TokenType.CARD_START : structural === 'row-[' ? TokenType.ROW_START : TokenType.COL_START;
        tokens.push({ type, raw: structural, parts: role ? [role] : [] }); idx += structural.length; continue;
      }
      if (remaining.startsWith('divider')) {
        const next = remaining[7];
        if (next === undefined && !isFinal) break;
        if (next === undefined || /\s|\]/.test(next)) {
          tokens.push({ type: TokenType.DIVIDER, raw: 'divider', parts: [] }); idx += 7; continue;
        }
      }

      const matched = PARAM_COMPONENTS.find((spec) => remaining.startsWith(spec.prefix));
      if (!matched) {
        if (!isFinal && PARTIAL_PREFIXES.some((prefix) => prefix.startsWith(remaining))) break;
        tokens.push({ type: TokenType.ERROR, raw: this.buffer[idx], parts: [`Unexpected character '${this.buffer[idx]}'`] });
        idx++;
        continue;
      }

      const parsed = this.parseArguments(idx + matched.prefix.length, matched.argCount, isFinal);
      if (!parsed) {
        if (!isFinal) break;
        const raw = this.buffer.slice(idx).split(/\s/, 1)[0] || matched.prefix;
        tokens.push({ type: TokenType.ERROR, raw, parts: [`Incomplete ${matched.prefix.slice(0, -1)} component`] });
        idx += raw.length;
        continue;
      }
      tokens.push({ type: matched.type, raw: this.buffer.slice(idx, parsed.nextIdx), parts: parsed.parts });
      idx = parsed.nextIdx;
    }
    this.buffer = this.buffer.slice(idx);
    return tokens;
  }

  private parseArguments(startIdx: number, maxParts: number, isFinal: boolean): { parts: string[]; nextIdx: number } | null {
    const parts: string[] = [];
    let cursor = startIdx;
    const len = this.buffer.length;
    for (let p = 0; p < maxParts; p++) {
      if (p > 0) {
        if (cursor >= len) return isFinal ? { parts, nextIdx: cursor } : null;
        if (this.buffer[cursor] !== ';') return { parts, nextIdx: cursor };
        cursor++;
      }
      if (cursor >= len) return isFinal ? { parts, nextIdx: cursor } : null;
      const quote = this.buffer[cursor] === "'" || this.buffer[cursor] === '"' ? this.buffer[cursor] : '';
      if (quote) {
        cursor++;
        let value = '';
        let closed = false;
        while (cursor < len) {
          const char = this.buffer[cursor];
          if (char === '\\') {
            if (cursor + 1 >= len) return isFinal ? null : null;
            value += this.buffer[cursor + 1]; cursor += 2;
          } else if (char === quote) { closed = true; cursor++; break; }
          else { value += char; cursor++; }
        }
        if (!closed) return null;
        parts.push(value);
      } else {
        const start = cursor;
        while (cursor < len && this.buffer[cursor] !== ';' && this.buffer[cursor] !== ']' && !/\s/.test(this.buffer[cursor])) cursor++;
        if (cursor === len && !isFinal) return null;
        if (start === cursor) return null;
        parts.push(this.buffer.slice(start, cursor));
      }
    }
    return { parts, nextIdx: cursor };
  }
}
