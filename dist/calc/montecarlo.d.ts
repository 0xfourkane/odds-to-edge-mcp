/**
 * Monte Carlo simulator (no DOM): used by the MCP server (src/mcp/simulation.ts) and by the simulator page on
 * oddstoedge.com.
 *
 * Per trade, your side wins with the given probability. Win: stake × (1 ÷ price incl. fee − 1),
 * loss: minus the stake. If the bankroll falls below 1 dollar, the run ends.
 */
import { type FeeInput } from './fees.ts';
import { type KellyFraction } from './calc.ts';
export declare const MAX_TRADES = 2000;
export declare const MAX_SIMS = 10000;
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
    bands: {
        p5: number[];
        p25: number[];
        p50: number[];
        p75: number[];
        p95: number[];
    };
    runs: number[][];
}
/** Small seeded random number generator (Mulberry32), for reproducible results. */
export declare function seeded(seed: number): () => number;
export declare function clampParams(p: McParams): McParams;
export declare function simulate(input: McParams, rand?: () => number): McResult;
