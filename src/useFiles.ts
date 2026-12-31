import { useEffect, useMemo, useRef, useState } from 'react';
import { copyOwn, Disk, validPath, type Own } from './disk';

const FILES = 'my-files';
const DIRS = 'my-dirs';

const published = new Map(
  Object.entries(import.meta.glob('/files/**/*', { query: '?raw', import: 'default', eager: true }))
    .map(([path, text]) => [path.replace('/files/', ''), text as string]),
);

function parse(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function load(): Own {
  const files = parse(FILES);
  const dirs = parse(DIRS);
  return {
    files: new Map(
      Object.entries(files && typeof files === 'object' ? files : {}).filter(
        // A copy identical to what is now published has done its job.
        (e): e is [string, string] => validPath(e[0]) && typeof e[1] === 'string' && published.get(e[0]) !== e[1],
      ),
    ),
    dirs: new Set(Array.isArray(dirs) ? dirs.filter((d) => typeof d === 'string' && validPath(d)) : []),
  };
}

export function useFiles() {
  const [own, setOwn] = useState(load);
  const latest = useRef(own);
  const apply = (next: Own) => {
    latest.current = next;
    setOwn(next);
  };

  useEffect(() => {
    // Keep other open tabs of the site in step.
    const sync = (e: StorageEvent) => (e.key === FILES || e.key === DIRS || e.key === null) && apply(load());
    addEventListener('storage', sync);
    return () => removeEventListener('storage', sync);
  }, []);

  /** Makes changes on a copy and keeps them only if they can be stored. */
  function change(edit: (d: Disk) => void) {
    const next = copyOwn(latest.current);
    edit(new Disk(published, next));
    try {
      localStorage.setItem(FILES, JSON.stringify(Object.fromEntries(next.files)));
      localStorage.setItem(DIRS, JSON.stringify([...next.dirs]));
    } catch {
      throw new Error('This browser has no room, or blocks storage');
    }
    apply(next);
  }

  return {
    disk: useMemo(() => new Disk(published, own), [own]),
    current: () => new Disk(published, latest.current),
    change,
  };
}
export type FileStore = ReturnType<typeof useFiles>;
