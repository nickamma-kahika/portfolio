import type { ReactNode } from 'react';

// A small highlighter for the site's own pages. Files made in the terminal use the editor.
const PY = /("""[\s\S]*?"""|"(?:\\.|[^"\\])*"|#[^\n]*|\b(?:import|from|class|def|return|for|in|if|else|raise|max|list|float|int|bool|str|None)\b|@\w+|\b\d+(?:\.\d+)?\b)/;
const TEXT = /("(?:\\.|[^"\\\n])*"|^#[^\n]*|^\[[^\]\n]*\])/m;

function paint(text: string, name: string): ReactNode[] {
  return text.split(name.endsWith('.py') ? PY : TEXT).map((t, i) => {
    if (i % 2 === 0) return t;
    const kind = t[0] === '#' ? 'c' : t[0] === '"' ? 's' : /^\d/.test(t) ? 'n' : 'k';
    return <span key={i} className={`t-${kind}`}>{t}</span>;
  });
}

export function Code({ name, title, text }: { name: string; title: string; text: string }) {
  const body = text.trimEnd();
  return (
    <>
      <h1 className="sr">{title}</h1>
      <div className="code" tabIndex={0} role="region" aria-label={`Source of ${name}`}>
        <pre className="gutter" aria-hidden="true">{body.split('\n').map((_, i) => i + 1).join('\n')}</pre>
        <pre><code>{paint(body, name)}</code></pre>
      </div>
    </>
  );
}
