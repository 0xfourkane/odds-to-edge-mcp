/**
 * Monte Carlo for the MCP server (only there; the simulator page on oddstoedge.com runs in the browser).
 *
 * - Limit per call: runs × trades at most MC_MAX_WORK (400,000, e.g. 2,000 × 200). Above that, the runs are
 *   reduced; the response states the values actually used.
 * - Same inputs, same result: the random seed is derived from the inputs (seedFrom), and the result stays
 *   in the cache for 24 hours (result-cache.ts).
 * - The computation runs in a separate call of the Worker (RPC class McpSimulator in src/cloudflare.ts, binding
 *   MCP_SIM to the same Worker), so that an abort due to the CPU limit (limits.cpu_ms in wrangler.jsonc) happens
 *   there and the MCP call can return a readable message instead of error 1102.
 */
import { type McParams } from '../calc/montecarlo.ts';
export declare const MC_MAX_WORK = 400000;
/** Reduces runs so that runs × trades does not exceed the limit (at least one run). */
export declare function capSims(sims: number, trades: number): number;
/** FNV-1a over the input text: the same seed for the same inputs. */
export declare function seedFrom(key: string): number;
/** What the MCP server needs from a simulation (without the chart curves). */
export interface McSummary {
    sims: number;
    trades: number;
    medianEnd: number;
    pProfit: number;
    pHalf: number;
    percentiles: {
        p5: number;
        p25: number;
        p50: number;
        p75: number;
        p95: number;
    };
    medianDrawdown: number;
    medianStreak: number;
    breakEven: number;
}
export declare function mcSummary(params: McParams, seed: number): McSummary;
/** Runs the simulation outside the MCP call (service binding MCP_SIM to McpSimulator). */
export interface McSimulator {
    run(params: McParams, seed: number): Promise<McSummary>;
}
