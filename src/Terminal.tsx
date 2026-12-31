import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { repo } from './content';
import { GitHubError, publish, unpublish } from './publish';
import { run, type Change, type Job } from './run';
import { complete, newSession, prompt, runLine, type Host } from './shell';
import type { Theme } from './App';
import type { FileStore } from './useFiles';

type Line = { kind: 'in' | 'out' | 'err'; text: string; prompt?: string };
type Question = { text: string; secret: boolean; answer: (a: string | null) => void };
const KEEP = 1500;
const HISTORY = 'history';
export type TerminalHandle = { run: (line: string) => void };

function saved(): string[] {
  try {
    const h: unknown = JSON.parse(localStorage.getItem(HISTORY) ?? '[]');
    return Array.isArray(h) ? h.filter((l) => typeof l === 'string') : [];
  } catch {
    return [];
  }
}

type Props = {
  open: boolean;
  setOpen: (o: boolean) => void;
  setTheme: (t: Theme) => void;
  store: FileStore;
  openFile: (path: string, edit: boolean) => void;
  /** Called when someone starts using the terminal, to fetch the editor early. */
  onUse: () => void;
  handle: Ref<TerminalHandle>;
};

export function Terminal({ open, setOpen, setTheme, store, openFile, onUse, handle }: Props) {
  const [lines, setLines] = useState<Line[]>([{ kind: 'out', text: 'Type help to see the commands. Try: nano hello.py, then python3 hello.py\n' }]);
  const [value, setValue] = useState('');
  const [at, setAt] = useState(() => saved().length);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [start] = useState(() => ({ ...newSession(), history: saved() }));
  const session = useRef(start);
  const token = useRef<string | null>(null);
  const job = useRef<{ stopped: boolean; stop?: () => void } | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  // Braces matter: scrollTo returns a promise in new browsers, and React would
  // take a returned value for a cleanup function.
  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight);
  }, [lines, open, busy, question, value]);

  // A question needs an answer typed here, even when the Run button started the
  // program. After a hidden token the box is a new one, so it needs the cursor again.
  const secret = useRef(false);
  useEffect(() => {
    if (question || secret.current) input.current?.focus({ preventScroll: true });
    secret.current = question?.secret ?? false;
  }, [question]);

  const add = (l: Line) =>
    setLines((all) => {
      const last = all.at(-1);
      // Programs print in pieces; keep one line together.
      if (last && last.kind === l.kind && l.kind !== 'in' && !last.text.endsWith('\n')) return [...all.slice(0, -1), { ...last, text: last.text + l.text }];
      return [...all, l].slice(-KEEP);
    });
  const say = (text: string, error = false) => text && add({ kind: error ? 'err' : 'out', text });

  const ask = (text: string, secret = false) =>
    new Promise<string | null>((resolve) =>
      setQuestion({ text, secret, answer: (a) => { setQuestion(null); resolve(a); } }),
    );

  const host: Host = {
    current: store.current,
    change: store.change,
    open: openFile,
    openUrl: (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
    clear: () => setLines([]),
    read: (text) => ask(text),
    exit: () => setOpen(false),
    theme: setTheme,
    download: (name, text) => {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      Object.assign(document.createElement('a'), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    async run(lang, name, code, args, cwd, stdin, out) {
      const d = store.current();
      const dirs = d.all().filter((e) => e.dir).map((e) => e.path);
      const files = d.all().filter((e) => !e.dir).map((e): [string, string] => [e.path, d.text(e.path)!]);
      const wait = setTimeout(() => lang === 'python' && say('Starting Python...\n'), 400);
      const keep = (changes: Change[]) => {
        for (const c of changes) {
          try {
            if (c.problem) throw new Error(c.problem);
            store.change((x) => {
              if (c.text === undefined) x.remove(c.path);
              else if (c.text !== null) x.write(c.path, c.text);
              else if (!x.isDir(c.path)) x.mkdir(c.path);
            });
          } catch (e) {
            say(`${c.path}: not saved. ${(e as Error).message}\n`, true);
          }
        }
      };
      const j = run({ lang, name, code, args, cwd, stdin: stdin ?? '', asks: stdin === null, files, dirs } satisfies Job, out, () => clearTimeout(wait), ask, keep);
      if (job.current) job.current.stop = j.stop;
      const status = await j.done;
      clearTimeout(wait);
      return status;
    },
    async publish(paths, remove, out) {
      const what = paths.length === 1 ? paths[0] : `${paths.length} files (${paths.join(', ')})`;
      const question = remove ? `Take ${what} off the live site? [y/N] ` : `Publish ${what} to ${repo.name}, where anyone can read it? [y/N] `;
      if (!/^y(es)?$/i.test((await ask(question)) ?? '')) return out('Nothing changed.\n'), 1;
      if (!token.current) {
        out(`This needs a GitHub token for ${repo.name} with Contents: read and write.\nMake one at https://github.com/settings/personal-access-tokens/new\nIt is kept only until you close or reload this page.\n`);
        token.current = (await ask('Token (hidden): ', true))?.trim() || null;
        if (!token.current) return out('No token given. Nothing changed.\n', true), 1;
      }
      for (const p of paths) {
        if (job.current?.stopped) return 130;
        try {
          if (remove) await unpublish(token.current, p);
          else await publish(token.current, p, store.current().text(p)!);
          out(`${remove ? 'Removed' : 'Published'} ${p}\n`);
        } catch (e) {
          if (e instanceof GitHubError && e.badToken) token.current = null;
          out(`${p}: ${(e as Error).message}\n`, true);
          return 1;
        }
      }
      out('Saved to GitHub. Visitors see the change once the site has rebuilt.\n');
      return 0;
    },
    forgetToken: () => {
      const had = token.current !== null;
      token.current = null;
      return had;
    },
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await enter();
  }
  async function enter() {
    if (question) {
      const secret = question.secret;
      add({ kind: 'in', prompt: question.text.trimEnd(), text: secret ? '' : value });
      setValue('');
      return question.answer(value);
    }
    const line = value;
    setValue('');
    await exec(line);
  }

  async function exec(typed: string) {
    if (busy) return;
    const s = session.current;
    let line = typed.trim();
    add({ kind: 'in', prompt: prompt(s), text: typed });
    if (!line) return;
    if (line.includes('!!')) {
      const last = s.history.at(-1);
      if (!last) return say('zsh: no such event\n', true);
      line = line.replaceAll('!!', last);
      say(`${line}\n`);
    }
    const past = s.history.push(line) - 1;
    const keep = () => {
      try {
        localStorage.setItem(HISTORY, JSON.stringify(s.history.slice(-200)));
      } catch {}
    };
    keep();
    setAt(s.history.length);
    const mine = { stopped: false };
    job.current = mine;
    setBusy(true);
    const whole = await runLine(line, s, host, (t, err) => { if (!mine.stopped) say(t, err); }, () => mine.stopped);
    if (whole !== line) {
      s.history[past] = whole; // with the lines added at a for> prompt
      keep();
    }
    // After Ctrl+C the terminal has already moved on.
    if (job.current === mine) {
      job.current = null;
      setBusy(false);
    }
  }

  useImperativeHandle(handle, () => ({
    run: (line) => {
      setOpen(true);
      void exec(line);
    },
  }));

  function interrupt() {
    add({ kind: 'in', prompt: question ? question.text.trimEnd() : busy ? '' : prompt(session.current), text: `${question?.secret ? '' : value}^C` });
    setValue('');
    const j = job.current;
    if (j) {
      j.stopped = true;
      j.stop?.();
      session.current.status = 130;
    }
    question?.answer(null);
    job.current = null;
    setBusy(false);
  }

  function keys(e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const s = session.current;
    const box = e.currentTarget;
    const picked = box.selectionStart !== box.selectionEnd;
    if (e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'c' && !picked) interrupt();
      else if (e.key === 'd' && question && !value) question.answer(null);
      else if (e.key === 'l') setLines([]);
      else if (e.key === 'u') setValue('');
      else if (e.key === 'w') setValue(value.replace(/\S+\s*$/, ''));
      else return;
      return e.preventDefault();
    }
    if (e.metaKey && e.key === 'k') {
      e.preventDefault();
      e.stopPropagation(); // elsewhere on the page this opens search
      return setLines([]);
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      return void enter();
    }
    if (question || busy) return;
    if (e.key === 'Tab' && !e.shiftKey && value.trim()) {
      e.preventDefault();
      const c = complete(value, s, store.current());
      setValue(c.line);
      if (c.choices.length) {
        add({ kind: 'in', prompt: prompt(s), text: value });
        say(`${c.choices.join('  ')}\n`);
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // Inside a command of several lines, the arrows move between its lines first.
      const up = e.key === 'ArrowUp';
      if ((up ? value.slice(0, box.selectionStart ?? 0) : value.slice(box.selectionEnd ?? 0)).includes('\n')) return;
      e.preventDefault();
      const next = Math.min(s.history.length, Math.max(0, at + (up ? -1 : 1)));
      setAt(next);
      setValue(s.history[next] ?? '');
    }
  }

  // The top edge drags, or moves with the arrow keys.
  const limit = (px: number) => Math.round(Math.min(innerHeight * 0.75, Math.max(92, px)));
  function drag(e: React.PointerEvent<HTMLDivElement>) {
    if (!log.current) return;
    e.preventDefault();
    const from = e.clientY + log.current.offsetHeight;
    const edge = e.currentTarget;
    edge.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => setHeight(limit(from - m.clientY));
    edge.addEventListener('pointermove', move);
    edge.addEventListener('lostpointercapture', () => edge.removeEventListener('pointermove', move), { once: true });
  }

  const label = question ? question.text : busy ? '' : prompt(session.current);
  const field = {
    id: 'cmd', ref: input, value, onKeyDown: keys, readOnly: busy && !question,
    autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'none', spellCheck: false,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      // Some phone keyboards send no Enter key, only the new line it makes.
      if ((e.nativeEvent as InputEvent).inputType === 'insertLineBreak') return void enter();
      setValue(e.target.value);
    },
  };
  return (
    <section className="terminal" aria-label="Terminal">
      {open && (
        <div
          className="edge" role="separator" aria-orientation="horizontal" aria-label="Terminal height" tabIndex={0}
          aria-valuemin={92} aria-valuemax={1000} aria-valuenow={height ?? 200} aria-valuetext={height ? `${height} pixels` : 'Automatic'}
          onPointerDown={drag}
          onDoubleClick={() => setHeight(null)}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowUp' ? 40 : e.key === 'ArrowDown' ? -40 : 0;
            if (!by) return;
            e.preventDefault();
            setHeight(limit((log.current?.offsetHeight ?? 200) + by));
          }}
        />
      )}
      <div className="terminal-bar">
        <button type="button" className="terminal-toggle" aria-expanded={open} aria-controls="terminal-body" onClick={() => setOpen(!open)}>
          Terminal <span>{open ? 'Hide' : 'Show'}</span>
        </button>
        {busy && <button type="button" className="quiet" onClick={() => { interrupt(); input.current?.focus(); }}>Stop</button>}
      </div>
      <div
        id="terminal-body"
        hidden={!open}
        className="screen"
        ref={log}
        style={height ? { height, maxHeight: 'none' } : undefined}
        tabIndex={0}
        role="group"
        aria-label="Terminal screen"
        onFocus={onUse}
        onClick={(e) => {
          // Like any terminal: click anywhere to type, unless text is being selected.
          if (!getSelection()?.toString() && !(e.target as HTMLElement).closest('input')) input.current?.focus({ preventScroll: true });
        }}
      >
        <div role="log" aria-label="Terminal output">
          {lines.map((l, i) => (
            <pre key={i} className={l.kind}>
              {l.kind === 'in' ? <><span className="prompt">{l.prompt} </span>{l.text}</> : l.text.replace(/\n$/, '') || ' '}
            </pre>
          ))}
        </div>
        <form onSubmit={submit}>
          <label htmlFor="cmd" className="prompt">{label.trim() ? label : <><span className="sr">{question ? 'Input' : 'Running'}</span>{label}</>}</label>
          {question?.secret ? <input {...field} type="password" /> : <textarea {...field} rows={value.split('\n').length} enterKeyHint="go" />}
        </form>
      </div>
    </section>
  );
}
