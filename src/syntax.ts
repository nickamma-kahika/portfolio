// Reads shell text into a tree. Words stay as typed; expand.ts gives them meaning
// when the command runs.
export class Fail extends Error {}
/** The text stops too soon. `hint` is what zsh shows while it waits for more: for> */
export class Incomplete extends Fail {
  constructor(readonly hint: string, message = 'parse error: unexpected end') {
    super(message);
  }
}

export type Redirect = { fd: number; op: string; word: string; literal?: boolean };
type With = { redirects?: Redirect[] };
export type Node = With & (
  | { k: 'command'; assigns: string[]; words: string[] }
  | { k: 'pipe'; stages: Node[]; not: boolean }
  | { k: 'list'; items: { node: Node; op: ';' | '&&' | '||' }[] }
  | { k: 'if'; arms: { test: Node; body: Node }[]; other?: Node }
  | { k: 'while'; until: boolean; test: Node; body: Node }
  | { k: 'for'; name: string; words: string[] | null; body: Node }
  | { k: 'count'; parts: string[]; body: Node }
  | { k: 'case'; word: string; arms: { patterns: string[]; body: Node }[] }
  | { k: 'group' | 'subshell'; body: Node }
  | { k: 'function'; name: string; body: Node }
  | { k: 'math'; text: string }
  | { k: 'test'; items: { raw: string; op: boolean }[] }
);

/** The index just after the quote, $(...), ${...} or other construct starting at i. */
export function skip(src: string, i: number): number {
  const c = src[i];
  if (c === '\\') {
    if (i + 1 >= src.length) throw new Incomplete('');
    return i + 2;
  }
  if (c === "'") {
    const j = src.indexOf("'", i + 1);
    if (j < 0) throw new Incomplete('quote', "unmatched '");
    return j + 1;
  }
  if (c === '"' || c === '`') {
    for (let j = i + 1; j < src.length; ) {
      if (src[j] === c) return j + 1;
      if (src[j] === '\\') j += 2;
      else if (c === '"' && (src[j] === '`' || (src[j] === '$' && src[j + 1] !== "'"))) j = skip(src, j);
      else j++;
    }
    throw new Incomplete(c === '"' ? 'dquote' : 'bquote', `unmatched ${c}`);
  }
  if (c === '$') {
    if (src[i + 1] === "'") {
      for (let j = i + 2; j < src.length; j += src[j] === '\\' ? 2 : 1) if (src[j] === "'") return j + 1;
      throw new Incomplete('quote', "unmatched '");
    }
    if (src[i + 1] === '(') return close(src, i + 1, '(', ')', 'cmdsubst');
    if (src[i + 1] === '{') return close(src, i + 1, '{', '}', 'braceparam');
  }
  return i + 1;
}
function close(src: string, i: number, open: string, shut: string, hint: string): number {
  for (let depth = 0; i < src.length; ) {
    if (src[i] === open) depth++, i++;
    else if (src[i] === shut) {
      i++;
      if (!--depth) return i;
    } else i = skip(src, i);
  }
  throw new Incomplete(hint);
}

type Token = { t: 'word' | 'op' | 'redirect' | 'end'; v: string; fd: number; at: number };
export const ASSIGN = /^([A-Za-z_]\w*)(\+?)=/;
const CLOSERS = ['then', 'elif', 'else', 'fi', 'do', 'done', 'esac', '}'];

