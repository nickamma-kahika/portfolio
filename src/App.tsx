import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { credit, files, mentions, person, type FileId } from './content';
import { Code } from './Code';
import { base, site } from './disk';
import { Palette, type Choice } from './Palette';
import { fileHref, pageHref, parseRoute, titleOf, type Route } from './routes';
import { source } from './source';
import { Terminal, type TerminalHandle } from './Terminal';
import { useFiles, type FileStore } from './useFiles';
import { views } from './Views';

// The editor is most of the site's script, so it loads when it is first needed.
const loadEditor = () => import('./Editor');
const Editor = lazy(loadEditor);

type Row = { path: string; dir: boolean; depth: number; href?: string; label: string; short: string; id?: FileId };
/** The pages in their set order, with the visitor's folders and files after them. */
function rows(disk: FileStore['disk']): Row[] {
  const out: Row[] = [];
  const walk = (dir: string, depth: number) => {
    const entries = disk.list(dir).filter((e) => !e.name.startsWith('.'));
    const order = [...site.keys()];
    // A page sorts by its place in the list; a folder by the first page inside it.
    const rank = (e: { path: string; dir: boolean }) => {
      const i = order.findIndex((p) => p === e.path || (e.dir && p.startsWith(`${e.path}/`)));
      return i < 0 ? order.length + (e.dir ? 0 : 1) : i;
    };
    for (const e of entries.sort((a, b) => rank(a) - rank(b))) {
      const id = site.get(e.path);
      out.push({ ...e, depth, href: e.dir ? undefined : id ? pageHref(id) : fileHref(e.path), id, label: files.find((f) => f.id === id)?.label ?? e.name, short: files.find((f) => f.id === id)?.short ?? '' });
      if (e.dir) walk(e.path, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

export type Theme = 'light' | 'dark';
const browser = typeof window !== 'undefined';
const currentTheme = (): Theme =>
  !browser ? 'light' : (document.documentElement.dataset.theme as Theme | undefined) ??
  (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

/** The command that runs a file, for the kinds this site can run. */
const runner = (path: string) => {
  const tool = /\.py$/.test(path) ? 'python3' : /\.c?js$/.test(path) ? 'node' : /\.(sh|zsh|bash)$/.test(path) ? 'sh' : null;
  return tool && `${tool} ~/${path.replace(/([^\w./-])/g, '\\$1')}`;
};

export function App({ start }: { start?: string }) {
  const [route, setRoute] = useState<Route>(() => parseRoute(start ?? location.pathname));
  // The second view: Source for the site's pages, Edit for added files.
  const [second, setSecond] = useState(false);
  const [moved, setMoved] = useState(false);
  const [search, setSearch] = useState(false);
  const store = useFiles();
  const [theme, setThemeState] = useState<Theme>(currentTheme);
  const [terminal, setTerminal] = useState(() => browser && matchMedia('(min-width: 1000px) and (min-height: 760px)').matches);
  const main = useRef<HTMLElement>(null);
  const shell = useRef<TerminalHandle>(null);
  const scrolls = useRef(new Map<string, number>());
  const restore = useRef(0);
  const here = useRef(start ?? (browser ? location.pathname : '/'));

  const page = route.kind === 'page' ? files.find((f) => f.id === route.id)! : undefined;
  const path = page ? `${page.folder ? `${page.folder}/` : ''}${page.name}` : route.kind === 'file' ? route.path : 'not found';
  const name = base(path);
  const View = page ? views[page.id] : () => null;
  const added = route.kind === 'file' ? store.disk.text(route.path) : undefined;
  const command = runner(path);
  const at = page ? pageHref(page.id) : route.kind === 'file' ? fileHref(route.path) : '';

  /** On a very short screen the whole page scrolls, so the bars can move away. */
  const scroller = () => (main.current && getComputedStyle(main.current).overflowY === 'visible' ? document.scrollingElement : main.current);
  const show = (pathname: string, edit = false, scroll = 0) => {
    scrolls.current.set(here.current, scroller()?.scrollTop ?? 0);
    here.current = pathname;
    restore.current = scroll;
    setMoved(true);
    setRoute(parseRoute(pathname));
    setSecond(edit);
  };
  const go = (href: string, edit = false) => {
    if (href !== location.pathname) history.pushState(null, '', href);
    show(href, edit);
  };
  const latest = useRef(show);
  latest.current = show;

  useEffect(() => {
    const back = () => latest.current(location.pathname, false, scrolls.current.get(location.pathname));
    const keys = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearch((s) => !s);
      }
    };
    addEventListener('popstate', back);
    addEventListener('keydown', keys);
    return () => {
      removeEventListener('popstate', back);
      removeEventListener('keydown', keys);
    };
  }, []);

  useEffect(() => {
    document.title = titleOf(route);
    // Sideways only: the strip of files on a phone.
    const current = document.querySelector<HTMLElement>('.tree [aria-current]');
    const strip = current?.closest('.tree');
    if (current && strip) strip.scrollLeft = current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2;
    if (!moved) return;
    scroller()?.scrollTo(0, restore.current);
    // Someone typing in the terminal keeps their place there.
    if (!document.activeElement?.closest('.terminal, .write')) {
      // The page takes focus for keyboard users; the frame waits until they use a key.
      const quiet: FocusOptions & { focusVisible?: boolean } = { preventScroll: true, focusVisible: false };
      main.current?.focus(quiet);
    }
  }, [route, moved]);

  /** Plain links stay plain links; this saves the reload. */
  const follow = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target || a.hasAttribute('download') || !a.getAttribute('href')?.startsWith('/')) return;
    e.preventDefault();
    go(a.pathname);
  };
  const openFile = (p: string, edit: boolean) => {
    const id = site.get(p);
    go(id ? pageHref(id) : fileHref(p), edit);
  };

  const setTheme = (t: Theme) => {
    document.documentElement.dataset.theme = t;
    setThemeState(t);
    try {
      localStorage.setItem('theme', t);
    } catch {}
  };

  const choices = (): Choice[] => [
    ...rows(store.disk).filter((r) => r.href).map((r) => ({ label: r.label, hint: r.path, words: r.id && mentions[r.id], go: () => go(r.href!) })),
    { label: 'Email Lakshay', hint: person.email, words: 'contact hire message', go: () => void (location.href = `mailto:${person.email}`) },
    { label: 'Download resume', hint: 'PDF', words: 'cv curriculum vitae', go: () => Object.assign(document.createElement('a'), { href: person.resume, download: '' }).click() },
    { label: 'LinkedIn', hint: 'opens in a new tab', go: () => void window.open(person.linkedin, '_blank', 'noopener') },
    { label: 'GitHub', hint: 'opens in a new tab', go: () => void window.open(person.github, '_blank', 'noopener') },
    { label: theme === 'dark' ? 'Light theme' : 'Dark theme', hint: 'change the colours', go: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { label: terminal ? 'Hide terminal' : 'Show terminal', hint: 'run commands, Python and JavaScript', go: () => setTerminal(!terminal) },
  ];

  return (
    <div className="app" data-moved={moved || undefined} onClick={follow}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>
        Skip to content
      </a>
      <header className="top">
        <a className="mark" href="/">{person.name}</a>
        <button type="button" className="quiet" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? 'Light' : 'Dark'}<span className="sr"> theme</span>
        </button>
        <button type="button" className="quiet find" aria-keyshortcuts="Meta+K Control+K" onClick={() => setSearch(true)}>Search <kbd aria-hidden="true">{browser && /Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></button>
        <a className="button" href={person.resume} download>Resume</a>
      </header>

      <nav className="tree" aria-label="Files">
        <ul>
          {rows(store.disk).map((r) => (
            <li key={r.path + r.dir} className={r.dir ? 'dir' : ''} style={{ '--depth': r.depth } as React.CSSProperties}>
              {r.href ? (
                <a href={r.href} aria-current={r.href === at ? 'page' : undefined} title={r.path}>
                  <span className="fname">{base(r.path)}</span>
                  <span className="flabel">{r.short || r.label}</span>
                </a>
              ) : (
                <span className="folder">{base(r.path)}/</span>
              )}
            </li>
          ))}
        </ul>
      </nav>

      <div className="editor">
        <section className="bar" aria-label="Open file">
          <p className="path">{path}</p>
          {(page || added !== undefined) && (
            <div className="bar-actions">
              {command && (!page || second) && <button type="button" className="play" onClick={() => shell.current?.run(command)}>Run</button>}
              <div className="switch" role="group" aria-label="View">
                <button type="button" aria-pressed={!second} onClick={() => setSecond(false)}>{page ? 'Preview' : 'Read'}</button>
                <button type="button" aria-pressed={second} onClick={() => setSecond(true)}>{page ? 'Source' : 'Edit'}</button>
              </div>
            </div>
          )}
        </section>
        <main id="main" ref={main} tabIndex={0}>
          <div className={second || !page ? 'page page-code' : 'page'} key={`${at}${second}`}>
            {page ? (
              second ? <Code name={name} title={`${page.label}, source`} text={source[page.id]} /> : <View />
            ) : route.kind === 'missing' ? (
              <div>
                <h1>This page does not exist</h1>
                <p className="lead">The address may have changed. <a href="/">Go to the home page</a></p>
              </div>
            ) : added === undefined ? (
              <div>
                <h1>No file called {name}</h1>
                <p className="lead">Files made in the terminal are only visible in the browser they were made in, until they are published. <a href="/">Go to the home page</a></p>
              </div>
            ) : (
              <Suspense fallback={<p className="muted">Opening {name}</p>}>
                <Editor path={path} text={added} readOnly={!second} save={(text) => store.change((d) => d.write(path, text))} latest={() => store.current().text(path)} run={command ? () => shell.current?.run(command) : undefined} />
              </Suspense>
            )}
          </div>
          <p className="credit-end">{credit.text} <a href={credit.href} target="_blank" rel="noreferrer">{credit.name}</a></p>
        </main>
        <Terminal open={terminal} setOpen={setTerminal} setTheme={setTheme} store={store} openFile={openFile} onUse={loadEditor} handle={shell} />
      </div>

      <footer className="status">
        {credit.text} <a href={credit.href} target="_blank" rel="noreferrer">{credit.name}</a>
      </footer>
      {search && <Palette choices={choices()} close={() => setSearch(false)} />}
    </div>
  );
}
