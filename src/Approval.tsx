import { useState } from 'react';

type Who = 'Maker' | 'Checker';
type Request = { from: number; to: number };
const SALE = 10_000;
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const rate = (n: number) => `${n.toFixed(2)}%`;

/** Maker-checker in miniature: whoever asks for a change can never approve it. */
export function Approval() {
  const [mdr, setMdr] = useState(1.8);
  const [draft, setDraft] = useState('1.65');
  const [who, setWho] = useState<Who>('Maker');
  const [pending, setPending] = useState<Request | null>(null);
  const [log, setLog] = useState<string[]>(['Account opened at 1.80%']);
  const [message, setMessage] = useState('');
  const next = Number(draft);
  const problem = draft.trim() === '' || !Number.isFinite(next) || next < 0 || next > 5 ? 'Enter a rate from 0 to 5.' : next === mdr ? 'That is already the rate.' : '';

  const note = (text: string) => {
    setLog((l) => [text, ...l].slice(0, 5));
    setMessage(text);
  };
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem) return setMessage(problem);
    setPending({ from: mdr, to: next });
    note(`Maker asked for ${rate(next)}`);
  }
  function decide(ok: boolean) {
    if (!pending) return;
    if (ok) setMdr(pending.to);
    note(ok ? `Checker approved ${rate(pending.to)}` : `Checker rejected ${rate(pending.to)}`);
    setPending(null);
  }

  return (
    <section className="field demo" aria-labelledby="approval">
      <div className="demo-head">
        <div>
          <h2 id="approval">Try to approve your own change</h2>
          <p>Ask for a new rate as the maker. It goes live only when somebody else, the checker, agrees.</p>
        </div>
        <div className="who" role="group" aria-label="You are the">
          {(['Maker', 'Checker'] as const).map((w) => (
            <button key={w} type="button" aria-pressed={who === w} onClick={() => { setWho(w); setMessage(''); }}>{w}</button>
          ))}
        </div>
      </div>

      <div className="approval">
        <div>
          <p>Live rate for Sample Store</p>
          <p className="rate" data-testid="live-rate">{rate(mdr)}</p>
          <p>{rupees((SALE * mdr) / 100)} on a {rupees(SALE)} sale</p>
        </div>
        <div className="desk">
          {pending ? (
            <>
              <h3>Waiting for approval</h3>
              <p className="change"><s>{rate(pending.from)}</s> <b>{rate(pending.to)}</b></p>
              <p>{rupees((SALE * Math.abs(pending.to - pending.from)) / 100)} {pending.to < pending.from ? 'less' : 'more'} on a {rupees(SALE)} sale</p>
              <div className="actions">
                <button type="button" className="button" onClick={() => (who === 'Maker' ? setMessage('You asked for this change, so you cannot approve it. Switch to Checker.') : decide(true))}>Approve</button>
                <button type="button" className="button second" onClick={() => (who === 'Maker' ? (setPending(null), note(`Maker withdrew ${rate(pending.to)}`)) : decide(false))}>{who === 'Maker' ? 'Withdraw' : 'Reject'}</button>
              </div>
            </>
          ) : who === 'Maker' ? (
            <form onSubmit={submit} noValidate>
              <h3><label htmlFor="mdr">New rate</label></h3>
              <p className="entry"><input id="mdr" inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} aria-describedby="approval-status" />%</p>
              <button className="button">Ask for approval</button>
            </form>
          ) : (
            <>
              <h3>Nothing to approve</h3>
              <p>Switch to Maker and ask for a change.</p>
            </>
          )}
          <p id="approval-status" role="status" className="say">{message}</p>
        </div>
        <div>
          <h3>History</h3>
          <ol className="audit">{log.map((l, i) => <li key={log.length - i}>{l}</li>)}</ol>
        </div>
      </div>
      <p className="note">A made-up merchant, to show the idea. Not Easebuzz’s system or prices.</p>
    </section>
  );
}
