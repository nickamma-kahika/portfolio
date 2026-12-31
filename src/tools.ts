import { escapes, regex, type Field } from './expand';
import { Fail } from './syntax';

// The text tools behind sed, diff, printf, tr, date and test. Nothing here knows
// about files or the page.
export const lines = (t: string) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));
export const unlines = (l: string[]) => (l.length ? `${l.join('\n')}\n` : '');

const CLASSES: Record<string, string> = { alpha: 'A-Za-z', digit: '0-9', alnum: 'A-Za-z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s', blank: ' \\t', punct: '!-\\/:-@\\[-`{-~', xdigit: '0-9A-Fa-f' };
/** A grep or sed pattern as JavaScript's. Basic patterns write \( \) \+ where extended ones write ( ) +. */
export function posix(p: string, extended: boolean, opts = ''): RegExp {
  let out = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '[') {
      const m = /^\[(\^?)(\]?(?:\[:\w+:\]|[^\]])*)\]/.exec(p.slice(i));
      if (!m) throw new Fail('brackets ([ ]) not balanced');
      out += `[${m[1]}${m[2].split(/(\[:\w+:\])/).map((s) => (/^\[:/.test(s) ? (CLASSES[s.slice(2, -2)] ?? '') : s.replace(/[\\[\]]/g, '\\$&'))).join('')}]`;
      i += m[0].length - 1;
    } else if (c === '\\') {
      const n = p[++i];
      if (n === undefined) throw new Fail('trailing backslash (\\)');
      if (n === '<' || n === '>') out += '\\b';
      else if (!extended && '(){}+?|'.includes(n)) out += n;
      else out += `\\${n}`;
    } else if (!extended && '(){}+?|'.includes(c)) out += `\\${c}`;
    else if (c === '*' && (out === '' || out === '^')) out += '\\*';
    else out += c;
  }
  try {
    return new RegExp(out, opts);
  } catch {
    throw new Fail('that pattern is not valid');
  }
}

type Spot = number | '$' | RegExp;
type Edit = { from?: Spot; to?: Spot; not: boolean; does: string; re?: RegExp; by?: string; print?: boolean; nth?: number; on: boolean };
/** sed: s, d, p and q, with addresses. */
export function sed(script: string, extended: boolean, quiet: boolean): (text: string) => string {
  let i = 0;
  const until = (stop: string) => {
    let t = '';
    for (; script[i] !== stop; i++) {
      if (i >= script.length) throw new Fail(`unfinished command: ${script}`);
      if (script[i] === '\\' && script[i + 1] === stop) t += script[++i];
      else if (script[i] === '\\') t += script[i] + (script[++i] ?? '');
      else t += script[i];
    }
    i++;
    return t;
  };
  const spot = (): Spot | undefined => {
    const n = /^\d+/.exec(script.slice(i));
    if (n) return (i += n[0].length), Number(n[0]);
    if (script[i] === '$') return i++, '$';
    if (script[i] === '/') return i++, posix(until('/'), extended);
  };
  const blank = () => {
    while (/[\s;]/.test(script[i] ?? '')) i++;
  };
  const edits: Edit[] = [];
  for (blank(); i < script.length; blank()) {
    const e: Edit = { not: false, does: '', on: false, from: spot() };
    if (e.from !== undefined && script[i] === ',') {
      i++;
      e.to = spot();
      if (e.to === undefined) throw new Fail('expected a line after the comma');
    }
    while (script[i] === ' ') i++;
    if (script[i] === '!') e.not = !!++i;
    e.does = script[i++] ?? '';
    if (e.does === 's') {
      const mark = script[i++];
      if (!mark) throw new Fail(`unfinished command: ${script}`);
      const from = until(mark);
      e.by = until(mark);
      const f = /^[gpiI\d]*/.exec(script.slice(i))![0];
      i += f.length;
      e.print = f.includes('p');
      e.nth = Number(/\d+/.exec(f)?.[0] ?? 1);
      e.re = posix(from, extended, `g${/i/i.test(f) ? 'i' : ''}`);
      if (f.includes('g')) e.nth = 0;
    } else if (!'dpq'.includes(e.does) || !e.does) throw new Fail(`only s, d, p and q work here, not "${e.does}"`);
    if (script[i] && !/[\s;]/.test(script[i])) throw new Fail(`extra text after the command: ${script.slice(i)}`);
    edits.push(e);
  }
  return (text) => {
    for (const e of edits) e.on = false;
    const all = lines(text);
    const out: string[] = [];
    for (let n = 1; n <= all.length; n++) {
      let l = all[n - 1];
      const hit = (s: Spot) => (s === '$' ? n === all.length : typeof s === 'number' ? s === n : s.test(l));
      let gone = false;
      let last = false;
      for (const e of edits) {
        let use = e.from === undefined || hit(e.from);
        if (e.to !== undefined) {
          if (e.on) {
            use = true;
            if (hit(e.to)) e.on = false;
          } else if (use) e.on = !(typeof e.to === 'number' && e.to <= n);
        }
        if (use === e.not) continue;
        if (e.does === 'd') {
          gone = true;
          break;
        }
        if (e.does === 'p') out.push(l);
        else if (e.does === 'q') {
          last = true;
          break;
        } else {
          let seen = 0;
          let done = false;
          l = l.replace(e.re!, (...m: unknown[]) => {
            if (e.nth && ++seen !== e.nth) return m[0] as string;
            done = true;
            return e.by!.replace(/\\([\s\S])|&/g, (t, c) => (t === '&' ? (m[0] as string) : /\d/.test(c) ? String((c === '0' ? m[0] : typeof m[c] === 'string' && Number(c) < m.length - 2 ? m[c] : '') ?? '') : c === 'n' ? '\n' : c === 't' ? '\t' : c));
          });
          if (done && e.print) out.push(l);
        }
      }
      if (!gone && !quiet) out.push(l);
      if (last) break;
    }
    return unlines(out);
  };
}

