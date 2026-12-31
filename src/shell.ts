import { files as pages, person, skills } from './content';
import { base, Disk, join, parent, site } from './disk';
import { assignment, braces, expand, escapes, inside, math, plain, regex, type Field, type Vars } from './expand';
import { newSim, send, stats } from './lib/routing';
import { ASSIGN, Fail, Incomplete, parse, type Node, type Redirect } from './syntax';
import { check, date, diff, lines, posix, printf, sed, tr, unlines } from './tools';

// A small zsh. It knows nothing about the page: everything it needs from outside
// comes in through Host, so it can be tested on its own.
export type Host = {
  current: () => Disk;
  change: (edit: (d: Disk) => void) => void;
  open: (path: string, edit: boolean) => void;
  openUrl: (url: string) => void;
  clear: () => void;
  theme: (t: 'light' | 'dark') => void;
  download: (name: string, text: string) => void;
  /** Asks for a line of input. Null means Ctrl+D or Ctrl+C. */
  read: (prompt: string) => Promise<string | null>;
  /** What `exit` does. */
  exit: () => void;
  /** Runs code; resolves with its exit status. stdin is null when it can ask instead. */
  run: (lang: 'python' | 'node', name: string, code: string, args: string[], cwd: string, stdin: string | null, say: (t: string, error?: boolean) => void) => Promise<number>;
  publish: (paths: string[], remove: boolean, say: (t: string, error?: boolean) => void) => Promise<number>;
  forgetToken: () => boolean;
};
export type Session = {
  cwd: string;
  last: string;
  env: Map<string, string>;
  status: number;
  history: string[];
  trash: { files: [string, string][]; dirs: string[] } | null;
  aliases: Map<string, string>;
  functions: Map<string, Node>;
  /** The script or shell name, $0, and $1 onwards. */
  name: string;
  args: string[];
  /** Behave as sh and bash do, for scripts. */
  posix: boolean;
  /** set -e */
  strict: boolean;
  /** What `local` hid, for each function being run. */
  hidden: Map<string, string | undefined>[];
};
export type Say = (text: string, error?: boolean) => void;

export const HOME = '/Users/lakshay';
export const newSession = (): Session => ({
  cwd: '', last: '', env: new Map([['USER', 'lakshay'], ['SHELL', '/bin/zsh'], ['LANG', 'en_IN.UTF-8']]), status: 0, history: [], trash: null,
  aliases: new Map([['ll', 'ls -l']]), functions: new Map(), name: 'zsh', args: [], posix: false, strict: false, hidden: [],
});
const where = (s: Session) => (s.cwd ? `${HOME}/${s.cwd}` : HOME);
export const prompt = (s: Session) => `lakshay@portfolio ${s.cwd ? base(s.cwd) : '~'} %`;

/** A typed path as a path from home. Everything above home is out of reach. */
export function resolve(cwd: string, typed: string): string {
  let p = typed;
  let at = cwd ? cwd.split('/') : [];
  if (p === '~' || p.startsWith('~/')) [p, at] = [p.slice(2), []];
  else if (p === HOME || p.startsWith(`${HOME}/`)) [p, at] = [p.slice(HOME.length + 1), []];
  else if (p.startsWith('/')) throw new Fail('Operation not permitted');
  for (const part of p.split('/')) {
    if (part === '..') {
      if (!at.length) throw new Fail('Operation not permitted');
      at.pop();
    } else if (part && part !== '.') at.push(part);
  }
  return at.join('/');
}

/* ---- Commands ---- */
type Input = { text: string; tty: boolean };
type Sink = (text: string) => void;
type Io = { in: Input; out: Sink; err: Sink };
type Ctx = {
  args: string[]; out: Say; s: Session; h: Host; name: string;
  /** True when input would come from the keyboard. */
  tty: boolean;
  /** Everything piped in, or typed until Ctrl+D. */
  input: () => Promise<string>;
  /** One line of it, or null at the end. */
  line: (prompt: string) => Promise<string | null>;
  /** Runs another command, given as words. */
  call: (words: string[], stdin?: string) => Promise<number>;
  /** Runs shell text here, or in a shell of its own. */
  source: (text: string, name?: string, args?: string[], own?: boolean) => Promise<number>;
  pause: (ms: number) => Promise<void>;
};
type Command = { use: string; about: string; run: (c: Ctx) => number | void | Promise<number | void> };

// Ways out of the middle of a script.
class Leave extends Error {
  constructor(readonly how: 'stop' | 'abort' | 'exit' | 'return' | 'break' | 'continue', readonly n = 0) {
    super(how);
  }
}

/** Splits off -abc flags; anything not in `known` is an error, as on a Mac. */
function flags(c: Ctx, known: string): { on: Set<string>; rest: string[] } {
  const on = new Set<string>();
  const rest: string[] = [];
  let open = true;
  for (const a of c.args) {
    if (open && a === '--') open = false;
    else if (open && /^-[a-zA-Z0-9]/.test(a)) {
      for (const f of a.slice(1)) {
        if (!known.includes(f)) throw new Fail(`illegal option -- ${f}\nusage: ${commands[c.name].use}`);
        on.add(f);
      }
    } else rest.push(a);
  }
  return { on, rest };
}
const usage = (c: Ctx): never => {
  throw new Fail(`usage: ${commands[c.name].use}`);
};
/** Runs f for each path, reporting problems the way Unix tools do and carrying on. */
function each(c: Ctx, paths: string[], f: (path: string, typed: string) => void): number {
  let status = 0;
  for (const typed of paths) {
    try {
      f(resolve(c.s.cwd, typed), typed);
    } catch (e) {
      c.out(`${c.name}: ${typed}: ${(e as Error).message}\n`, true);
      status = 1;
    }
  }
  return status;
}
function readFile(c: Ctx, p: string): string {
  const d = c.h.current();
  const t = d.text(p);
  if (t !== undefined) return t;
  throw new Fail(d.isDir(p) ? 'Is a directory' : 'No such file or directory');
}
/** Text of each file, or what was piped in when there are none. */
async function inputs(c: Ctx, paths: string[], f: (text: string, name: string) => void): Promise<number> {
  if (!paths.length) return f(await c.input(), ''), 0;
  const piped = paths.includes('-') ? await c.input() : '';
  return each(c, paths, (p, typed) => f(typed === '-' ? piped : readFile(c, p), typed));
}

function headTail(c: Ctx, take: (l: string[], n: number, from: boolean) => string[]) {
  const args = [...c.args];
  let n = '10';
  const m = /^-n?(\+?\d+)$/.exec(args[0] ?? '');
  if (m) [n] = [m[1], args.shift()];
  else if (args[0] === '-n') {
    n = args[1] ?? '';
    args.splice(0, 2);
    if (!/^\+?\d+$/.test(n)) usage(c);
  }
  return inputs(c, args, (t, name) => {
    if (args.length > 1) c.out(`==> ${name} <==\n`);
    c.out(unlines(take(lines(t), Number(n), n.startsWith('+'))));
  });
}

function copyOrMove(c: Ctx, move: boolean) {
  const { on, rest } = flags(c, move ? 'fv' : 'rRfv');
  if (rest.length < 2) usage(c);
  const target = rest.pop()!;
  const to = resolve(c.s.cwd, target);
  const into = c.h.current().isDir(to);
  if (rest.length > 1 && !into) throw new Fail(`${target} is not a directory`);
  return each(c, rest, (from) =>
    c.h.change((d) => {
      const dest = into ? join(to, base(from)) : to;
      if (dest === from) throw new Fail('source and destination are the same');
      if (d.isDir(from)) {
        if (!move && !on.has('r') && !on.has('R')) throw new Fail('is a directory (not copied). Use -r');
        if (dest.startsWith(`${from}/`) || from === '') throw new Fail('cannot go inside itself');
        const inside = d.under(from).map((e) => ({ ...e, text: d.text(e.path) }));
        if (move) d.remove(from);
        if (!d.isDir(dest)) d.mkdir(dest);
        for (const e of inside) {
          const p = dest + e.path.slice(from.length);
          if (!e.dir) d.write(p, e.text!);
          else if (!d.isDir(p)) d.mkdir(p);
        }
      } else {
        const text = d.text(from);
        if (text === undefined) throw new Fail('No such file or directory');
        if (move) d.remove(from);
        d.write(dest, text);
      }
    }),
  );
}

