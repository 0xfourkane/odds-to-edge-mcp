/**
 * Monte Carlo simulator (no DOM): used by the MCP server (src/mcp/simulation.ts) and by the simulator page on
 * oddstoedge.com.
 *
 * Per trade, your side wins with the given probability. Win: stake × (1 ÷ price incl. fee − 1),
 * loss: minus the stake. If the bankroll falls below 1 dollar, the run ends.
 */
import { feePerShare, type FeeInput } from './fees.ts';
import { kellyFull, KELLY_FRACTIONS, type KellyFraction } from './calc.ts';

export const MAX_TRADES = 2000;
export const MAX_SIMS = 10000;
/** Points per line in the chart; with more trades, every n-th value is drawn. */
const MAX_POINTS = 200;
const SINGLE_RUNS = 20;
const RUIN = 1;

export type StakeRule = 'fixed' | 'pct' | 'kelly';

export interface McParams {
  bankroll: number;
  trades: number;
  price: number;
  estimate: number;
  fees: FeeInput | null;
  rule: StakeRule;
  /** Dollars for "fixed", percent (2 = 2%) for "pct". */
  stake: number;
  kelly: KellyFraction;
  sims: number;
}

export interface McResult {
  bankroll: number;
  trades: number;
  sims: number;
  medianEnd: number;
  pProfit: number;
  pHalf: number;
  p5End: number;
  p95End: number;
  medianDrawdown: number;
  /** Longest streak of lost trades in a run, median over all runs. */
  medianStreak: number;
  breakEven: number;
  /** Trade numbers of the chart points (0 = start). */
  steps: number[];
  bands: { p5: number[]; p25: number[]; p50: number[]; p75: number[]; p95: number[] };
  runs: number[][];
}

/** Small seeded random number generator (Mulberry32), for reproducible results. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: Float64Array, q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export function clampParams(p: McParams): McParams {
  return {
    ...p,
    trades: Math.max(1, Math.min(MAX_TRADES, Math.round(p.trades))),
    sims: Math.max(1, Math.min(MAX_SIMS, Math.round(p.sims))),
  };
}

export function simulate(input: McParams, rand: () => number = Math.random): McResult {
  const p = clampParams(input);
  const effPrice = p.price + (p.fees ? feePerShare(p.fees, p.price) : 0);
  const winMult = effPrice > 0 && effPrice < 1 ? 1 / effPrice - 1 : 0;
  const kellyShare = kellyFull(p.estimate, effPrice) * KELLY_FRACTIONS[p.kelly];

  const stride = Math.ceil(p.trades / MAX_POINTS);
  const steps: number[] = [];
  for (let s = 0; s < p.trades; s += stride) steps.push(s);
  steps.push(p.trades);

  const cols = steps.map(() => new Float64Array(p.sims));
  const ends = new Float64Array(p.sims);
  const drawdowns = new Float64Array(p.sims);
  const streaks = new Float64Array(p.sims);
  const runs: number[][] = [];
  let profits = 0;
  let halves = 0;
  const half = p.bankroll / 2;

  for (let i = 0; i < p.sims; i++) {
    let b = p.bankroll;
    let peak = b;
    let maxDd = 0;
    let fellHalf = false;
    let streak = 0;
    let maxStreak = 0;
    let k = 0;
    const run: number[] | undefined = i < SINGLE_RUNS ? [] : undefined;
    for (let t = 0; t <= p.trades; t++) {
      if (steps[k] === t) {
        cols[k]![i] = b;
        run?.push(b);
        k++;
      }
      if (t === p.trades || b < RUIN || winMult <= 0) {
        // Finished (or no profit possible): the value stays the same for the remaining points.
        if (t < p.trades) {
          for (; k < steps.length; k++) {
            cols[k]![i] = b;
            run?.push(b);
          }
        }
        break;
      }
      let stake = p.rule === 'fixed' ? p.stake : p.rule === 'pct' ? (b * p.stake) / 100 : b * kellyShare;
      stake = Math.max(0, Math.min(stake, b));
      if (stake > 0) {
        if (rand() < p.estimate) {
          b += stake * winMult;
          streak = 0;
        } else {
          b -= stake;
          if (++streak > maxStreak) maxStreak = streak;
        }
      }
      if (b > peak) peak = b;
      const dd = peak > 0 ? (peak - b) / peak : 0;
      if (dd > maxDd) maxDd = dd;
      if (b < half) fellHalf = true;
    }
    ends[i] = b;
    drawdowns[i] = maxDd;
    streaks[i] = maxStreak;
    if (b > p.bankroll) profits++;
    if (fellHalf) halves++;
    if (run) runs.push(run);
  }

  ends.sort();
  drawdowns.sort();
  streaks.sort();
  const bands = { p5: [] as number[], p25: [] as number[], p50: [] as number[], p75: [] as number[], p95: [] as number[] };
  for (const col of cols) {
    col.sort();
    bands.p5.push(quantile(col, 0.05));
    bands.p25.push(quantile(col, 0.25));
    bands.p50.push(quantile(col, 0.5));
    bands.p75.push(quantile(col, 0.75));
    bands.p95.push(quantile(col, 0.95));
  }

  return {
    bankroll: p.bankroll,
    trades: p.trades,
    sims: p.sims,
    medianEnd: quantile(ends, 0.5),
    pProfit: profits / p.sims,
    pHalf: halves / p.sims,
    p5End: quantile(ends, 0.05),
    p95End: quantile(ends, 0.95),
    medianDrawdown: quantile(drawdowns, 0.5),
    medianStreak: quantile(streaks, 0.5),
    breakEven: effPrice,
    steps,
    bands,
    runs,
  };
}