/** The differences between two texts, plain or with -u. Empty when they match. */
export function diff(a: string[], b: string[], names: [string, string], unified: boolean): string {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  const [n, m] = [a.length - head - tail, b.length - head - tail];
  if (n * m > 9_000_000) throw new Fail('these files are too different to compare here');
  // Longest common run of lines, from the end backwards.
  const w = m + 1;
  const best = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) best[i * w + j] = a[head + i] === b[head + j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
  const changes: { a: number; b: number; an: number; bn: number }[] = [];
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[head + i] === b[head + j]) i++, j++;
    else {
      const from = { a: i, b: j };
      while ((i < n || j < m) && !(i < n && j < m && a[head + i] === b[head + j])) {
        if (j >= m || (i < n && best[(i + 1) * w + j] >= best[i * w + j + 1])) i++;
        else j++;
      }
      changes.push({ a: head + from.a, b: head + from.b, an: i - from.a, bn: j - from.b });
    }
  }
  if (!changes.length) return '';
  const span = (at: number, count: number) => (count > 1 ? `${at + 1},${at + count}` : String(count ? at + 1 : at));
  if (!unified)
    return unlines(changes.flatMap((c) => [
      `${span(c.a, c.an)}${!c.an ? 'a' : !c.bn ? 'd' : 'c'}${span(c.b, c.bn)}`,
      ...a.slice(c.a, c.a + c.an).map((l) => `< ${l}`),
      ...(c.an && c.bn ? ['---'] : []),
      ...b.slice(c.b, c.b + c.bn).map((l) => `> ${l}`),
    ]));
  const out = [`--- ${names[0]}`, `+++ ${names[1]}`];
  for (let i = 0; i < changes.length; ) {
    let j = i;
    while (j + 1 < changes.length && changes[j + 1].a - (changes[j].a + changes[j].an) <= 6) j++;
    const [first, last] = [changes[i], changes[j]];
    const lead = Math.min(3, first.a);
    const end = Math.min(a.length, last.a + last.an + 3);
    const [an, bn] = [end - first.a + lead, end - (last.a + last.an) + last.b + last.bn - first.b + lead];
    const range = (at: number, count: number) => `${count ? at + 1 : at}${count === 1 ? '' : `,${count}`}`;
    out.push(`@@ -${range(first.a - lead, an)} +${range(first.b - lead, bn)} @@`);
    let at = first.a - lead;
    for (const c of changes.slice(i, j + 1)) {
      out.push(...a.slice(at, c.a).map((l) => ` ${l}`), ...a.slice(c.a, c.a + c.an).map((l) => `-${l}`), ...b.slice(c.b, c.b + c.bn).map((l) => `+${l}`));
      at = c.a + c.an;
    }
    out.push(...a.slice(at, end).map((l) => ` ${l}`));
    i = j + 1;
  }
  return unlines(out);
}

