import { useEffect, useRef, useState } from 'react';
import { autocompletion, acceptCompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, foldGutter, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Annotation, EditorState } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { base } from './disk';

type Props = { path: string; text: string; readOnly: boolean; save: (text: string) => void; /** What is saved right now. */ latest: () => string | undefined; run?: () => void };

const outside = Annotation.define<boolean>();

// The indent each language's own editors and style guides use.
const TWO = /\.([cm]?[jt]sx?|json|html?|css|scss|less|xml|svg|ya?ml|vue|rb|dart|md|sh)$/i;
const unitFor = (name: string) => (/\.go$|^Makefile$/i.test(name) ? '\t' : TWO.test(name) ? '  ' : '    ');

const colours = HighlightStyle.define([
  { tag: t.comment, color: 'var(--muted)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--string)' },
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.number, t.bool, t.null, t.atom, t.meta, t.tagName], color: 'var(--data)' },
  { tag: t.heading, fontWeight: '600' },
  { tag: t.link, textDecoration: 'underline' },
]);
const look = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--ground)', border: '1px solid var(--control)', borderRadius: '0' },
  '&.cm-focused': { outline: '2px solid var(--data)', outlineOffset: '1px' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.7', minHeight: 'max(200px, 40dvh)' },
  '.cm-content': { caretColor: 'var(--text)', padding: '10px 0' },
  '.cm-cursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '2px' },
  '.cm-gutters': { backgroundColor: 'var(--ground)', color: 'var(--muted)', border: '0' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--line)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { background: 'var(--select)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--select)', color: 'inherit' },
  '.cm-placeholder': { color: 'var(--muted)' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--control)', borderRadius: '0' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--data)', color: 'var(--surface)' },
});

export default function Editor({ path, text, readOnly, save, latest, run }: Props) {
  const name = base(path);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const keep = useRef(save);
  keep.current = save;
  const now = useRef(latest);
  now.current = latest;
  const go = useRef(run);
  go.current = run;
  const start = useRef(text);
  start.current = text;
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    const language = LanguageDescription.matchFilename(languages, name);
    // Wait for the language, so the very first line already indents correctly.
    Promise.resolve(language?.load()).catch(() => undefined).then((support) => {
      if (gone || !host.current) return;
      const phone = matchMedia('(max-width: 860px)').matches;
      view.current = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: start.current,
          extensions: [
            support ?? [],
            indentUnit.of(unitFor(name)),
            EditorState.tabSize.of(4),
            lineNumbers(), highlightSpecialChars(), drawSelection(), bracketMatching(),
            phone ? [] : foldGutter(),
            syntaxHighlighting(colours), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
            look,
            EditorView.theme({ '&': { fontSize: phone ? '16px' : '14px' } }),
            readOnly
              ? [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ 'aria-label': `Contents of ${name}`, tabindex: '0', 'aria-readonly': 'true' })]
              : [
                  EditorView.contentAttributes.of({ 'aria-label': `Contents of ${name}`, 'aria-describedby': 'write-status' }),
                  history(), indentOnInput(), closeBrackets(), highlightActiveLine(), highlightActiveLineGutter(), placeholder('Start typing'),
                  autocompletion({ defaultKeymap: false }),
                  keymap.of([
                    { key: 'Mod-Enter', run: () => (go.current?.(), Boolean(go.current)) },
                    { key: 'Tab', run: acceptCompletion },
                    // Enter always makes a new line; Tab takes a suggestion.
                    ...completionKeymap.filter((k) => k.key !== 'Enter'),
                    ...closeBracketsKeymap, ...historyKeymap,
                    // Hands the keyboard back, so Tab can indent without trapping anyone.
                    { key: 'Escape', run: () => (document.querySelector<HTMLElement>('.switch [aria-pressed="true"]')?.focus(), true) },
                    indentWithTab, ...defaultKeymap,
                  ]),
                  EditorView.updateListener.of((u) => {
                    if (!u.docChanged || u.transactions.some((x) => x.annotation(outside))) return;
                    try {
                      keep.current(u.state.doc.toString());
                      setProblem(null);
                    } catch (e) {
                      setProblem((e as Error).message);
                    }
                  }),
                ],
          ],
        }),
      });
      if (!readOnly) view.current.focus();
    });
    return () => {
      gone = true;
      view.current?.destroy();
      view.current = null;
    };
  }, [name, readOnly]);

  // The terminal can change the open file too: echo hi >> notes.txt
  useEffect(() => {
    const v = view.current;
    // `text` can be a few keystrokes old by now. Using it would undo them.
    const saved = now.current();
    if (v && saved !== undefined && v.state.doc.toString() !== saved) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: saved }, annotations: outside.of(true) });
  }, [text]);

  return (
    <div className="write">
      <h1 className="sr">{readOnly ? name : `Edit ${name}`}</h1>
      <div ref={host} className="host" />
      {!readOnly && (
        <p id="write-status" role="status" className={problem ? 'problem' : 'muted'}>
          {problem ? `Not saved. ${problem}. Copy your text somewhere safe.` : 'Saves as you type, in this browser. Tab indents, Esc leaves the editor.'}
        </p>
      )}
    </div>
  );
}
