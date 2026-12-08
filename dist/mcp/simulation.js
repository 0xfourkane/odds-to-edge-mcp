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
import { seeded, simulate } from "../calc/montecarlo.js";
export const MC_MAX_WORK = 400_000;
/** Reduces runs so that runs × trades does not exceed the limit (at least one run). */
export function capSims(sims, trades) {
    return Math.max(1, Math.min(sims, Math.floor(MC_MAX_WORK / Math.max(1, trades))));
}
/** FNV-1a over the input text: the same seed for the same inputs. */
export function seedFrom(key) {
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}
export function mcSummary(params, seed) {
    const r = simulate(params, seeded(seed));
    const end = (band) => band.at(-1) ?? 0;
    return {
        sims: r.sims,
        trades: r.trades,
        medianEnd: r.medianEnd,
        pProfit: r.pProfit,
        pHalf: r.pHalf,
        percentiles: { p5: end(r.bands.p5), p25: end(r.bands.p25), p50: end(r.bands.p50), p75: end(r.bands.p75), p95: end(r.bands.p95) },
        medianDrawdown: r.medianDrawdown,
        medianStreak: r.medianStreak,
        breakEven: r.breakEven,
    };
}