export function printf(format: string, args: string[]): string {
  const rest = [...args];
  let out = '';
  do {
    const before = rest.length;
    // Split first, so a % that comes from \x25 is never read as a format.
    out += format.split(/(%[-+ 0#]*(?:\*|\d+)?(?:\.\d+)?[A-Za-z%])/).map((part, i) => {
      if (i % 2 === 0) return escapes(part);
      const [, flags, width, places, kind] = /^%([-+ 0#]*)(\*|\d+)?(?:\.(\d+))?([A-Za-z%])$/.exec(part)!;
      if (kind === '%') return '%';
      const w = Number(width === '*' ? rest.shift() : width) || 0;
      if (w > 10_000) throw new Fail('that width is too large');
      const arg = rest.shift();
      const p = places === undefined ? undefined : Math.min(100, Number(places));
      let t: string;
      if (kind === 's' || kind === 'b') t = (kind === 'b' ? escapes(arg ?? '') : (arg ?? '')).slice(0, places === undefined ? undefined : Number(places));
      else if (kind === 'c') t = (arg ?? '').slice(0, 1);
      else {
        const x = arg === undefined || arg === '' ? 0 : /^['"]/.test(arg) ? arg.charCodeAt(1) : Number(arg);
        if (Number.isNaN(x)) throw new Fail(`${arg}: expected a number`);
        if ('diu'.includes(kind)) t = String(Math.trunc(x));
        else if (kind === 'x' || kind === 'X') t = Math.trunc(x).toString(16);
        else if (kind === 'o') t = Math.trunc(x).toString(8);
        else if (kind === 'f' || kind === 'F') t = x.toFixed(p ?? 6);
        else if (kind === 'e' || kind === 'E') t = x.toExponential(p ?? 6).replace(/e([+-])(\d)$/, 'e$10$2');
        else if (kind === 'g' || kind === 'G') t = String(Number(x.toPrecision(p || 6)));
        else throw new Fail(`%${kind}: not a format`);
        if (kind === kind.toUpperCase()) t = t.toUpperCase();
        if (x >= 0 && flags.includes('+')) t = `+${t}`;
        else if (x >= 0 && flags.includes(' ')) t = ` ${t}`;
        if (flags.includes('0') && !flags.includes('-')) {
          const sign = /^[-+ ]/.test(t) ? t[0] : '';
          return sign + t.slice(sign.length).padStart(w - sign.length, '0');
        }
      }
      return flags.includes('-') ? t.padEnd(w) : t.padStart(w);
    }).join('');
    if (rest.length === before) break;
  } while (rest.length);
  return out;
}

const SETS: Record<string, string> = { lower: 'a-z', upper: 'A-Z', digit: '0-9', alpha: 'A-Za-z', alnum: 'A-Za-z0-9', space: ' \t\n\v\f\r', blank: ' \t', punct: '!-/:-@[-`{-~' };
function letters(set: string): string[] {
  const t = escapes(set.replace(/\[:(\w+):\]/g, (_, n) => SETS[n] ?? ''));
  const out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i + 1] === '-' && i + 2 < t.length) {
      for (let c = t.charCodeAt(i); c <= t.charCodeAt(i + 2); c++) out.push(String.fromCharCode(c));
      i += 2;
    } else out.push(t[i]);
  }
  return out;
}
export function tr(text: string, from: string, to: string | undefined, on: Set<string>): string {
  const a = letters(from);
  const set = new Set(a);
  const inFrom = (c: string) => set.has(c) !== on.has('c');
  let chars = [...text];
  if (on.has('d')) chars = chars.filter((c) => !inFrom(c));
  let squeeze = inFrom;
  if (to !== undefined && !on.has('d')) {
    const b = letters(to);
    if (!b.length) throw new Fail('the second set is empty');
    const map = new Map(a.map((c, i) => [c, b[Math.min(i, b.length - 1)]]));
    chars = chars.map((c) => (on.has('c') ? (inFrom(c) ? b.at(-1)! : c) : (map.get(c) ?? c)));
    squeeze = (c) => b.includes(c);
  } else if (to !== undefined) squeeze = (c) => letters(to).includes(c);
  if (on.has('s')) chars = chars.filter((c, i) => c !== chars[i - 1] || !squeeze(c));
  return chars.join('');
}

export function date(format: string, d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const name = (o: Intl.DateTimeFormatOptions) => d.toLocaleString('en-GB', o);
  const ymd = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const time = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  const parts: Record<string, () => string> = {
    Y: () => String(d.getFullYear()), y: () => two(d.getFullYear() % 100), m: () => two(d.getMonth() + 1), d: () => two(d.getDate()), e: () => String(d.getDate()).padStart(2),
    H: () => two(d.getHours()), I: () => two(d.getHours() % 12 || 12), M: () => two(d.getMinutes()), S: () => two(d.getSeconds()), p: () => (d.getHours() < 12 ? 'AM' : 'PM'),
    a: () => name({ weekday: 'short' }), A: () => name({ weekday: 'long' }), b: () => name({ month: 'short' }).slice(0, 3), B: () => name({ month: 'long' }),
    s: () => String(Math.floor(d.getTime() / 1000)), u: () => String(d.getDay() || 7), F: () => ymd, T: () => time, R: () => time.slice(0, 5), n: () => '\n', t: () => '\t', '%': () => '%',
  };
  return format.replace(/%([\s\S])/g, (all, c) => (Object.hasOwn(parts, c) ? parts[c]() : all));
}

export type Item = Pick<Field, 'text' | 'pattern'> & { op?: boolean };
export type Look = { file: (p: string) => string | undefined; dir: (p: string) => boolean };
const UNARY = /^-[aefdsrwxznhL]$/;
const BINARY = /^(=|==|!=|=~|<|>|-(eq|ne|lt|le|gt|ge))$/;
/** test, [ ] and [[ ]]. In [[ ]] the right side of == is a pattern. */
export function check(items: Item[], look: Look, double: boolean): boolean {
  let at = 0;
  const is = (...t: string[]) => at < items.length && t.includes(items[at].text) && (!double || items[at].op || !/[&|()]/.test(items[at].text));
  const whole = (i: Item) => {
    const n = Number(i.text.trim() || NaN);
    if (!Number.isInteger(n)) throw new Fail(`integer expression expected: ${i.text}`);
    return n;
  };
  const either = (): boolean => {
    let x = both();
    while (is(double ? '||' : '-o')) at++, (x = both() || x);
    return x;
  };
  const both = (): boolean => {
    let x = one();
    while (is(double ? '&&' : '-a')) at++, (x = one() && x);
    return x;
  };
  const one = (): boolean => {
    const left = items.length - at;
    if (left <= 0) throw new Fail(double ? 'condition expected' : 'argument expected');
    if (left >= 3 && BINARY.test(items[at + 1].text)) {
      const [a, { text: op }, b] = items.slice(at, at + 3);
      at += 3;
      switch (op) {
        case '=':
        case '==': return double ? regex(b.pattern, false).test(a.text) : a.text === b.text;
        case '!=': return double ? !regex(b.pattern, false).test(a.text) : a.text !== b.text;
        case '=~': return posix(b.text, true).test(a.text);
        case '<': return a.text < b.text;
        case '>': return a.text > b.text;
        case '-eq': return whole(a) === whole(b);
        case '-ne': return whole(a) !== whole(b);
        case '-lt': return whole(a) < whole(b);
        case '-le': return whole(a) <= whole(b);
        case '-gt': return whole(a) > whole(b);
        default: return whole(a) >= whole(b);
      }
    }
    if (is('!') && left > 1) return at++, !one();
    if (is('(') && left > 1) {
      at++;
      const x = either();
      if (!is(')')) throw new Fail("')' expected");
      at++;
      return x;
    }
    const { text } = items[at++];
    if (left > 1 && UNARY.test(text)) {
      const v = items[at++].text;
      if (text === '-z') return v === '';
      if (text === '-n') return v !== '';
      if (text === '-d') return look.dir(v);
      if (text === '-f') return look.file(v) !== undefined;
      if (text === '-s') return Boolean(look.file(v));
      if (text === '-h' || text === '-L') return false;
      return look.file(v) !== undefined || look.dir(v);
    }
    return text !== '';
  };
  if (!items.length) return false;
  const x = either();
  if (at < items.length) throw new Fail(`unexpected: ${items[at].text}`);
  return x;
}
