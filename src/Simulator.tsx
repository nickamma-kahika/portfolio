import { useEffect, useState } from 'react';
import { newSim, seeded, send, setBank, stats, WINDOW, type Sim } from './lib/routing';

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
// A finished run to look at before anything moves.
const start = (): Sim => send(newSim(), 1200, seeded(7));
const calm = () => typeof window === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One row per bank; the drawing and the list beside it share this height. */
const ROW = 64;
const route = (k: number, n: number) => {
  const mid = (n * ROW) / 2;
  const y = k * ROW + ROW / 2;
  return `M0 ${mid} C45 ${mid} 45 ${y} 100 ${y}`;
};

const W = 600;
const H = 150;
const FLOOR = 0.4;
const y = (v: number) => H - ((Math.max(v, FLOOR) - FLOOR) / (1 - FLOOR)) * H;

export function useSim() {
  const [sim, setSim] = useState(start);
  const [running, setRunning] = useState(() => !calm());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => !document.hidden && setSim((p) => send(p, 10, Math.random)), 100);
    return () => clearInterval(t);
  }, [running]);
  return {
    sim,
    running,
    setRunning,
    toggle: (k: number) => {
      setSim((p) => setBank(p, k, !p.banks[k].up));
      setRunning(true);
    },
    reset: () => {
      setRunning(false);
      setSim(start());
    },
  };
}
type Live = ReturnType<typeof useSim>;

/** Payments flowing from the router to four banks. A line's weight is the bank's share. */
export function Flow({ live }: { live: Live }) {
  const { sim, running, toggle } = live;
  const { share } = stats(sim);
  const n = sim.banks.length;
  return (
    <div className="flow" data-running={running || undefined}>
      <p className="flow-key">Share of payments</p>
      <svg viewBox={`0 0 100 ${n * ROW}`} preserveAspectRatio="none" aria-hidden="true">
        {sim.banks.map((b, k) => (
          <g key={b.id}>
            <path className="pipe" d={route(k, n)} style={{ strokeWidth: 2 + share[k] * 0.34 }} />
            {share[k] > 1 && <path className="coins" d={route(k, n)} />}
          </g>
        ))}
      </svg>
      <ul>
        {sim.banks.map((b, k) => (
          <li key={b.id} data-down={!b.up || undefined}>
            <b>{share[k]}%<span className="sr"> of payments</span></b>
            <span>Bank {b.id}<small>{b.up ? `${Math.round(b.success * 100)}% succeed` : 'Down'}</small></span>
            <button type="button" onClick={() => toggle(k)} aria-label={`${b.up ? 'Take down' : 'Restore'} bank ${b.id}`}>{b.up ? 'Take down' : 'Restore'}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Controls({ live }: { live: Live }) {
  return (
    <div className="actions">
      <button type="button" className="button" onClick={() => live.setRunning(!live.running)}>{live.running ? 'Pause' : 'Send payments'}</button>
      <button type="button" className="button second" onClick={live.reset}>Reset</button>
    </div>
  );
}

export function Scores({ sim }: { sim: Sim }) {
  const s = stats(sim);
  return (
    <dl className="scores">
      <div className="smart"><dt>of payments succeed with the learning router</dt><dd>{pct(s.smart)}</dd></div>
      <div><dt>succeed when split evenly</dt><dd>{pct(s.even)}</dd></div>
    </dl>
  );
}

export function Chart({ sim }: { sim: Sim }) {
  const s = stats(sim);
  const line = (key: 'smart' | 'even') =>
    sim.history.map((p, i, all) => `${((i / Math.max(1, all.length - 1)) * W).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
  return (
    <figure>
      <figcaption>Success rate over the last {WINDOW} payments. Solid is the learning router, dashed is an even split.</figcaption>
      <div className="plot">
        <div className="ticks" aria-hidden="true"><span>100%</span><span>70%</span><span>40%</span></div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Learning router ${pct(s.smart)}, even split ${pct(s.even)}`}>
          {[1, 0.7, 0.4].map((v) => <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} />)}
          <polyline className="even" points={line('even')} />
          <polyline className="smart" points={line('smart')} />
        </svg>
      </div>
      <p>{sim.sent.toLocaleString('en-IN')} simulated payments</p>
    </figure>
  );
}

/** What the router believes about each bank: its Beta distribution, drawn as a hill. */
export function Beliefs({ sim }: { sim: Sim }) {
  const N = 80;
  const curves = sim.arms.map((a) => {
    const [p, q] = [a.wins, a.losses];
    // Log of the density, shifted so the peak of the sharpest hill sets the scale.
    const log = Array.from({ length: N + 1 }, (_, i) => {
      const x = Math.min(0.9995, Math.max(0.0005, i / N));
      return p * Math.log(x) + q * Math.log(1 - x);
    });
    const top = Math.max(...log);
    const shape = log.map((l) => Math.exp(l - top));
    const area = shape.reduce((s, v) => s + v, 0) / N;
    return { shape, height: Math.min(1, 0.16 / area), mean: (p + 1) / (p + q + 2) };
  });
  return (
    <figure className="beliefs">
      <figcaption>What the router believes about each bank. A narrow peak means it is sure. A wide, low hill means it has not tried that bank much lately.</figcaption>
      <ul>
        {curves.map((c, k) => (
          <li key={sim.banks[k].id}>
            <span>Bank {sim.banks[k].id}</span>
            <svg viewBox="0 0 80 40" preserveAspectRatio="none" role="img" aria-label={`Bank ${sim.banks[k].id}: about ${Math.round(c.mean * 100)}% expected to succeed`}>
              <path d={`M0 40 ${c.shape.map((v, i) => `L${i} ${(40 - v * c.height * 38).toFixed(2)}`).join(' ')} L80 40Z`} />
            </svg>
          </li>
        ))}
      </ul>
      <div className="axis" aria-hidden="true"><span>0% succeed</span><span>50%</span><span>100%</span></div>
    </figure>
  );
}

export const Note = () => <p className="note">Four made-up banks and discounted Thompson Sampling, running in your browser. Not Easebuzz’s code or data.</p>;
