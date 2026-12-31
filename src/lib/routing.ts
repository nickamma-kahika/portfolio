// Discounted Thompson Sampling over four made-up banks. This is the published
// technique, written for this site; it is not Easebuzz's production code.

export type Bank = { id: string; success: number; ms: number; up: boolean };
export type Arm = { wins: number; losses: number };
export type Sim = {
  banks: Bank[];
  arms: Arm[];
  /** Bank index of the most recent payments, newest last. */
  picks: number[];
  /** Outcomes (1 or 0) of the same payments under each strategy. */
  smart: number[];
  even: number[];
  sent: number;
  history: { sent: number; smart: number; even: number }[];
};

export const WINDOW = 200;
const GAMMA = 0.99;
const POINT_EVERY = 20;
const MAX_POINTS = 60;
/** Success rate of a bank that has been taken down. */
const DOWN = 0.05;

export type Rng = () => number;

/** Small seeded generator (mulberry32), so a run can be repeated. */
export function seeded(seed: number): Rng {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: Rng) {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

/** Marsaglia–Tsang; valid for shape >= 1, which is all this file needs. */
function gamma(shape: number, rng: Rng): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(rng);
    const v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(1 - rng()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}

export function beta(a: number, b: number, rng: Rng) {
  const x = gamma(a, rng);
  return x / (x + gamma(b, rng));
}

export function newSim(): Sim {
  const banks: Bank[] = [
    { id: 'A', success: 0.9, ms: 240, up: true },
    { id: 'B', success: 0.97, ms: 180, up: true },
    { id: 'C', success: 0.84, ms: 320, up: true },
    { id: 'D', success: 0.93, ms: 210, up: true },
  ];
  return { banks, arms: banks.map(() => ({ wins: 0, losses: 0 })), picks: [], smart: [], even: [], sent: 0, history: [] };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Sends n payments and returns the next state. */
export function send(sim: Sim, n: number, rng: Rng): Sim {
  const arms = sim.arms.map((a) => ({ ...a }));
  const picks = [...sim.picks];
  const smart = [...sim.smart];
  const even = [...sim.even];
  const history = [...sim.history];
  let sent = sim.sent;
  const rate = (b: Bank) => (b.up ? b.success : DOWN);

  for (let i = 0; i < n; i++) {
    let best = 0;
    let top = -1;
    arms.forEach((a, k) => {
      const draw = beta(a.wins + 1, a.losses + 1, rng);
      if (draw > top) [top, best] = [draw, k];
    });
    // Both strategies face the same payment with the same luck, so the gap between
    // them comes from the choice of bank and not from chance.
    const luck = rng();
    const ok = luck < rate(sim.banks[best]) ? 1 : 0;
    for (const a of arms) {
      a.wins *= GAMMA;
      a.losses *= GAMMA;
    }
    // A slow success earns a little less than a fast one.
    const reward = ok ? 1 - sim.banks[best].ms / 5000 : 0;
    arms[best].wins += reward;
    arms[best].losses += 1 - reward;

    picks.push(best);
    smart.push(ok);
    even.push(luck < rate(sim.banks[sent % sim.banks.length]) ? 1 : 0);
    sent++;
    if (picks.length > WINDOW) [picks, smart, even].forEach((l) => l.shift());
    if (sent % POINT_EVERY === 0 && sent >= WINDOW) history.push({ sent, smart: mean(smart), even: mean(even) });
  }
  return { ...sim, arms, picks, smart, even, sent, history: history.slice(-MAX_POINTS) };
}

export const setBank = (sim: Sim, k: number, up: boolean): Sim => ({
  ...sim,
  banks: sim.banks.map((b, i) => (i === k ? { ...b, up } : b)),
});

/** Whole percentages that always add up to 100 (largest remainder). */
function percentages(counts: number[]) {
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  const exact = counts.map((c) => (c / total) * 100);
  const out = exact.map(Math.floor);
  const left = 100 - out.reduce((a, b) => a + b, 0);
  exact
    .map((e, k) => ({ k, rest: e - out[k] }))
    .sort((a, b) => b.rest - a.rest)
    .slice(0, left)
    .forEach(({ k }) => out[k]++);
  return out;
}

export function stats(sim: Sim) {
  return {
    smart: mean(sim.smart),
    even: mean(sim.even),
    /** Percent of recent payments sent to each bank. */
    share: percentages(sim.banks.map((_, k) => sim.picks.filter((p) => p === k).length)),
  };
}
