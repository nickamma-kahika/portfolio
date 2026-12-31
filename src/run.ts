// Runs Python and JavaScript typed into the terminal. A worker made from a data:
// address has no origin, so the code cannot see this page, its storage or a
// GitHub token, and terminating the worker stops it at once.
export type Job = {
  lang: 'python' | 'node';
  /** Path of the script from home, or '-c' for inline code. */
  name: string;
  code: string;
  args: string[];
  cwd: string;
  files: [string, string][];
  dirs: string[];
  stdin: string;
  /** Nothing is piped in, so input() may stop and ask. */
  asks: boolean;
};
/** What a program changed on disk: a text file, a new folder (null) or a removal (undefined). */
export type Change = { path: string; text?: string | null; problem?: string };
export type Say = (text: string, error?: boolean) => void;

const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
const LIMIT = 200_000;

const PY_WORKER = `
const say = (text, error) => postMessage({ text, error });
const ask = (prompt) => new Promise((ok) => {
  addEventListener('message', (e) => ok(e.data.line ?? undefined), { once: true });
  postMessage({ ask: prompt });
});
onmessage = async ({ data: job }) => {
  onmessage = null;
  try {
    const { loadPyodide } = await import(${JSON.stringify(PYODIDE + 'pyodide.mjs')});
    const py = await loadPyodide({ indexURL: ${JSON.stringify(PYODIDE)} });
    postMessage({ ready: true });
    const writer = (error) => { const d = new TextDecoder(); return { write: (b) => { say(d.decode(b, { stream: true }), error); return b.length; } }; };
    py.setStdout(writer(false)); py.setStderr(writer(true));
    const input = job.stdin ? job.stdin.replace(/\\n$/, '').split('\\n') : [];
    py.setStdin({ stdin: () => (input.length ? input.shift() : null) });
    const home = '/Users/lakshay/';
    py.FS.mkdirTree(home + job.cwd);
    for (const dir of job.dirs) py.FS.mkdirTree(home + dir);
    for (const [path, text] of job.files) {
      const full = home + path;
      py.FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
      py.FS.writeFile(full, text);
    }
    py.globals.set('_ask', job.asks ? ask : undefined);
    py.globals.set('_job', py.toPy({ name: job.name, code: job.code, args: job.args, cwd: home + job.cwd, dir: home + (job.dir || job.cwd) }));
    const code = await py.runPythonAsync(${JSON.stringify(`
import builtins, os, sys, traceback, types
from pyodide.ffi import can_run_sync, run_sync
def _input(prompt=''):
    sys.stdout.flush(); sys.stderr.flush()
    line = run_sync(_ask(str(prompt)))
    if line is None: raise EOFError('EOF when reading a line')
    return line
if _ask and can_run_sync(): builtins.input = _input
def _main(job):
    os.chdir(job['cwd'])
    sys.argv = [job['name'], *job['args']]
    sys.path.insert(0, job['dir'])
    m = types.ModuleType('__main__')
    m.__dict__['__file__'] = job['name']
    sys.modules['__main__'] = m
    status = 0
    try:
        exec(compile(job['code'], job['name'], 'exec'), m.__dict__)
    except SystemExit as e:
        if isinstance(e.code, str): print(e.code, file=sys.stderr)
        status = 0 if e.code is None else e.code if isinstance(e.code, int) else 1
    except BaseException as e:
        traceback.print_exception(type(e), e, e.__traceback__.tb_next)
        if isinstance(e, EOFError) and _ask and not can_run_sync(): print('Tip: this browser cannot stop to ask, so pipe the answer in, for example: echo 5 | python3 file.py', file=sys.stderr)
        status = 1
    sys.stdout.flush(); sys.stderr.flush()
    return status
_main(_job)
`)});
    // Hand back what the program wrote, so its files are there afterwards.
    const before = new Map(job.files), changes = [], seen = new Set();
    const walk = (dir) => {
      for (const name of py.FS.readdir(home + dir)) {
        if (name === '.' || name === '..' || name === '__pycache__') continue;
        const path = dir + name;
        seen.add(path);
        const { mode } = py.FS.lstat(home + path);
        if (py.FS.isDir(mode)) {
          if (!job.dirs.includes(path)) changes.push({ path, text: null });
          walk(path + '/');
        } else if (py.FS.isFile(mode)) {
          try {
            const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(py.FS.readFile(home + path));
            if (text !== before.get(path)) changes.push({ path, text });
          } catch { changes.push({ path, problem: 'only text files can be kept here' }); }
        }
      }
    };
    walk('');
    for (const path of [...before.keys(), ...job.dirs]) if (!seen.has(path)) changes.push({ path });
    postMessage({ exit: code, changes });
  } catch (e) {
    say('Python could not start: ' + (e && e.message || e) + '\\n', true);
    postMessage({ exit: 1 });
  }
};`;

