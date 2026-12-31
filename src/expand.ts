import { ASSIGN, Fail, skip } from './syntax';

// What words mean: quotes, variables, $(commands), $((sums)), {a,b} and patterns.
export type Vars = {
  get: (name: string) => string | undefined;
  set: (name: string, value: string) => void;
  args: string[];
  /** sh and bash split unquoted $variables into words. zsh does not. */
  posix: boolean;
  capture: (src: string) => Promise<string>;
};
/** A word after expansion. `pattern` is it as a pattern, when it has * ? or [ ]. */
export type Field = { text: string; pattern: string; wild: boolean };

const STAR = '\uE000';
const ONE = '\uE001';
const LIMIT = 1_000_000;
const literal = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A pattern as a regular expression. In file names, * stops at a slash. */
export function regex(pattern: string, path: boolean): RegExp {
  const body = pattern
    .replaceAll(`${STAR}${STAR}/`, path ? '(?:[^/]+/)*' : '[\\s\\S]*/')
    .replace(new RegExp(`${STAR}+`, 'g'), path ? '[^/]*' : '[\\s\\S]*')
    .replaceAll(ONE, path ? '[^/]' : '[\\s\\S]');
  try {
    return new RegExp(`^(?:${body})$`);
  } catch {
    throw new Fail('bad pattern');
  }
}

/** {a,b} and {1..5}, on a word as typed. */
export function braces(raw: string): string[] {
  for (let i = 0; i < raw.length; ) {
    if (raw[i] !== '{') {
      i = skip(raw, i);
      continue;
    }
    const parts: string[] = [];
    let depth = 1;
    let from = i + 1;
    let j = from;
    while (j < raw.length && depth) {
      if (raw[j] === '{') depth++;
      else if (raw[j] === '}') depth--;
      if (!depth || (raw[j] === ',' && depth === 1)) {
        parts.push(raw.slice(from, j));
        from = j + 1;
      }
      j = '{},'.includes(raw[j]) ? j + 1 : skip(raw, j);
    }
    let options = !depth && parts.length > 1 ? parts.flatMap(braces) : null;
    const m = !depth && parts.length === 1 ? /^(?:(-?\d+)\.\.(-?\d+)|([A-Za-z])\.\.([A-Za-z]))(?:\.\.(-?\d+))?$/.exec(parts[0]) : null;
    if (m) {
      const [a, b] = m[1] === undefined ? [m[3].charCodeAt(0), m[4].charCodeAt(0)] : [Number(m[1]), Number(m[2])];
      const step = Math.abs(Number(m[5])) || 1;
      if (Math.abs(b - a) / step > 100_000) throw new Fail('that range is too long');
      options = [];
      for (let n = a; a <= b ? n <= b : n >= b; n += a <= b ? step : -step) options.push(m[1] === undefined ? String.fromCharCode(n) : (n < 0 ? '-' : '') + String(Math.abs(n)).padStart(/^-?0\d/.test(m[1]) || /^-?0\d/.test(m[2]) ? Math.max(m[1].length, m[2].length) : 0, '0'));
    }
    if (options) {
      const rest = braces(raw.slice(j));
      return options.flatMap((o) => rest.map((r) => raw.slice(0, i) + o + r));
    }
    i++;
  }
  return [raw];
}