/** Every file named, with folders opened up. */
function gather(c: Ctx, typed: string[]): string[] {
  const d = c.h.current();
  return typed.flatMap((t) => {
    const p = resolve(c.s.cwd, t);
    if (d.isDir(p)) return d.under(p).filter((e) => !e.dir && !site.has(e.path)).map((e) => e.path);
    if (d.text(p) === undefined) throw new Fail(`${t}: No such file or directory`);
    if (site.has(p)) throw new Fail(`${t}: already part of the site`);
    return [p];
  });
}

const edit: Command['run'] = (c) => {
  if (c.args.length !== 1) usage(c);
  return each(c, c.args, (p) => {
    const d = c.h.current();
    if (d.isDir(p)) throw new Fail('Is a directory');
    if (site.has(p)) throw new Fail('Read-only file (part of the site)');
    if (d.text(p) === undefined) c.h.change((x) => x.write(p, ''));
    c.h.open(p, true);
  });
};
const runCode = (lang: 'python' | 'node', inline: string): Command['run'] => async (c) => {
  const [first, ...rest] = c.args;
  if (first === '--version' || first === '-V' || first === '-v') return c.out(lang === 'python' ? 'Python 3.14 (Pyodide, in your browser)\n' : 'JavaScript, run by your browser\n');
  if (first === inline) {
    if (rest[0] === undefined) usage(c);
    return c.h.run(lang, '-c', rest[0], rest.slice(1), c.s.cwd, c.tty ? null : await c.input(), c.out);
  }
  if (first === undefined && !c.tty) return c.h.run(lang, '-c', await c.input(), [], c.s.cwd, '', c.out);
  if (first === undefined || first.startsWith('-')) throw new Fail(`give a file to run, for example: ${c.name} ${lang === 'python' ? 'hello.py' : 'app.js'}`);
  let code = '';
  if (each(c, [first], (p) => void (code = readFile(c, p)))) return 2;
  return c.h.run(lang, resolve(c.s.cwd, first), code, rest, c.s.cwd, c.tty ? null : await c.input(), c.out);
};

/** sh, bash and zsh: a script file, -c 'commands' or piped text, in a shell of its own. */
const script: Command['run'] = async (c) => {
  const [first, ...rest] = c.args;
  if (first === '-c') return rest[0] === undefined ? usage(c) : c.source(rest[0], rest[1] ?? c.name, rest.slice(2), true);
  if (first === undefined) {
    if (c.tty) throw new Fail('you are already in a shell. Give a script to run, for example: sh hello.sh');
    return c.source(await c.input(), c.name, [], true);
  }
  let text = '';
  if (each(c, [first], (p) => void (text = readFile(c, p)))) return 127;
  return c.source(text, first, rest, true);
};
const look = (c: Pick<Ctx, 's' | 'h'>) => ({
  file: (p: string) => c.h.current().text(resolve(c.s.cwd, p)),
  dir: (p: string) => c.h.current().isDir(resolve(c.s.cwd, p)),
});
const test: Command['run'] = (c) => {
  const args = [...c.args];
  if (c.name === '[' && args.pop() !== ']') throw new Fail("']' expected");
  return check(args.map((text) => ({ text, pattern: '' })), look(c), false) ? 0 : 1;
};
const number = (c: Ctx, t: string | undefined, other: number) => {
  if (t === undefined) return other;
  if (!/^-?\d+$/.test(t)) usage(c);
  return Number(t);
};
/** Sets variables from words such as A=1, for export and local. */
const settle = (c: Ctx, before: (name: string) => void = () => {}) => {
  for (const a of c.args.filter((x) => !/^-[a-zA-Z]+$/.test(x))) {
    const m = /^([A-Za-z_]\w*)(?:=([\s\S]*))?$/.exec(a);
    if (!m) throw new Fail(`not valid: ${a}`);
    before(m[1]);
    if (m[2] !== undefined) c.s.env.set(m[1], m[2]);
  }
};
const kind = (c: Ctx, name: string): string | null => {
  const alias = c.s.aliases.get(name);
  if (alias) return `aliased to ${alias}`;
  if (c.s.functions.has(name)) return 'a function you made';
  return find(name) ? 'built in' : null;
};