const JS_WORKER = `
const say = (text, error) => postMessage({ text, error });
const show = (v, deep = 0, seen = []) => {
  if (typeof v === 'string') return deep ? "'" + v + "'" : v;
  if (typeof v === 'function') return '[Function: ' + (v.name || '(anonymous)') + ']';
  if (typeof v === 'bigint') return v + 'n';
  if (v === null || typeof v !== 'object') return Object.is(v, -0) ? '-0' : String(v);
  if (v instanceof Error) return v.stack && v.stack.startsWith(v.name) ? v.stack.split('\\n    at ')[0] : v.name + ': ' + v.message;
  if (seen.includes(v)) return '[Circular]';
  const at = [...seen, v], go = (x) => show(x, deep + 1, at);
  if (v instanceof Date) return v.toISOString();
  if (v instanceof RegExp) return String(v);
  if (v instanceof Promise) return 'Promise {}';
  if (v instanceof Map) return 'Map(' + v.size + ') {' + [...v].map(([k, x]) => ' ' + go(k) + ' => ' + go(x)).join(',') + ' }';
  if (v instanceof Set) return 'Set(' + v.size + ') {' + [...v].map((x) => ' ' + go(x)).join(',') + ' }';
  if (deep > 3) return Array.isArray(v) ? '[Array]' : '[Object]';
  const many = (o, l, r) => { const one = l + ' ' + o.join(', ') + ' ' + r; return !o.length ? l + r : one.length < 76 ? one : l + '\\n' + o.map((x) => '  ' + x.replace(/\\n/g, '\\n  ')).join(',\\n') + '\\n' + r; };
  if (Array.isArray(v)) return many(v.map(go), '[', ']');
  const kind = v.constructor && v.constructor !== Object ? v.constructor.name + ' ' : '';
  return kind + many(Object.entries(v).map(([k, x]) => (/^[\\w$]+$/.test(k) ? k : "'" + k + "'") + ': ' + go(x)), '{', '}');
};
const log = (error) => (...a) => say(a.map((x) => show(x)).join(' ') + '\\n', error);
Object.assign(console, { log: log(false), info: log(false), debug: log(false), error: log(true), warn: log(true) });
class Exit { constructor(c) { this.c = c; } }
const fail = (e) => { if (e instanceof Exit) return postMessage({ exit: e.c }); say('Uncaught ' + show(e) + '\\n', true); postMessage({ exit: 1 }); };
const live = new Set(), later = setTimeout, stop = clearTimeout, every = setInterval;
let open = 0;
const done = () => later(() => { if (!live.size && !open) postMessage({ exit: 0 }); }, 20);
self.setTimeout = (f, ms, ...a) => { const id = later(() => { live.delete(id); try { f(...a); } catch (e) { fail(e); } done(); }, ms); live.add(id); return id; };
self.setInterval = (f, ms, ...a) => { const id = every(() => { try { f(...a); } catch (e) { fail(e); } }, ms); live.add(id); return id; };
self.clearTimeout = self.clearInterval = (id) => { stop(id); live.delete(id); done(); };
const get = self.fetch;
self.fetch = (...a) => { open++; return get(...a).finally(() => { open--; done(); }); };
addEventListener('unhandledrejection', (e) => { e.preventDefault(); fail(e.reason); });
onmessage = ({ data: job }) => {
  postMessage({ ready: true });
  const files = new Map(job.files), cache = {};
  self.process = { argv: ['node', job.name, ...job.args], env: {}, platform: 'browser', cwd: () => '/Users/lakshay/' + job.cwd, exit: (c = 0) => { throw new Exit(c); }, stdout: { write: (t) => say(String(t), false) }, stderr: { write: (t) => say(String(t), true) } };
  self.global = self;
  const load = (path, code) => {
    const module = { exports: {} };
    cache[path] = module;
    const dir = path.split('/').slice(0, -1);
    const require = (want) => {
      if (!want.startsWith('.')) throw new Error("Cannot find module '" + want + "'. Only your own files can be loaded here, for example: require('./" + want + "')");
      const to = [...dir];
      for (const s of want.split('/')) if (s === '..') to.pop(); else if (s !== '.') to.push(s);
      const hit = [to.join('/'), to.join('/') + '.js', to.join('/') + '.json', to.join('/') + '/index.js'].find((p) => files.has(p));
      if (!hit) throw new Error("Cannot find module '" + want + "'");
      if (cache[hit]) return cache[hit].exports;
      return hit.endsWith('.json') ? JSON.parse(files.get(hit)) : load(hit, files.get(hit));
    };
    new Function('module', 'exports', 'require', '__filename', '__dirname', code + '\\n//# sourceURL=' + path)(module, module.exports, require, path, dir.join('/'));
    return module.exports;
  };
  try {
    if (/^\\s*(import\\s[^(]|export\\s)/m.test(job.code)) throw new SyntaxError('import and export are not supported here. Use require() and module.exports');
    load(job.path, job.code);
  } catch (e) { return fail(e); }
  done();
};`;

/** Starts a job. stop() ends it like Ctrl+C. */
export function run(job: Job, say: Say, ready: () => void, ask: (prompt: string) => Promise<string | null>, keep: (changes: Change[]) => void): { done: Promise<number>; stop: () => void } {
  const source = `(() => {${job.lang === 'python' ? PY_WORKER : JS_WORKER}\n})()`;
  const worker = new Worker(`data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`, { type: 'module' });
  let finish: (code: number) => void = () => {};
  let size = 0;
  const done = new Promise<number>((resolve) => {
    finish = (code) => {
      worker.onmessage = worker.onerror = null;
      worker.terminate();
      resolve(code);
    };
  });
  worker.onerror = (e) => {
    say(`${e.message || 'The code runner failed to start'}\n`, true);
    finish(1);
  };
  worker.onmessage = (e: MessageEvent<{ text?: string; error?: boolean; ready?: boolean; exit?: number; ask?: string; changes?: Change[] }>) => {
    const m = e.data;
    if (m.ready) ready();
    if (typeof m.text === 'string') {
      size += m.text.length;
      if (size > LIMIT) {
        say('\nStopped: too much output.\n', true);
        return finish(1);
      }
      say(m.text, m.error);
    }
    if (typeof m.ask === 'string') void ask(m.ask).then((line) => worker.postMessage({ line }));
    if (m.changes) keep(m.changes);
    if (typeof m.exit === 'number') finish(m.exit);
  };
  const path = job.name === '-c' && job.cwd ? `${job.cwd}/-c` : job.name;
  worker.postMessage({ ...job, path, dir: path.split('/').slice(0, -1).join('/') });
  return { done, stop: () => finish(130) };
}