export const escapes = (t: string) =>
  t.replace(/\\(?:x([\da-fA-F]{1,2})|u([\da-fA-F]{1,4})|0([0-7]{1,3})|([abefnrtv\\'"]))/g, (_, x, u, o, c) =>
    x || u ? String.fromCharCode(parseInt(x ?? u, 16)) : o ? String.fromCharCode(parseInt(o, 8)) : ({ a: '\x07', b: '\b', e: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' } as Record<string, string>)[c] ?? c);

class Builder {
  fields: Field[] = [];
  text = '';
  pattern = '';
  started = false;
  wild = false;
  add(t: string) {
    this.text += t;
    this.pattern += literal(t);
    this.started = true;
    if (this.text.length > LIMIT) throw new Fail('that is too much text');
  }
  glob(typed: string, pattern: string) {
    this.text += typed;
    this.pattern += pattern;
    this.started = this.wild = true;
  }
  end() {
    if (this.started) this.fields.push({ text: this.text, pattern: this.pattern, wild: this.wild });
    [this.text, this.pattern, this.started, this.wild] = ['', '', false, false];
  }
}

/** Expands one word into any number of fields. Without `split` it stays one. */
export async function expand(raw: string, v: Vars, split: boolean): Promise<Field[]> {
  const b = new Builder();
  for (let i = 0; i < raw.length; ) {
    const c = raw[i];
    const j = skip(raw, i);
    if (c === '\\') {
      if (raw[i + 1] !== '\n') b.add(raw[i + 1]);
    } else if (c === "'") b.add(raw.slice(i + 1, j - 1));
    else if (c === '"') {
      const inside = raw.slice(i + 1, j - 1);
      if (!(inside === '$@' && !v.args.length)) b.add('');
      await quoted(inside, v, b, split, '"');
    } else if (c === '`') pour(await v.capture(raw.slice(i + 1, j - 1).replace(/\\([`\\$])/g, '$1')), b, split);
    else if (c === '$') {
      i = await dollar(raw, i, v, b, split, false);
      continue;
    } else if (c === '*') b.glob(c, STAR);
    else if (c === '?') b.glob(c, ONE);
    else if (c === '[') {
      const m = /^\[([!^]?)(\]?[^\]]+)\]/.exec(raw.slice(i));
      if (m) {
        b.glob(m[0], `[${m[1] && '^'}${m[2].replace(/[\\[\]]/g, '\\$&')}]`);
        i += m[0].length;
        continue;
      }
      b.add(c);
    } else if (c === '~' && i === 0 && /^~(\/|$)/.test(raw)) b.add(v.get('HOME')!);
    else b.add(c);
    i = j;
  }
  if (!split && !b.started) b.add('');
  b.end();
  return b.fields;
}
/** A word as plain text: no splitting, no file names. */
export const plain = async (raw: string, v: Vars) => (await expand(raw, v, false)).map((f) => f.text).join(' ');
/** Text where only $ and ` are special, such as a heredoc or a sum. */
export async function inside(src: string, v: Vars): Promise<string> {
  const b = new Builder();
  b.add('');
  await quoted(src, v, b, false, '');
  b.end();
  return b.fields.map((f) => f.text).join(' ');
}

/** Unquoted output: spaces and new lines in it separate words. */
function pour(t: string, b: Builder, split: boolean) {
  if (!split) return t && b.add(t);
  t.split(/([ \t\n]+)/).forEach((part, i) => (i % 2 ? b.end() : part && b.add(part)));
}

async function quoted(src: string, v: Vars, b: Builder, split: boolean, quote: string) {
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (c === '\\' && i + 1 < src.length && `$\`\\\n${quote}`.includes(src[i + 1])) {
      if (src[i + 1] !== '\n') b.add(src[i + 1]);
      i += 2;
    } else if (c === '`') {
      const j = skip(src, i);
      b.add(await v.capture(src.slice(i + 1, j - 1).replace(/\\([`\\$"])/g, '$1')));
      i = j;
    } else if (c === '$') i = await dollar(src, i, v, b, split, true);
    else {
      b.add(c);
      i++;
    }
  }
}

/** Expands the $ at i and returns where to go on. */
async function dollar(raw: string, i: number, v: Vars, b: Builder, split: boolean, inQuotes: boolean): Promise<number> {
  const put = (t: string, always = false) => (inQuotes ? b.add(t) : pour(t, b, split && (always || v.posix)));
  const next = raw[i + 1];
  if (next === '(') {
    const j = skip(raw, i);
    if (raw.startsWith('$((', i) && raw.slice(j - 2, j) === '))') put(String(math(await inside(raw.slice(i + 3, j - 2), v), v)));
    else put(await v.capture(raw.slice(i + 2, j - 1)), true);
    return j;
  }
  if (next === "'" && !inQuotes) {
    const j = skip(raw, i);
    b.add(escapes(raw.slice(i + 2, j - 1)));
    return j;
  }
  const all = /^\$(?:([@*])|\{([@*])\})/.exec(raw.slice(i));
  if (all) {
    if (inQuotes && (all[1] ?? all[2]) === '*') b.add(v.args.join(' '));
    else v.args.forEach((a, n) => {
      if (n) split ? b.end() : b.add(' ');
      if (a || inQuotes) b.add(a);
    });
    return i + all[0].length;
  }
  if (next === '{') {
    const j = skip(raw, i);
    put(await parameter(raw.slice(i + 2, j - 1), v));
    return j;
  }
  const m = /^\$([A-Za-z_]\w*|[\d#?$!])/.exec(raw.slice(i));
  if (!m) return b.add('$'), i + 1;
  put(v.get(m[1]) ?? '');
  return i + m[0].length;
}

/** What is inside ${...}. */
async function parameter(body: string, v: Vars): Promise<string> {
  const size = /^#(\w+|[@*])$/.exec(body);
  if (size) return String(/[@*]/.test(size[1]) ? v.args.length : (v.get(size[1]) ?? '').length);
  const m = /^(\w+|[#?$!])([\s\S]*)$/.exec(body);
  if (!m) throw new Fail('bad substitution');
  const [, name, rest] = m;
  const value = v.get(name);
  if (!rest) return value ?? '';
  const fallback = /^(:?)([-=+?])([\s\S]*)$/.exec(rest);
  if (fallback) {
    const [, colon, op, word] = fallback;
    const missing = value === undefined || (colon && value === '');
    if (op === '+') return missing ? '' : plain(word, v);
    if (!missing) return value!;
    const other = await plain(word, v);
    if (op === '?') throw new Fail(`${name}: ${other || 'parameter not set'}`);
    if (op === '=') v.set(name, other);
    return other;
  }
  const text = value ?? '';
  const cut = /^:([^:]+)(?::([\s\S]+))?$/.exec(rest);
  if (cut) {
    const sum = async (t: string) => math(await inside(t, v), v);
    const from = await sum(cut[1]);
    const start = from < 0 ? Math.max(0, text.length + from) : from;
    const length = cut[2] === undefined ? Infinity : await sum(cut[2]);
    return length < 0 ? text.slice(start, length) : text.slice(start, start + length);
  }
  const trim = /^(##?|%%?)([\s\S]*)$/.exec(rest);
  if (trim) {
    const re = regex((await expand(trim[2], v, false))[0].pattern, false);
    const front = trim[1][0] === '#';
    const cuts = Array.from({ length: text.length + 1 }, (_, n) => n);
    // The shortest match first, or the longest for ## and %%.
    if (front === (trim[1].length === 2)) cuts.reverse();
    const at = cuts.find((n) => re.test(front ? text.slice(0, n) : text.slice(n)));
    return at === undefined ? text : front ? text.slice(at) : text.slice(0, at);
  }
  if (rest[0] === '/') {
    const every = rest[1] === '/';
    const edge = every ? '' : /^\/([#%])/.exec(rest)?.[1] ?? ''; // ${a/#b/c} only at the start
    const from = every || edge ? 2 : 1;
    let j = from;
    while (j < rest.length && rest[j] !== '/') j = skip(rest, j);
    const { pattern } = (await expand(rest.slice(from, j), v, false))[0];
    if (!pattern) return text;
    const re = regex(pattern, false).source.slice(1, -1);
    const to = await plain(rest.slice(j + 1), v);
    return text.replace(new RegExp(edge === '#' ? `^${re}` : edge ? `${re}$` : re, every ? 'g' : ''), () => to);
  }
  throw new Fail('bad substitution');
}

/** Name and value of an assignment word such as A="b c" or A+=d. */
export async function assignment(raw: string, v: Vars): Promise<[string, string]> {
  const m = ASSIGN.exec(raw)!;
  const value = await plain(raw.slice(m[0].length), v);
  return [m[1], m[2] ? (v.get(m[1]) ?? '') + value : value];
}

const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
/** Works out a sum such as i * 2 + 1. */
export function math(src: string, v: Pick<Vars, 'get' | 'set'>): number {
  const tokens: string[] = [];
  const re = /\s*(0[xX][\da-fA-F]+|\d+(?:\.\d+)?|[A-Za-z_]\w*|\*\*|<<|>>|<=|>=|==|!=|&&|\|\||\+\+|--|[-+*/%]=|[-+*/%<>=!~&|^?:(),])/y;
  const bad = (): never => {
    throw new Fail(`bad math expression: ${src.trim()}`);
  };
  while (re.lastIndex < src.trimEnd().length) tokens.push((re.exec(src) ?? bad())[1]);
  let at = 0;
  let live = true; // off in the branch that && || or ?: rules out
  const eat = (t: string) => tokens[at] === t && !!++at;
  const read = (n: string) => Number(v.get(n) || 0) || 0;
  const store = (n: string, x: number) => (live && v.set(n, String(x)), x);
  const apply = (op: string, a: number, b: number): number => {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/':
      case '%':
        if (!b) {
          if (live) throw new Fail('division by zero');
          return 0;
        }
        return op === '%' ? a % b : Number.isInteger(a) && Number.isInteger(b) ? Math.trunc(a / b) : a / b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '&': return a & b;
      case '<<': return a << b;
      case '>>': return a >> b;
      case '==': return +(a === b);
      case '!=': return +(a !== b);
      case '<': return +(a < b);
      case '>': return +(a > b);
      case '<=': return +(a <= b);
      default: return +(a >= b);
    }
  };
  const within = (on: boolean, f: () => number) => {
    const was = live;
    live = was && on;
    const x = f();
    live = was;
    return x;
  };
  const expr = (): number => {
    const name = tokens[at];
    const op = /^[A-Za-z_]/.test(name ?? '') ? tokens[at + 1] : '';
    if (/^[-+*/%]?=$/.test(op ?? '')) {
      at += 2;
      const x = expr();
      return store(name, op === '=' ? x : apply(op[0], read(name), x));
    }
    const test = level(0);
    if (!eat('?')) return test;
    const yes = within(!!test, expr);
    if (!eat(':')) bad();
    const no = within(!test, expr);
    return test ? yes : no;
  };
  const level = (n: number): number => {
    if (n === LEVELS.length) return power();
    let a = level(n + 1);
    while (LEVELS[n].includes(tokens[at])) {
      const op = tokens[at++];
      if (op === '&&' || op === '||') {
        const b = within(op === '&&' ? !!a : !a, () => level(n + 1));
        a = +(op === '&&' ? !!a && !!b : !!a || !!b);
      } else a = apply(op, a, level(n + 1));
    }
    return a;
  };
  const power = (): number => {
    const a = unary();
    return eat('**') ? a ** power() : a;
  };
  const unary = (): number => {
    const t = tokens[at++];
    if (t === undefined) return bad();
    if (t === '-') return -unary();
    if (t === '+') return unary();
    if (t === '!') return +!unary();
    if (t === '~') return ~unary();
    if (t === '++' || t === '--') return store(tokens[at], read(tokens[at++]) + (t === '++' ? 1 : -1));
    if (t === '(') {
      const x = expr();
      return eat(')') ? x : bad();
    }
    if (/^\d/.test(t)) return Number(t);
    if (!/^[A-Za-z_]/.test(t)) return bad();
    const x = read(t);
    if (eat('++')) store(t, x + 1);
    else if (eat('--')) store(t, x - 1);
    return x;
  };
  if (!tokens.length) return 0;
  let x = expr();
  while (eat(',')) x = expr();
  return at < tokens.length ? bad() : x + 0;
}