export const commands: Record<string, Command> = {
  ls: {
    use: 'ls [-la1RFd] [file ...]', about: 'list files',
    run: (c) => {
      const { on, rest } = flags(c, 'laA1RhFd');
      const d = c.h.current();
      const show = (entries: { name: string; path: string; dir: boolean }[]) => {
        if (!on.has('l')) return c.out(unlines(entries.map((e) => e.name + (on.has('F') && e.dir ? '/' : ''))));
        const size = (e: { path: string; dir: boolean }) => String(e.dir ? d.list(e.path).length : new Blob([d.text(e.path)!]).size);
        const width = Math.max(0, ...entries.map((e) => size(e).length));
        c.out(unlines(entries.map((e) => `${e.dir ? 'drwxr-xr-x' : site.has(e.path) ? '-r--r--r--' : '-rw-r--r--'}  lakshay  staff  ${size(e).padStart(width)}  ${e.name}`)));
      };
      const folder = (p: string, shown: string) => {
        const dots = on.has('a') ? [{ name: '.', path: p, dir: true }, { name: '..', path: parent(p), dir: true }] : [];
        show([...dots, ...d.list(p).filter((e) => on.has('a') || on.has('A') || !e.name.startsWith('.'))]);
        if (on.has('R')) for (const e of d.list(p)) if (e.dir) c.out(`\n${shown}/${e.name}:\n`), folder(e.path, `${shown}/${e.name}`);
      };
      return each(c, rest.length ? rest : ['.'], (p, typed) => {
        if (d.isDir(p) && on.has('d')) show([{ name: typed, path: p, dir: true }]);
        else if (d.isDir(p)) {
          if (rest.length > 1) c.out(`${typed}:\n`);
          folder(p, typed.replace(/\/$/, ''));
        } else if (d.text(p) === undefined) throw new Fail('No such file or directory');
        else show([{ name: typed, path: p, dir: false }]);
      });
    },
  },
  cd: {
    use: 'cd [folder]', about: 'change folder; cd - goes back',
    run: (c) => {
      const typed = c.args[0] ?? '~';
      const to = typed === '-' ? c.s.last : resolve(c.s.cwd, typed);
      const d = c.h.current();
      if (!d.isDir(to)) throw new Fail(`${d.text(to) === undefined ? 'no such file or directory' : 'not a directory'}: ${typed}`);
      [c.s.last, c.s.cwd] = [c.s.cwd, to];
    },
  },
  pwd: { use: 'pwd', about: 'print the current folder', run: (c) => c.out(`${where(c.s)}\n`) },
  cat: {
    use: 'cat [-n] [file ...]', about: 'print files',
    run: (c) => {
      const { on, rest } = flags(c, 'n');
      let n = 0;
      return inputs(c, rest, (t) => c.out(on.has('n') ? unlines(lines(t).map((l) => `${String(++n).padStart(6)}\t${l}`)) : t));
    },
  },
  touch: {
    use: 'touch file ...', about: 'make an empty file',
    run: (c) => {
      if (!c.args.length) usage(c);
      return each(c, c.args, (p) => {
        const d = c.h.current();
        if (d.text(p) === undefined && !d.isDir(p)) c.h.change((x) => x.write(p, ''));
      });
    },
  },
  nano: { use: 'nano file', about: 'write a file in the editor (also vim, code, new, edit)', run: edit },
  mkdir: {
    use: 'mkdir [-p] folder ...', about: 'make a folder',
    run: (c) => {
      const { on, rest } = flags(c, 'pv');
      if (!rest.length) usage(c);
      return each(c, rest, (p) =>
        c.h.change((d) => {
          if (!on.has('p')) return d.mkdir(p);
          p.split('/').reduce((at, part) => {
            const next = join(at, part);
            if (!d.isDir(next)) d.mkdir(next);
            return next;
          }, '');
        }),
      );
    },
  },
  rmdir: {
    use: 'rmdir folder ...', about: 'remove an empty folder',
    run: (c) => {
      if (!c.args.length) usage(c);
      return each(c, c.args, (p) => {
        const d = c.h.current();
        if (!d.isDir(p)) throw new Fail(d.text(p) === undefined ? 'No such file or directory' : 'Not a directory');
        if (d.list(p).length) throw new Fail('Directory not empty');
        if (p === c.s.cwd) throw new Fail('You are in this folder');
        c.h.change((x) => x.remove(p));
      });
    },
  },
  rm: {
    use: 'rm [-rf] file ...', about: 'remove files; undo brings the last ones back',
    run: (c) => {
      const { on, rest } = flags(c, 'rRfiv');
      if (!rest.length) usage(c);
      const gone: NonNullable<Session['trash']> = { files: [], dirs: [] };
      const status = each(c, rest, (p) => {
        const d = c.h.current();
        const dir = d.isDir(p);
        if (!dir && d.text(p) === undefined) {
          if (on.has('f')) return;
          throw new Fail('No such file or directory');
        }
        if (dir && !on.has('r') && !on.has('R')) throw new Fail('is a directory. Use -r');
        if (dir && (p === '' || c.s.cwd === p || c.s.cwd.startsWith(`${p}/`))) throw new Fail('You are in this folder');
        const files = [...d.own.files].filter(([k]) => k === p || k.startsWith(`${p}/`));
        const dirs = [...d.own.dirs].filter((k) => k === p || k.startsWith(`${p}/`));
        c.h.change((x) => x.remove(p));
        gone.files.push(...files);
        gone.dirs.push(...dirs);
      });
      if (gone.files.length || gone.dirs.length) c.s.trash = gone;
      return status;
    },
  },
  undo: {
    use: 'undo', about: 'bring back what the last rm removed',
    run: (c) => {
      const t = c.s.trash;
      if (!t) throw new Fail('nothing to bring back');
      const taken = t.files.find(([p]) => c.h.current().own.files.has(p));
      if (taken) throw new Fail(`there is a newer ${taken[0]}. Rename it first`);
      c.h.change((d) => {
        t.dirs.forEach((p) => d.own.dirs.add(p));
        t.files.forEach(([p, text]) => d.own.files.set(p, text));
      });
      c.s.trash = null;
      c.out(`Brought back ${[...t.files.map(([p]) => p), ...(t.files.length ? [] : t.dirs)].join(', ')}\n`);
    },
  },
  cp: { use: 'cp [-r] from ... to', about: 'copy files', run: (c) => copyOrMove(c, false) },
  mv: { use: 'mv from ... to', about: 'move or rename files', run: (c) => copyOrMove(c, true) },
  echo: {
    use: 'echo [-neE] text', about: 'print text; echo hi > file.txt writes it',
    run: (c) => {
      const args = [...c.args];
      let on = '';
      while (/^-[neE]+$/.test(args[0] ?? '')) on += args.shift();
      const text = args.join(' ');
      // zsh and sh read \n in echo as a new line. bash does so only with -e.
      const raw = on.includes('E') || (c.s.posix && c.s.name === 'bash' && !on.includes('e'));
      c.out((raw ? text : escapes(text)) + (on.includes('n') ? '' : '\n'));
    },
  },
  printf: { use: 'printf format [value ...]', about: "print with a format: printf '%5.2f\\n' 3.14159", run: (c) => (c.args.length ? c.out(printf(c.args[0], c.args.slice(1))) : usage(c)) },
  less: { use: 'less [file ...]', about: 'print files (scroll the terminal to read)', run: (c) => inputs(c, c.args.filter((a) => !/^-\w+$/.test(a)), (t) => c.out(t)) },
  head: { use: 'head [-n lines | -c letters] [file ...]', about: 'print the first lines', run: (c) => c.args[0] === '-c' ? inputs(c, c.args.slice(2), (t) => c.out(t.slice(0, Math.max(0, number(c, c.args[1], 0))))) : headTail(c, (l, n) => l.slice(0, n)) },
  tail: { use: 'tail [-n lines] [file ...]', about: 'print the last lines', run: (c) => headTail(c, (l, n, from) => (from ? l.slice(Math.max(0, n - 1)) : n ? l.slice(-n) : [])) },
  grep: {
    use: 'grep [-EFilLnorvcqwx] pattern [file ...]', about: 'find lines that match',
    run: async (c) => {
      const { on, rest } = flags(c, 'EFilLnorRvcqwxHhse');
      const [pattern, ...typed] = rest;
      if (pattern === undefined) usage(c);
      let source = on.has('F') ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : posix(pattern, on.has('E')).source;
      if (on.has('w')) source = `\\b(?:${source})\\b`;
      if (on.has('x')) source = `^(?:${source})$`;
      const re = new RegExp(source, on.has('i') ? 'gi' : 'g');
      const hit = (l: string) => ((re.lastIndex = 0), re.test(l));
      const deep = on.has('r') || on.has('R');
      const d = c.h.current();
      const paths = deep ? (typed.length ? typed : ['.']).flatMap((t) => {
        const p = resolve(c.s.cwd, t);
        return d.isDir(p) ? d.under(p).filter((e) => !e.dir).map((e) => `~/${e.path}`) : [t];
      }) : typed;
      let found = false;
      const status = await inputs(c, paths, (t, name) => {
        const hits = lines(t).map((l, i) => ({ l, i: i + 1 })).filter(({ l }) => hit(l) !== on.has('v'));
        if (hits.length) found = true;
        const file = name.replace(/^~\//, '') || '(standard input)';
        if (on.has('q')) return;
        if (on.has('l') || on.has('L')) return (hits.length > 0) === on.has('l') ? c.out(`${file}\n`) : undefined;
        const tag = !on.has('h') && (on.has('H') || deep || paths.length > 1) ? `${file}:` : '';
        if (on.has('c')) return c.out(`${tag}${hits.length}\n`);
        c.out(unlines(hits.flatMap(({ l, i }) => (on.has('o') ? (l.match(re) ?? []).filter(Boolean) : [l]).map((x) => `${tag}${on.has('n') ? `${i}:` : ''}${x}`))));
      });
      return found && on.has('q') ? 0 : status ? 2 : found ? 0 : 1;
    },
  },
  wc: {
    use: 'wc [-lwc] [file ...]', about: 'count lines, words and bytes',
    run: async (c) => {
      const { on, rest } = flags(c, 'lwc');
      const total = [0, 0, 0];
      const print = (n: number[], name: string) => c.out(`${n.filter((_, i) => !on.size || on.has('lwc'[i])).map((x) => String(x).padStart(8)).join('')}${name ? ` ${name}` : ''}\n`);
      const status = await inputs(c, rest, (t, name) => {
        const n = [t.split('\n').length - 1, t.split(/\s+/).filter(Boolean).length, new Blob([t]).size];
        n.forEach((x, i) => (total[i] += x));
        print(n, name);
      });
      if (rest.length > 1) print(total, 'total');
      return status;
    },
  },
  sort: {
    use: 'sort [-rnu] [file ...]', about: 'sort lines',
    run: async (c) => {
      const { on, rest } = flags(c, 'rnu');
      let all: string[] = [];
      const status = await inputs(c, rest, (t) => void all.push(...lines(t)));
      all.sort(on.has('n') ? (a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0) : (a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (on.has('u')) all = [...new Set(all)];
      if (on.has('r')) all.reverse();
      c.out(unlines(all));
      return status;
    },
  },
  uniq: {
    use: 'uniq [-c] [file]', about: 'drop repeated lines',
    run: (c) => {
      const { on, rest } = flags(c, 'c');
      return inputs(c, rest, (t) => {
        const runs: { l: string; n: number }[] = [];
        for (const l of lines(t)) if (runs.at(-1)?.l === l) runs.at(-1)!.n++; else runs.push({ l, n: 1 });
        c.out(unlines(runs.map((r) => (on.has('c') ? `${String(r.n).padStart(4)} ${r.l}` : r.l))));
      });
    },
  },
  sed: {
    use: "sed [-nE] [-i] 's/old/new/g' [file ...]", about: 'change text; -i changes the file itself',
    run: async (c) => {
      const args = [...c.args];
      const scripts: string[] = [];
      let on = '';
      let write = false;
      while (/^-./.test(args[0] ?? '')) {
        const a = args.shift()!;
        if (a === '-i') {
          write = true;
          if (args[0] === '') args.shift(); // macOS writes it as -i ''
        } else if (a === '-e') scripts.push(args.shift() ?? usage(c));
        else if (/^-[nEr]+$/.test(a)) on += a;
        else usage(c);
      }
      if (!scripts.length) scripts.push(args.shift() ?? usage(c));
      const change = sed(scripts.join('\n'), /[Er]/.test(on), on.includes('n'));
      if (!write) return inputs(c, args, (t) => c.out(change(t)));
      if (!args.length) usage(c);
      return each(c, args, (p) => {
        const t = change(readFile(c, p));
        c.h.change((d) => d.write(p, t));
      });
    },
  },
  tr: {
    use: 'tr [-cds] from [to]', about: 'swap or delete letters: tr a-z A-Z',
    run: async (c) => {
      const { on, rest } = flags(c, 'cds');
      if (!rest.length || (rest.length < 2 && !on.has('d') && !on.has('s'))) usage(c);
      c.out(tr(await c.input(), rest[0], rest[1], on));
    },
  },
  cut: {
    use: 'cut -d , -f 1,3 [file ...], or cut -c 1-5', about: 'take columns from each line',
    run: (c) => {
      const args = [...c.args];
      let mark = '\t';
      let list = '';
      let by = '';
      while (/^-[dfc]/.test(args[0] ?? '')) {
        const a = args.shift()!;
        const v = a.slice(2) || args.shift();
        if (v === undefined) usage(c);
        if (a[1] === 'd') mark = v!;
        else [by, list] = [a[1], v!];
      }
      const spans = list.split(',').map((r) => /^(\d*)(-?)(\d*)$/.exec(r));
      if (!list || !spans.every((m) => m && (m[1] || m[3]))) usage(c);
      const keep = (_: string, i: number) => spans.some((m) => (m![2] ? i + 1 >= Number(m![1] || 1) && i + 1 <= Number(m![3] || Infinity) : i + 1 === Number(m![1])));
      return inputs(c, args, (t) => c.out(unlines(lines(t).map((l) => (by === 'c' ? [...l].filter(keep).join('') : l.includes(mark) ? l.split(mark).filter(keep).join(mark) : l)))));
    },
  },
  diff: {
    use: 'diff [-u] file file', about: 'show what differs between two files',
    run: (c) => {
      const { on, rest } = flags(c, 'uq');
      if (rest.length !== 2) usage(c);
      const texts: string[] = [];
      if (each(c, rest, (p) => void texts.push(readFile(c, p)))) return 2;
      const out = diff(lines(texts[0]), lines(texts[1]), [rest[0], rest[1]], on.has('u'));
      c.out(out && on.has('q') ? `Files ${rest[0]} and ${rest[1]} differ\n` : out);
      return out ? 1 : 0;
    },
  },
  tee: {
    use: 'tee [-a] file ...', about: 'print what is piped in and save it too',
    run: async (c) => {
      const { on, rest } = flags(c, 'a');
      const t = await c.input();
      c.out(t);
      return each(c, rest, (p) => c.h.change((d) => d.write(p, (on.has('a') ? (d.text(p) ?? '') : '') + t)));
    },
  },
  xargs: {
    use: 'xargs [-n count] [-I {}] command', about: 'run a command on each word piped in',
    run: async (c) => {
      const args = [...c.args];
      let count = Infinity;
      let mark = '';
      while (args[0] === '-n' || args[0] === '-I') {
        const [f, v] = args.splice(0, 2);
        if (f === '-I') mark = v ?? usage(c);
        else count = Number(v) || usage(c);
      }
      const command = args.length ? args : ['echo'];
      const text = await c.input();
      const items = mark ? lines(text).map((l) => l.trim()).filter(Boolean) : [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
      let status = 0;
      while (items.length) {
        const some = mark ? items.splice(0, 1) : items.splice(0, count);
        if (await c.call(mark ? command.map((a) => a.replaceAll(mark, some[0])) : [...command, ...some], '')) status = 1;
      }
      return status;
    },
  },
  seq: {
    use: 'seq [first [step]] last', about: 'count',
    run: (c) => {
      const n = c.args.map(Number);
      if (!n.length || n.length > 3 || n.some(Number.isNaN)) usage(c);
      const [a, by, b] = n.length === 1 ? [1, 1, n[0]] : n.length === 2 ? [n[0], n[0] <= n[1] ? 1 : -1, n[1]] : n;
      if (!by) throw new Fail('the step cannot be 0');
      const size = Math.floor((b - a) / by + 1e-9) + 1;
      if (size > 100_000) throw new Fail('that is more than 100,000 numbers');
      c.out(unlines(Array.from({ length: Math.max(0, size) }, (_, i) => String(Number((a + i * by).toPrecision(12))))));
    },
  },
  basename: { use: 'basename path [ending]', about: 'the last part of a path', run: (c) => {
    if (!c.args.length) usage(c);
    const b = base(c.args[0].replace(/\/+$/, ''));
    c.out(`${c.args[1] && b !== c.args[1] && b.endsWith(c.args[1]) ? b.slice(0, -c.args[1].length) : b}\n`);
  } },
  dirname: { use: 'dirname path', about: 'the folder part of a path', run: (c) => (c.args.length ? c.out(`${parent(c.args[0].replace(/\/+$/, '')) || (c.args[0].startsWith('/') ? '/' : '.')}\n`) : usage(c)) },
  find: {
    use: 'find [folder] [-name pattern] [-type f|d]', about: 'find files by name',
    run: (c) => {
      const args = [...c.args];
      const from = args[0] && !args[0].startsWith('-') ? args.shift()! : '.';
      let name = /(?:)/;
      let type = '';
      while (args.length) {
        const [k, v] = args.splice(0, 2);
        if (k === '-name' && v) name = new RegExp(`^${v.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
        else if (k === '-type' && (v === 'f' || v === 'd')) type = v;
        else usage(c);
      }
      const root = resolve(c.s.cwd, from);
      const d = c.h.current();
      if (!d.isDir(root)) throw new Fail(`${from}: No such file or directory`);
      const cut = root ? root.length + 1 : 0;
      c.out(unlines(d.under(root).filter((e) => name.test(e.name) && (!type || e.dir === (type === 'd'))).map((e) => `${from.replace(/\/$/, '')}/${e.path.slice(cut)}`)));
    },
  },
  tree: {
    use: 'tree [folder]', about: 'draw the folders',
    run: (c) => {
      const root = resolve(c.s.cwd, c.args[0] ?? '.');
      const d = c.h.current();
      if (!d.isDir(root)) throw new Fail(`${c.args[0]}: No such folder`);
      const draw = (dir: string, pad: string) =>
        d.list(dir).forEach((e, i, l) => {
          const end = i === l.length - 1;
          c.out(`${pad}${end ? '└── ' : '├── '}${e.name}\n`);
          if (e.dir) draw(e.path, pad + (end ? '    ' : '│   '));
        });
      c.out(`${c.args[0] ?? '.'}\n`);
      draw(root, '');
    },
  },
  open: {
    use: 'open file', about: 'show a file or web address on the page',
    run: (c) => {
      if (c.args.length !== 1) usage(c);
      if (/^(https?|mailto):/.test(c.args[0])) return c.h.openUrl(c.args[0]);
      return each(c, c.args, (p) => {
        const d = c.h.current();
        // Page names work too: open routing.py from anywhere.
        const page = pages.find((f) => f.name.toLowerCase() === c.args[0].toLowerCase() || f.id === c.args[0].toLowerCase());
        if (d.text(p) !== undefined) return c.h.open(p, false);
        if (page) return c.h.open(join(page.folder ?? '', page.name), false);
        throw new Fail(d.isDir(p) ? 'Is a directory. Use cd or ls' : 'No such file');
      });
    },
  },
  python3: { use: "python3 file.py [args], or python3 -c 'code'", about: 'run Python (the first run downloads it)', run: runCode('python', '-c') },
  node: { use: "node file.js [args], or node -e 'code'", about: 'run JavaScript', run: runCode('node', '-e') },
  sh: { use: "sh file.sh [args], or sh -c 'commands'", about: 'run a shell script (also bash, zsh and ./file.sh)', run: script },
  source: {
    use: 'source file', about: 'run a script in this shell',
    run: (c) => (c.args.length ? c.source(readFile(c, resolve(c.s.cwd, c.args[0]))) : usage(c)),
  },
  eval: { use: 'eval text', about: 'run text as a command', run: (c) => c.source(c.args.join(' ')) },
  read: {
    use: 'read [-r] [-p question] name ...', about: 'ask for a line and keep it in a variable',
    run: async (c) => {
      const args = [...c.args];
      let ask = '';
      while (/^-/.test(args[0] ?? '')) {
        const a = args.shift()!;
        if (/^-r?p$/.test(a)) ask = args.shift() ?? '';
        else if (a !== '-r') usage(c);
      }
      if (args[0]?.includes('?')) [args[0], ask] = [args[0].slice(0, args[0].indexOf('?')), args[0].slice(args[0].indexOf('?') + 1)];
      const names = args.length ? args : ['REPLY'];
      if (!names.every((n) => /^[A-Za-z_]\w*$/.test(n))) throw new Fail('not a variable name');
      const line = await c.line(ask);
      let left = (line ?? '').trim();
      names.forEach((n, i) => {
        const word = i === names.length - 1 ? left : (/^\S*/.exec(left)![0]);
        left = left.slice(word.length).trimStart();
        c.s.env.set(n, word);
      });
      return line === null ? 1 : 0;
    },
  },
  test: { use: 'test condition, or [ condition ]', about: 'check something: [ -f a.txt ], [ $n -gt 3 ]', run: test },
  sleep: {
    use: 'sleep seconds', about: 'wait',
    run: async (c) => {
      const n = Number(c.args[0]);
      if (!(n >= 0)) usage(c);
      await c.pause(n * 1000);
    },
  },
  publish: {
    use: 'publish file ...', about: 'put files on the live site (needs a GitHub token)',
    run: (c) => {
      if (!c.args.length) usage(c);
      const paths = gather(c, c.args);
      if (!paths.length) throw new Fail('nothing to publish');
      return c.h.publish(paths, false, c.out);
    },
  },
  unpublish: {
    use: 'unpublish file ...', about: 'take files off the live site',
    run: (c) => (c.args.length ? c.h.publish(c.args.map((a) => resolve(c.s.cwd, a)), true, c.out) : usage(c)),
  },
  logout: { use: 'logout', about: 'forget the GitHub token', run: (c) => c.out(c.h.forgetToken() ? 'Token forgotten.\n' : 'No token is held.\n') },
  download: {
    use: 'download file ...', about: 'save a file to your computer',
    run: (c) => (c.args.length ? each(c, c.args, (p) => c.h.download(base(p), readFile(c, p))) : usage(c)),
  },
  export: { use: 'export NAME=value', about: 'set a variable', run: (c) => settle(c) },
  local: {
    use: 'local NAME=value', about: 'set a variable inside a function',
    run: (c) => {
      const hidden = c.s.hidden.at(-1);
      if (!hidden) throw new Fail('can only be used in a function');
      settle(c, (n) => {
        if (!hidden.has(n)) hidden.set(n, c.s.env.get(n)), c.s.env.set(n, '');
      });
    },
  },
  unset: { use: 'unset name ...', about: 'forget a variable', run: (c) => c.args.forEach((a) => (a === '-f' ? undefined : c.s.env.delete(a) || c.s.functions.delete(a))) },
  alias: {
    use: "alias name='command'", about: 'make a short name for a command',
    run: (c) => {
      const show = (n: string) => c.out(`${n}='${c.s.aliases.get(n)}'\n`);
      if (!c.args.length) return [...c.s.aliases.keys()].sort().forEach(show);
      let status = 0;
      for (const a of c.args) {
        const i = a.indexOf('=');
        if (i > 0) c.s.aliases.set(a.slice(0, i), a.slice(i + 1));
        else if (c.s.aliases.has(a)) show(a);
        else status = 1;
      }
      return status;
    },
  },
  unalias: { use: 'unalias name ...', about: 'forget an alias', run: (c) => {
    for (const a of c.args) if (!c.s.aliases.delete(a)) throw new Fail(`no such alias: ${a}`);
  } },
  set: {
    use: 'set -e, set +e, or set -- values', about: 'stop a script when a command fails',
    run: (c) => {
      const [a, ...rest] = c.args;
      if (a === '-e' || a === '+e') c.s.strict = a === '-e';
      else if (a === '--') c.s.args = rest;
      else usage(c);
    },
  },
  shift: { use: 'shift [count]', about: 'drop the first values given to a script', run: (c) => {
    const n = number(c, c.args[0], 1);
    if (n < 0 || n > c.s.args.length) throw new Fail('there are not that many');
    c.s.args = c.s.args.slice(n);
  } },
  env: { use: 'env', about: 'print the variables', run: (c) => c.out(unlines([...c.s.env, ['HOME', HOME], ['PWD', where(c.s)]].map(([k, v]) => `${k}=${v}`))) },
  history: { use: 'history', about: 'list past commands; !! repeats the last', run: (c) => c.out(unlines(c.s.history.map((l, i) => `${String(i + 1).padStart(5)}  ${l}`))) },
  which: {
    use: 'which command', about: 'say what a command is (also type)',
    run: (c) => {
      let status = 0;
      for (const a of c.args) {
        const k = kind(c, a);
        if (k) c.out(`${a}: ${k}\n`);
        else (status = 1), c.out(`${a} not found\n`);
      }
      return status;
    },
  },
  command: {
    use: 'command [-v] name', about: 'run a command, or check that it exists',
    run: (c) => {
      if (c.args[0] !== '-v') return c.args.length ? c.call(c.args) : usage(c);
      if (!kind(c, c.args[1] ?? '')) return 1;
      c.out(`${c.args[1]}\n`);
    },
  },
  man: {
    use: 'man command', about: 'explain a command',
    run: (c) => {
      const name = c.args[0];
      if (!name) throw new Fail('What manual page do you want?');
      const cmd = find(name);
      if (!cmd) throw new Fail(`No manual entry for ${name}`);
      c.out(`${name}: ${cmd.about}\nusage: ${cmd.use}\n`);
    },
  },
  date: {
    use: "date ['+%Y-%m-%d']", about: 'print the date and time',
    run: (c) => {
      if (c.args[0] && !c.args[0].startsWith('+')) usage(c);
      c.out(`${c.args[0] ? date(c.args[0].slice(1)) : new Date().toString().replace(/ \(.*/, '')}\n`);
    },
  },
  whoami: { use: 'whoami', about: 'print the user name', run: (c) => c.out('lakshay\n') },
  uname: { use: 'uname', about: 'print the system', run: (c) => c.out('Portfolio, in your browser\n') },
  about: { use: 'about', about: 'who Lakshay is', run: (c) => c.out(`${person.name}. ${person.role} at ${person.employer}, ${person.location}.\n${person.intro}\n`) },
  projects: { use: 'projects', about: 'what they have built', run: (c) => c.out(unlines(pages.filter((p) => p.folder === 'projects').map((p) => `${p.label}: ${p.about}. Try: open ${p.name}`))) },
  contact: { use: 'contact', about: 'email, LinkedIn and GitHub', run: (c) => c.out(`${person.email}\n${person.linkedin}\n${person.github}\n`) },
  resume: { use: 'resume', about: 'open the PDF', run: (c) => c.h.openUrl(person.resume) },
  skills: { use: 'skills', about: 'the short list', run: (c) => c.out(unlines(skills.map((s) => `${s.group}: ${s.items.join(', ')}`))) },
  route: {
    use: 'route [payments]', about: 'route simulated payments, from 200 to 20000',
    run: (c) => {
      const n = Number(c.args[0] ?? 1000);
      if (!Number.isInteger(n) || n < 200 || n > 20000) throw new Fail('Give a whole number from 200 to 20000, for example: route 5000');
      const sim = send(newSim(), n, Math.random);
      const r = stats(sim);
      c.out(unlines([
        `Routed ${n.toLocaleString('en-IN')} simulated payments. In the last 200:`,
        ...sim.banks.map((b, k) => `  Bank ${b.id}  ${String(r.share[k]).padStart(3)}% of payments`),
        `Learning router: ${(r.smart * 100).toFixed(1)}% succeeded. Even split: ${(r.even * 100).toFixed(1)}%.`,
      ]));
    },
  },
  theme: {
    use: 'theme light|dark', about: 'change the colours',
    run: (c) => {
      const t = c.args[0];
      if (t !== 'light' && t !== 'dark') return usage(c);
      c.h.theme(t);
    },
  },
  chmod: {
    use: 'chmod mode file ...', about: 'accepted, but every file here can already run',
    run: (c) => (c.args.length < 2 ? usage(c) : each(c, c.args.slice(1), (p) => void (c.h.current().isDir(p) || readFile(c, p)))),
  },
  exit: { use: 'exit [status]', about: 'leave a script, or hide the terminal', run: (c) => { throw new Leave('exit', number(c, c.args[0], c.s.status)); } },
  return: { use: 'return [status]', about: 'leave a function', run: (c) => { throw new Leave('return', number(c, c.args[0], c.s.status)); } },
  break: { use: 'break [loops]', about: 'leave a loop', run: (c) => { throw new Leave('break', number(c, c.args[0], 1)); } },
  continue: { use: 'continue [loops]', about: 'go to the next turn of a loop', run: (c) => { throw new Leave('continue', number(c, c.args[0], 1)); } },
  true: { use: 'true', about: 'succeed', run: () => 0 },
  false: { use: 'false', about: 'fail', run: () => 1 },
  clear: { use: 'clear', about: 'empty the terminal (Ctrl+L)', run: (c) => c.h.clear() },
  help: {
    use: 'help [all]', about: 'the main commands, or all of them',
    run: (c) => {
      const show = (title: string, names: string[]) => c.out(`${title}\n${unlines(names.map((k) => `  ${k.padEnd(11)}${commands[k].about}`))}`);
      for (const [title, names] of Object.entries(MAIN)) show(title, names);
      if (c.args[0] !== 'all') return c.out('help all lists every command. man and a name explains one: man sed\n');
      const main = Object.values(MAIN).flat();
      show('More', Object.keys(commands).filter((k) => ![...main, ...OWNER, ...QUIET].includes(k)));
      show('Site owner', OWNER);
      c.out('\nTab completes names, the up arrow recalls commands and Ctrl+C stops a program.\nPipes, redirects, $(...), if, for, while, case and functions work as in zsh.\n');
    },
  },
};
/** What a first visitor needs. */
const MAIN: Record<string, string[]> = {
  'About Lakshay': ['about', 'projects', 'skills', 'contact', 'resume'],
  'Try some code': ['nano', 'python3', 'node', 'route'],
  Files: ['ls', 'cat', 'open'],
};
const OWNER = ['publish', 'unpublish', 'logout'];
/** Left out of help, which is long enough. */
const QUIET = ['true', 'false', 'return', 'break', 'continue', 'command', 'eval', 'shift', 'set', 'unset', 'unalias', 'local', 'chmod'];
const aliases: Record<string, string> = {
  python: 'python3', vim: 'nano', vi: 'nano', code: 'nano', new: 'nano', edit: 'nano', more: 'less', egrep: 'grep', bash: 'sh', zsh: 'sh', '.': 'source', '[': 'test', ':': 'true', type: 'which', typeset: 'local', declare: 'local', printenv: 'env',
};
const has = (o: object, k: string) => Object.hasOwn(o, k);
function find(name: string): Command | undefined {
  const real = has(aliases, name) ? aliases[name] : name;
  return has(commands, real) ? commands[real] : undefined;
}
/** Real tools that need a real computer. */
const ELSEWHERE = ['git', 'java', 'javac', 'npm', 'npx', 'pnpm', 'pip', 'pip3', 'brew', 'ssh', 'curl', 'wget', 'docker', 'make', 'gcc', 'g++', 'go', 'cargo', 'ruby', 'sudo', 'top', 'ps', 'kill', 'jobs', 'bg', 'fg', 'chown', 'awk', 'perl', 'tar', 'zip', 'unzip', 'ln'];

/** Commands that are part of zsh itself on a Mac. */
const INSIDE = /^(echo|printf|cd|pwd|test|\[|read|export|local|typeset|declare|source|\.|eval|set|shift|unset|alias|exit|return|:|true|false|command|type|which|history)$/;

/* ---- Running ---- */
const LIMIT = 1_000_000;
/** One run of the shell: what stays the same while the session or its input changes. */
type Run = { h: Host; stopped: () => boolean; since: number; said: number; depth: number };

/** Lets the page breathe, so an endless loop never freezes it and Ctrl+C works. */
async function breathe(r: Run) {
  if (r.stopped()) throw new Leave('stop');
  if (performance.now() - r.since < 12 && r.said < 200) return;
  await new Promise((done) => setTimeout(done));
  r.since = performance.now();
  r.said = 0;
  if (r.stopped()) throw new Leave('stop');
}
/** A shell that can change its folder and variables without touching this one. */
const fork = (s: Session): Session => ({ ...s, env: new Map(s.env), aliases: new Map(s.aliases), functions: new Map(s.functions), args: [...s.args], hidden: s.hidden.map((m) => new Map(m)) });
async function apart(s: Session, f: (s: Session) => Promise<number>): Promise<number> {
  const own = fork(s);
  try {
    return await f(own);
  } catch (e) {
    if (e instanceof Leave && e.how !== 'stop' && e.how !== 'abort') return e.how === 'exit' || e.how === 'return' ? e.n : 0;
    throw e;
  } finally {
    s.trash = own.trash; // undo still works after a pipe
  }
}
/** Ends the whole line, or a loop that only prints would go on for ever. */
function tooMuch(io: Io): never {
  io.err('zsh: stopped, because that is too much output\n');
  throw new Leave('abort');
}
async function capture(s: Session, io: Io, f: (s: Session, io: Io) => Promise<number>): Promise<{ text: string; status: number }> {
  const held: string[] = [];
  let size = 0;
  const out = (t: string) => {
    if ((size += t.length) > LIMIT) tooMuch(io);
    held.push(t);
  };
  const status = await apart(s, (own) => f(own, { ...io, out }));
  return { text: held.join(''), status };
}

function vars(s: Session, r: Run, io: Io): Vars {
  return {
    args: s.args,
    posix: s.posix,
    set: (n, v) => void s.env.set(n, v),
    get: (n) => {
      if (/^[1-9]\d*$/.test(n)) return s.args[Number(n) - 1];
      switch (n) {
        case '?': return String(s.status);
        case '#': return String(s.args.length);
        case '0': return s.name;
        case '$': return '501';
        case 'HOME': return HOME;
        case 'PWD': return where(s);
        case 'OLDPWD': return s.last ? `${HOME}/${s.last}` : HOME;
        case 'RANDOM': return String(Math.floor(Math.random() * 32768));
      }
      return s.env.get(n);
    },
    capture: async (src) => {
      const { text, status } = await capture(s, io, (own, io2) => exec(parse(src), own, r, io2));
      s.status = status;
      return text.replace(/\n+$/, '');
    },
  };
}

/** File names for a pattern, as they would be typed. */
function matches(f: Field, s: Session, d: Disk): string[] {
  const patterns = f.pattern.split('/');
  const typed = f.text.split('/');
  const folders = patterns.length > 1 && patterns.at(-1) === '' ? (patterns.pop(), typed.pop(), '/') : ''; // d/*/
  const first = patterns.findIndex((p) => /[\uE000\uE001[]/.test(p));
  const lead = typed.slice(0, first).join('/');
  const from = resolve(s.cwd, first && !lead ? '/' : lead || '.');
  if (!d.isDir(from)) return [];
  const re = regex(patterns.slice(first).join('/'), true);
  const dots = patterns.slice(first).some((p) => p.startsWith('\\.'));
  const cut = from ? from.length + 1 : 0;
  return d.under(from).filter((e) => e.dir || !folders).map((e) => e.path.slice(cut)).filter((p) => re.test(p) && (dots || !/(^|\/)\./.test(p))).map((p) => (first ? `${lead}/${p}` : p) + folders);
}
async function fields(raw: string[], s: Session, r: Run, io: Io, fatal = true): Promise<string[]> {
  const v = vars(s, r, io);
  const out: string[] = [];
  for (const word of raw.flatMap(braces)) {
    for (const f of await expand(word, v, true)) {
      const hits = f.wild ? matches(f, s, r.h.current()) : [];
      if (f.wild && !hits.length && !s.posix) {
        // zsh gives up on the whole line here, unless the command is a program.
        if (!fatal) throw new Fail(`no matches found: ${f.text}`);
        io.err(`${s.name}: no matches found: ${f.text}\n`);
        throw new Leave('abort');
      }
      out.push(...(hits.length ? hits : [f.text]));
    }
  }
  return out;
}

/** Points input and output where the redirects say, runs f, then writes the files. */
async function redirected(list: Redirect[], s: Session, r: Run, io: Io, f: (io: Io) => Promise<number>): Promise<number> {
  if (!list.length) return f(io);
  const next = { ...io };
  const files: { path: string; held: string[]; size: number }[] = [];
  const v = vars(s, r, io);
  let status: number;
  try {
    for (const { fd, op, word, literal } of list) {
      if (fd > 2) throw new Fail(`${fd}: bad file descriptor`);
      if (op === '<<') {
        next.in = { text: literal ? word : await inside(word, v), tty: false };
        continue;
      }
      const to = (op === '<<<' ? [await plain(word, v)] : await fields([word], s, r, io)).join(' ');
      if (op === '<<<') next.in = { text: `${to}\n`, tty: false };
      else if (op === '<') {
        const text = to === '/dev/null' ? '' : r.h.current().text(resolve(s.cwd, to));
        if (text === undefined) throw new Fail(`${r.h.current().isDir(resolve(s.cwd, to)) ? 'is a directory' : 'no such file or directory'}: ${to}`);
        next.in = { text, tty: false };
      } else if (op === '>&' && /^[12]$/.test(to)) next[fd === 2 ? 'err' : 'out'] = to === '2' ? next.err : next.out;
      else if (op === '<&') throw new Fail('<& does not work here');
      else {
        let sink: Sink = () => {};
        if (to !== '/dev/null') {
          // Open the target first, so a bad one stops the command, as in zsh.
          const path = resolve(s.cwd, to);
          const old = r.h.current().text(path);
          const why = r.h.current().blocked(path);
          if (why) throw new Fail(`${why}: ${to}`);
          if (!op.endsWith('>>') || old === undefined) r.h.change((d) => d.write(path, ''));
          const file = { path, held: [] as string[], size: 0 };
          files.push(file);
          sink = (t) => {
            if ((file.size += t.length) > LIMIT) tooMuch(io);
            file.held.push(t);
          };
        }
        const both = op.startsWith('&') || (op === '>&' && fd === 1);
        if (both || fd === 1) next.out = sink;
        if (both || fd === 2) next.err = sink;
      }
    }
  } catch (e) {
    return problem(e, s.name, io);
  }
  try {
    status = await f(next);
  } finally {
    for (const { path, held } of files) {
      if (!held.length) continue;
      try {
        r.h.change((d) => d.write(path, (d.text(path) ?? '') + held.join('')));
      } catch (e) {
        status = problem(e, s.name, io);
      }
    }
  }
  return status!;
}
function problem(e: unknown, name: string, io: Io): number {
  if (e instanceof Leave) throw e;
  io.err(`${name}: ${(e as Error).message}\n`);
  return 1;
}

/** Runs a command whose words are ready. */
async function call(words: string[], s: Session, r: Run, io: Io): Promise<number> {
  const [typed, ...args] = words;
  const body = s.functions.get(typed);
  if (body) {
    if (r.depth > 200) throw new Fail(`${typed}: too many functions inside each other`);
    const kept = s.args;
    s.args = args;
    s.hidden.push(new Map());
    r.depth++;
    try {
      return await exec(body, s, r, io);
    } catch (e) {
      if (e instanceof Leave && e.how === 'return') return e.n;
      throw e;
    } finally {
      r.depth--;
      s.args = kept;
      for (const [k, v] of s.hidden.pop()!) v === undefined ? s.env.delete(k) : s.env.set(k, v);
    }
  }
  const name = has(aliases, typed) && !['bash', 'zsh', '['].includes(typed) ? aliases[typed] : typed;
  const c: Ctx = {
    args, s, h: r.h, name, tty: io.in.tty,
    out: (t, error) => {
      if (!t) return;
      r.said++;
      (error ? io.err : io.out)(t);
    },
    line: async (ask) => {
      if (io.in.tty) {
        const l = await r.h.read(ask);
        if (r.stopped()) throw new Leave('stop');
        return l;
      }
      if (!io.in.text) return null;
      const end = io.in.text.indexOf('\n');
      const l = end < 0 ? io.in.text : io.in.text.slice(0, end);
      io.in.text = end < 0 ? '' : io.in.text.slice(end + 1);
      return l;
    },
    input: async () => {
      if (!io.in.tty) {
        const { text } = io.in;
        io.in.text = '';
        return text;
      }
      let text = '';
      for (let l = await c.line(''); l !== null; l = await c.line('')) text += `${l}\n`;
      return text;
    },
    call: (w, stdin) => call(w, s, r, stdin === undefined ? io : { ...io, in: { text: stdin, tty: false } }),
    source: async (text, as, given, own) => {
      if (r.depth > 200) throw new Fail('too many scripts inside each other');
      r.depth++;
      const go = async (x: Session) => {
        try {
          return await exec(parse(text), x, r, io);
        } catch (e) {
          if (e instanceof Leave && e.how === 'return') return e.n;
          return problem(e, x.name, io);
        }
      };
      try {
        return own ? await apart(s, (x) => go(Object.assign(x, { name: as, args: given, posix: typed !== 'zsh', strict: false, functions: new Map(), aliases: new Map(), hidden: [] }))) : await go(s);
      } finally {
        r.depth--;
      }
    },
    pause: async (ms) => {
      for (const end = performance.now() + ms; performance.now() < end; ) {
        await new Promise((done) => setTimeout(done, Math.min(50, end - performance.now())));
        if (r.stopped()) throw new Leave('stop');
      }
    },
  };
  try {
    if (typed.includes('/')) {
      const text = readFile(c, resolve(s.cwd, typed));
      const by = /^#!.*?\b(python3?|node|bash|zsh|sh)\b/.exec(text)?.[1] ?? (/\.(sh|zsh|bash)$/.test(typed) ? 'sh' : null);
      if (!by) throw new Fail(`permission denied. Start the file with #!/bin/sh, #!/usr/bin/env python3 or #!/usr/bin/env node`);
      return await call([by, typed, ...args], s, r, io);
    }
    const cmd = find(typed);
    if (!cmd) {
      io.err(ELSEWHERE.includes(typed) ? `${s.name}: ${typed} needs a real computer and does not run in the browser\n` : `${s.name}: command not found: ${typed}\n`);
      return 127;
    }
    if (args[0] === '--help' && !['echo', 'printf', 'test', '['].includes(name)) {
      c.out(`usage: ${cmd.use}\n${cmd.about}\n`);
      return 0;
    }
    return (await cmd.run(c)) ?? 0;
  } catch (e) {
    return problem(e, name, io);
  }
}

/** `calm` is set where a failure is expected, so set -e lets it pass. */
async function exec(n: Node, s: Session, r: Run, io: Io, calm = false): Promise<number> {
  const go = (to: Io) => shape(n, s, r, to, calm);
  try {
    s.status = n.k === 'command' || !n.redirects ? await go(io) : await redirected(n.redirects, s, r, io, go);
  } catch (e) {
    s.status = problem(e, s.name, io);
  }
  return s.status;
}

/** Runs one turn of a loop. False means the loop is over. */
async function turn(body: Node, s: Session, r: Run, io: Io, calm: boolean): Promise<boolean> {
  await breathe(r);
  try {
    await exec(body, s, r, io, calm);
    return true;
  } catch (e) {
    if (!(e instanceof Leave) || (e.how !== 'break' && e.how !== 'continue')) throw e;
    if (e.n > 1) throw new Leave(e.how, e.n - 1);
    s.status = 0;
    return e.how === 'continue';
  }
}

async function shape(n: Node, s: Session, r: Run, io: Io, calm: boolean): Promise<number> {
  const v = vars(s, r, io);
  switch (n.k) {
    case 'command': return command(n, s, r, io, new Set());
    case 'list': {
      let status = 0;
      let after = ';';
      for (const { node, op } of n.items) {
        const run = !(after === '&&' && status) && !(after === '||' && !status);
        after = op;
        if (!run) continue;
        status = await exec(node, s, r, io, calm || op !== ';');
        if (status && s.strict && !calm && op === ';') throw new Leave('exit', status);
      }
      return status;
    }
    case 'pipe': {
      let from = io.in;
      for (const stage of n.stages.slice(0, -1)) {
        const { text } = await capture(s, { ...io, in: from }, (own, io2) => exec(stage, own, r, io2, true));
        from = { text, tty: false };
      }
      // As in zsh, the last part runs in this shell: echo hi | read x
      const status = await exec(n.stages.at(-1)!, s, r, { ...io, in: from }, calm || n.not);
      return n.not ? +!status : status;
    }
    case 'if':
      for (const { test: t, body } of n.arms) if (!(await exec(t, s, r, io, true))) return exec(body, s, r, io, calm);
      return n.other ? exec(n.other, s, r, io, calm) : 0;
    case 'while': {
      let status = 0;
      for (;;) {
        await breathe(r);
        if (!(await exec(n.test, s, r, io, true)) === n.until) return status;
        const more = await turn(n.body, s, r, io, calm);
        status = s.status;
        if (!more) return status;
      }
    }
    case 'for': {
      let status = 0;
      for (const w of n.words ? await fields(n.words, s, r, io) : [...s.args]) {
        s.env.set(n.name, w);
        const more = await turn(n.body, s, r, io, calm);
        status = s.status;
        if (!more) break;
      }
      return status;
    }
    case 'count': {
      const sum = async (t: string) => math(await inside(t, v), v);
      let status = 0;
      for (await sum(n.parts[0]); !n.parts[1].trim() || (await sum(n.parts[1])); await sum(n.parts[2])) {
        const more = await turn(n.body, s, r, io, calm);
        status = s.status;
        if (!more) break;
      }
      return status;
    }
    case 'case': {
      const word = await plain(n.word, v);
      for (const { patterns, body } of n.arms)
        for (const p of patterns) if (regex((await expand(p, v, false))[0].pattern, false).test(word)) return exec(body, s, r, io, calm);
      return 0;
    }
    case 'group': return exec(n.body, s, r, io, calm);
    case 'subshell': return apart(s, (own) => exec(n.body, own, r, io, calm));
    case 'function': return s.functions.set(n.name, n.body), 0;
    case 'math': return math(await inside(n.text, v), v) ? 0 : 1;
    case 'test': {
      const items = [];
      for (const { raw, op } of n.items) items.push(op ? { text: raw, pattern: '', op } : (await expand(raw, v, false))[0]);
      return check(items, look({ s, h: r.h }), true) ? 0 : 1;
    }
  }
}

async function command(n: Node & { k: 'command' }, s: Session, r: Run, io: Io, used: Set<string>): Promise<number> {
  await breathe(r);
  try {
    const alias = n.words.length && !used.has(n.words[0]) ? s.aliases.get(n.words[0]) : undefined;
    if (alias !== undefined) {
      used.add(n.words[0]);
      const tree = parse([...n.assigns, alias, ...n.words.slice(1)].join(' '));
      return redirected(n.redirects ?? [], s, r, io, async (to) => {
        // ls='ls -F' must not look itself up again.
        const only = tree.k === 'list' && tree.items.length === 1 ? tree.items[0].node : null;
        return only?.k === 'command' ? command(only, s, r, to, used) : exec(tree, s, r, to);
      });
    }
    const v = vars(s, r, io);
    const before = s.status;
    s.status = 0;
    const assigns: [string, string][] = [];
    if (!n.words.length) {
      for (const a of n.assigns) s.env.set(...(await assignment(a, v)));
      const status = s.status; // A=$(false) fails
      return (await redirected(n.redirects ?? [], s, r, io, async () => 0)) || status;
    }
    s.status = before;
    for (const a of n.assigns) assigns.push(await assignment(a, v));
    // export A=$(...) keeps its value whole, as an assignment does.
    const whole = /^(export|local|typeset|declare|alias)$/.test(n.words[0]);
    const words: string[] = [];
    for (const w of n.words) {
      if (whole && ASSIGN.test(w)) words.push((await assignment(w, { ...v, get: v.get })).join('='));
      else words.push(...(await fields([w], s, r, io, INSIDE.test(n.words[0]) || s.functions.has(n.words[0]))));
    }
    if (!words.length) return redirected(n.redirects ?? [], s, r, io, async () => 0);
    // A=1 command: A is set only while it runs.
    const old = assigns.map(([k]) => [k, s.env.get(k)] as const);
    for (const [k, x] of assigns) s.env.set(k, x);
    try {
      return await redirected(n.redirects ?? [], s, r, io, (to) => call(words, s, r, to));
    } finally {
      for (const [k, x] of old.reverse()) x === undefined ? s.env.delete(k) : s.env.set(k, x);
    }
  } catch (e) {
    return problem(e, s.name, io);
  }
}

/** Runs what was typed. Returns it whole, with any lines added after a for> prompt. */
export async function runLine(typed: string, s: Session, h: Host, out: Say, stopped = () => false): Promise<string> {
  const io: Io = { in: { text: '', tty: true }, out: (t) => out(t), err: (t) => out(t, true) };
  let line = typed;
  let tree: Node | undefined;
  while (!tree) {
    try {
      tree = parse(line);
    } catch (e) {
      const more = e instanceof Incomplete ? await h.read(`${e.hint}> `) : null;
      if (stopped()) return line;
      if (more === null) {
        out(`zsh: ${(e as Error).message}\n`, true);
        s.status = 1;
        return line;
      }
      line += `\n${more}`;
    }
  }
  try {
    await exec(tree, s, { h, stopped, since: performance.now(), said: 0, depth: 0 }, io);
  } catch (e) {
    if (!(e instanceof Leave) || e.how === 'abort') s.status = 1;
    else if (e.how === 'exit') (s.status = e.n), h.exit();
    else if (e.how === 'break' || e.how === 'continue') out(`${e.how}: not in a loop\n`, true), (s.status = 1);
  }
  return line;
}

/** Tab completion: the new line, and the choices when there are several. */
export function complete(line: string, s: Session, d: Disk): { line: string; choices: string[] } {
  const word = /(?:[^\s\\|;&<>()]|\\.)*$/.exec(line)![0];
  const before = line.slice(0, line.length - word.length);
  const plain = word.replace(/\\(.)/g, '$1');
  let options: { text: string; show: string; dir: boolean }[];
  if (/^\$\{?\w*$/.test(word)) {
    const lead = /^\$\{?/.exec(word)![0];
    options = [...s.env.keys(), 'HOME', 'PWD'].map((n) => ({ text: lead + n, show: n, dir: false }));
    const hits = options.filter((o) => o.text.startsWith(word));
    if (hits.length === 1) return { line: before + hits[0].text + (lead.length > 1 ? '}' : ''), choices: [] };
    return { line, choices: hits.map((o) => o.show).sort() };
  }
  if (/(^|[|;&(]|(^|[\s;])(do|then|else|if|elif|while|until|xargs|!))\s*$/.test(before) && !plain.includes('/')) {
    options = [...new Set([...Object.keys(commands), ...Object.keys(aliases).filter((a) => /\w/.test(a)), ...s.aliases.keys(), ...s.functions.keys()])].map((n) => ({ text: n, show: n, dir: false }));
  } else {
    const cut = plain.lastIndexOf('/') + 1;
    const lead = plain.slice(0, cut);
    try {
      options = d.list(resolve(s.cwd, lead || '.')).filter((e) => !/(^|\s)cd$/.test(before.trim()) || e.dir).map((e) => ({ text: lead + e.name, show: e.name + (e.dir ? '/' : ''), dir: e.dir }));
    } catch {
      options = [];
    }
  }
  const hits = options.filter((o) => o.text.startsWith(plain));
  if (!hits.length) return { line, choices: [] };
  let same = hits[0].text;
  for (const o of hits) while (!o.text.startsWith(same)) same = same.slice(0, -1);
  const written = same.replace(/([\s'"\\$*?|;&<>#()[\]{}`])/g, '\\$1');
  if (hits.length === 1) return { line: before + written + (hits[0].dir ? '/' : ' '), choices: [] };
  return { line: before + written, choices: same === plain ? hits.map((o) => o.show).sort() : [] };
}
