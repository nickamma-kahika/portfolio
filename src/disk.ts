import { files as builtIn } from './content';
import { source } from './source';

// The terminal's file system. Paths are relative to the home folder: 'src/app.js'.
// Three layers: the site's own pages (read only), files published with the site,
// and files this visitor made, which are kept in their browser.
export type Own = { files: Map<string, string>; dirs: Set<string> };
export type Entry = { name: string; path: string; dir: boolean };

export const MAX = 200_000;
export const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const parent = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const join = (a: string, b: string) => (a ? `${a}/${b}` : b);

export const site = new Map(builtIn.map((f) => [join(f.folder ?? '', f.name), f.id]));

export const validPath = (p: string) =>
  p.split('/').every((s) => s !== '' && s !== '.' && s !== '..' && s.length <= 100 && !/[\0-\x1f\\]/.test(s));

export class Disk {
  constructor(
    readonly published: ReadonlyMap<string, string>,
    readonly own: Own,
  ) {}

  text(p: string): string | undefined {
    const id = site.get(p);
    return id ? source[id] : (this.own.files.get(p) ?? this.published.get(p));
  }
  /** Every file and folder, sorted. */
  all(): Entry[] {
    const paths = new Set([...site.keys(), ...this.published.keys(), ...this.own.files.keys()]);
    const dirs = new Set(this.own.dirs);
    for (const p of [...paths, ...dirs]) for (let d = parent(p); d; d = parent(d)) dirs.add(d);
    return [...[...dirs].map((p) => ({ p, dir: true })), ...[...paths].map((p) => ({ p, dir: false }))]
      .map(({ p, dir }) => ({ name: base(p), path: p, dir }))
      .sort((a, b) => (a.path < b.path ? -1 : 1));
  }
  isDir(p: string) {
    return p === '' || this.own.dirs.has(p) || [site, this.published, this.own.files].some((m) => [...m.keys()].some((k) => k.startsWith(`${p}/`))) || [...this.own.dirs].some((d) => d.startsWith(`${p}/`));
  }
  list(dir: string) {
    return this.all().filter((e) => parent(e.path) === dir && e.path !== '');
  }
  under(dir: string) {
    return this.all().filter((e) => dir === '' || e.path.startsWith(`${dir}/`));
  }

  /** Why this path cannot be written, or null. */
  blocked(p: string): string | null {
    if (site.has(p)) return 'Read-only file (part of the site)';
    if (!validPath(p)) return 'Invalid name';
    if (this.isDir(p)) return 'Is a directory';
    if (!this.isDir(parent(p))) return 'No such file or directory';
    return null;
  }
  write(p: string, text: string) {
    const why = this.blocked(p) ?? (text.length > MAX ? 'File too large (the limit is 200,000 characters)' : null);
    if (why) throw new Error(why);
    this.own.files.set(p, text);
    // The folder outlives the file, as on any computer.
    if (parent(p)) this.own.dirs.add(parent(p));
  }
  mkdir(p: string) {
    if (!validPath(p)) throw new Error('Invalid name');
    if (this.text(p) !== undefined || this.isDir(p)) throw new Error('File exists');
    if (!this.isDir(parent(p))) throw new Error('No such file or directory');
    this.own.dirs.add(p);
  }
  /** Removes a file or a whole folder of the visitor's own. */
  remove(p: string) {
    const inside = this.isDir(p) ? this.under(p) : [{ path: p, dir: false }];
    for (const e of inside) {
      if (e.dir) continue;
      if (site.has(e.path)) throw new Error('Read-only file (part of the site)');
      if (this.published.has(e.path) && !this.own.files.has(e.path)) throw new Error('Published file. Use: unpublish');
    }
    for (const e of inside) (e.dir ? this.own.dirs : this.own.files).delete(e.path);
    this.own.dirs.delete(p);
  }
}

export const copyOwn = (o: Own): Own => ({ files: new Map(o.files), dirs: new Set(o.dirs) });
