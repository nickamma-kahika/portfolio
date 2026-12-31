import { useEffect, useRef, useState } from 'react';

export type Choice = { label: string; hint: string; go: () => void };

/** Go anywhere: pages, files and a few actions. */
export function Palette({ choices, close }: { choices: Choice[]; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const want = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = choices.filter((c) => want.every((w) => `${c.label} ${c.hint}`.toLowerCase().includes(w)));

  useEffect(() => {
    const d = box.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  useEffect(() => {
    document.getElementById(`go-${at}`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const pick = (c: Choice | undefined) => {
    if (!c) return;
    close();
    // Let the dialog hand focus back before the page takes it.
    setTimeout(c.go);
  };
  return (
    <dialog ref={box} className="palette" aria-label="Go to" onClose={close} onClick={(e) => e.target === box.current && close()}>
      <input
        role="combobox" aria-expanded="true" aria-controls="go-list" aria-activedescendant={hits.length ? `go-${at}` : undefined} aria-label="Search pages, files and actions"
        placeholder="Search pages, files and actions" value={text} autoComplete="off" spellCheck={false}
        onChange={(e) => { setText(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
          if (step && hits.length) {
            e.preventDefault();
            setAt((at + step + hits.length) % hits.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(hits[at]);
          }
        }}
      />
      <ul id="go-list" role="listbox" aria-label="Results">
        {hits.map((c, i) => (
          <li key={c.label + c.hint} id={`go-${i}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={() => pick(c)}>
            <span>{c.label}</span><small>{c.hint}</small>
          </li>
        ))}
      </ul>
      {!hits.length && <p>Nothing matches “{text}”.</p>}
    </dialog>
  );
}