export function parse(src: string): Node {
  let pos = 0;
  let held: Token | null = null;
  let braces = 0;
  const heredocs: { into: Redirect; end: string; tabs: boolean }[] = [];

  function scan(): Token {
    for (;;) {
      if (src[pos] === ' ' || src[pos] === '\t' || src[pos] === '\r') pos++;
      else if (src[pos] === '\\' && src[pos + 1] === '\n') pos += 2;
      else if (src[pos] === '#') while (pos < src.length && src[pos] !== '\n') pos++;
      else break;
    }
    const at = pos;
    const token = (t: Token['t'], v: string, fd = -1): Token => ({ t, v, fd, at });
    if (pos >= src.length) {
      if (heredocs.length) throw new Incomplete('heredoc');
      return token('end', '');
    }
    if (src[pos] === '\n') {
      pos++;
      for (const h of heredocs.splice(0)) {
        for (;;) {
          if (pos >= src.length) throw new Incomplete('heredoc');
          const stop = src.indexOf('\n', pos);
          let line = src.slice(pos, stop < 0 ? undefined : stop);
          pos = stop < 0 ? src.length : stop + 1;
          if (h.tabs) line = line.replace(/^\t+/, '');
          if (line === h.end) break;
          h.into.word += `${line}\n`;
        }
      }
      return token('op', '\n');
    }
    const rest = src.slice(pos, pos + 5);
    const r = /^(?:(\d?)(<<<|<<-|<<|<&|<|>>|>&|>\||>)|(&>>|&>))/.exec(rest);
    if (r) {
      pos += r[0].length;
      return token('redirect', r[3] ?? r[2], r[1] ? Number(r[1]) : r[2]?.startsWith('<') ? 0 : 1);
    }
    const o = /^(&&|\|\||;;|\|&|[;|&()])/.exec(rest);
    if (o) {
      pos += o[0].length;
      return token('op', o[0]);
    }
    while (pos < src.length && !/[\s;|&()<>]/.test(src[pos])) pos = skip(src, pos);
    return token('word', src.slice(at, pos));
  }
  const peek = () => (held ??= scan());
  const take = () => {
    const t = peek();
    held = null;
    return t;
  };
  const is = (t: Token['t'], ...v: string[]) => peek().t === t && v.includes(peek().v);
  const near = (t: Token): never => {
    throw new Fail(`parse error near \`${t.v === '\n' ? '\\n' : t.v || 'end of line'}'`);
  };
  const newlines = () => {
    while (is('op', '\n')) take();
  };
  const breaks = () => {
    while (is('op', '\n', ';')) take();
  };
  const expect = (word: string, hint: string) => {
    if (peek().t === 'end') throw new Incomplete(hint);
    if (!is(word === ')' ? 'op' : 'word', word)) near(peek());
    take();
  };

  /** Commands up to one of `stops`, or to the end of the text. */
  function list(hint: string, ...stops: string[]): Node {
    const items: { node: Node; op: ';' | '&&' | '||' }[] = [];
    for (;;) {
      newlines();
      const t = peek();
      if (t.t === 'end') {
        if (stops.length) throw new Incomplete(hint);
        break;
      }
      if ((t.t === 'word' || t.t === 'op') && stops.includes(t.v)) {
        if (!items.length && t.v !== ';;' && t.v !== 'esac') near(t);
        break;
      }
      const node = pipeline();
      const after = peek();
      if (after.t === 'end' || (after.t === 'op' && stops.includes(after.v)) || (after.t === 'word' && stops.includes(after.v))) items.push({ node, op: ';' });
      else if (is('op', '&')) throw new Fail('background jobs (&) do not work here');
      else if (is('op', ';', '\n')) take(), items.push({ node, op: ';' });
      else if (is('op', '&&', '||')) {
        const op = take().v as '&&' | '||';
        items.push({ node, op });
        newlines();
        if (peek().t === 'end') throw new Incomplete(op === '&&' ? 'cmdand' : 'cmdor');
      } else near(after);
    }
    return { k: 'list', items };
  }

  function pipeline(): Node {
    let not = false;
    while (is('word', '!')) take(), (not = !not);
    const stages = [command()];
    while (is('op', '|', '|&')) {
      if (take().v === '|&') (stages.at(-1)!.redirects ??= []).push({ fd: 2, op: '>&', word: '1' });
      newlines();
      if (peek().t === 'end') throw new Incomplete('pipe');
      stages.push(command());
    }
    return stages.length === 1 && !not ? stages[0] : { k: 'pipe', stages, not };
  }

  function redirect(): Redirect {
    const t = take();
    const target = take();
    if (target.t !== 'word') near(target);
    if (t.v === '<<' || t.v === '<<-') {
      const into: Redirect = { fd: 0, op: '<<', word: '', literal: /['"\\]/.test(target.v) };
      heredocs.push({ into, end: target.v.replace(/['"\\]/g, ''), tabs: t.v === '<<-' });
      return into;
    }
    return { fd: t.fd, op: t.v === '>|' ? '>' : t.v, word: target.v };
  }

  /** The text of ((...)), when the token at hand opens one. */
  function doubled(): string | null {
    const t = peek();
    if (!is('op', '(') || src[t.at + 1] !== '(') return null;
    const end = close(src, t.at, '(', ')', 'math');
    if (src.slice(end - 2, end) !== '))') return null;
    pos = end;
    held = null;
    return src.slice(t.at + 2, end - 2);
  }
  function loop(): Node {
    breaks();
    expect('do', 'for');
    const body = list('for', 'done');
    take();
    return body;
  }

  function command(): Node {
    const node = shape();
    if (node.k !== 'command' && node.k !== 'function') while (peek().t === 'redirect') (node.redirects ??= []).push(redirect());
    return node;
  }

  function shape(): Node {
    const t = peek();
    if (t.t === 'op') {
      const text = doubled();
      if (text !== null) return { k: 'math', text };
      if (t.v !== '(') near(t);
      take();
      const body = list('subsh', ')');
      take();
      return { k: 'subshell', body };
    }
    if (t.t === 'end') near(t);
    if (t.t === 'word') {
      if (CLOSERS.includes(t.v)) near(t);
      switch (t.v) {
        case '{': {
          take();
          braces++;
          const body = list('cursh', '}');
          braces--;
          take();
          return { k: 'group', body };
        }
        case 'if': {
          const arms: { test: Node; body: Node }[] = [];
          let other: Node | undefined;
          do {
            take();
            const test = list('if', 'then');
            take();
            arms.push({ test, body: list('then', 'elif', 'else', 'fi') });
          } while (is('word', 'elif'));
          if (take().v === 'else') {
            other = list('else', 'fi');
            take();
          }
          return { k: 'if', arms, other };
        }
        case 'while':
        case 'until': {
          take();
          const test = list(t.v, 'do');
          take();
          const body = list(t.v, 'done');
          take();
          return { k: 'while', until: t.v === 'until', test, body };
        }
        case 'for': {
          take();
          const text = doubled();
          if (text !== null) {
            const parts = text.split(';');
            if (parts.length !== 3) throw new Fail("parse error near `for'");
            return { k: 'count', parts, body: loop() };
          }
          if (peek().t === 'end') throw new Incomplete('for');
          const name = take();
          if (name.t !== 'word' || !/^[A-Za-z_]\w*$/.test(name.v)) near(name);
          newlines();
          let words: string[] | null = null;
          if (is('word', 'in')) {
            take();
            words = [];
            while (peek().t === 'word') words.push(take().v);
            if (peek().t !== 'end' && !is('op', ';', '\n')) near(peek());
          }
          return { k: 'for', name: name.v, words, body: loop() };
        }
        case 'case': {
          take();
          const word = take();
          if (word.t === 'end') throw new Incomplete('case');
          if (word.t !== 'word') near(word);
          newlines();
          expect('in', 'case');
          const arms: { patterns: string[]; body: Node }[] = [];
          for (;;) {
            newlines();
            if (peek().t === 'end') throw new Incomplete('case');
            if (is('word', 'esac')) break;
            if (is('op', '(')) take();
            const patterns: string[] = [];
            do {
              if (patterns.length) take();
              const p = take();
              if (p.t !== 'word') near(p);
              patterns.push(p.v);
            } while (is('op', '|'));
            expect(')', 'case');
            arms.push({ patterns, body: list('case', ';;', 'esac') });
            if (is('op', ';;')) take();
          }
          take();
          return { k: 'case', word: word.v, arms };
        }
        case 'function': {
          take();
          const name = take();
          if (name.t !== 'word') near(name);
          if (is('op', '(')) take(), expect(')', 'function');
          return define(name.v);
        }
        case '[[': {
          take();
          const items: { raw: string; op: boolean }[] = [];
          for (;;) {
            if (items.at(-1)?.raw === '=~') {
              // A pattern may hold | and ( ), so read it whole.
              while (src[pos] === ' ') pos++;
              const from = pos;
              while (pos < src.length && !/\s/.test(src[pos])) pos = skip(src, pos);
              items.push({ raw: src.slice(from, pos), op: false });
              continue;
            }
            const n = take();
            if (n.t === 'end') throw new Incomplete('cond');
            if (n.t === 'word' && n.v === ']]') return { k: 'test', items };
            if (n.v !== '\n') items.push({ raw: n.v, op: n.t !== 'word' });
          }
        }
      }
    }
    return simple();
  }

  function define(name: string): Node {
    newlines();
    if (peek().t === 'end') throw new Incomplete('function');
    return { k: 'function', name, body: command() };
  }

  function simple(): Node {
    const node: Node & { k: 'command' } = { k: 'command', assigns: [], words: [], redirects: [] };
    for (;;) {
      const t = peek();
      if (t.t === 'redirect') node.redirects!.push(redirect());
      else if (t.t === 'word' && !(braces && t.v === '}')) {
        take();
        if (!node.words.length && ASSIGN.test(t.v)) {
          if (src[pos] === '(' && t.v.endsWith('=')) throw new Fail('arrays do not work here');
          node.assigns.push(t.v);
        } else node.words.push(t.v);
        if (node.words.length === 1 && src[pos] === '(' && !node.redirects!.length) {
          take();
          expect(')', 'function');
          return define(t.v);
        }
      } else if (t.v === '(') near(t);
      else return node;
    }
  }

  return list('');
}
