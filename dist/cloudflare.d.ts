/**
 * Cloudflare classes of the MCP server. A Worker that serves /mcp exports both from its main module:
 *
 * - McpSimulator: runs the Monte Carlo simulation in its own call (service binding MCP_SIM to the same Worker), so a
 *   CPU-limit abort turns into a readable error instead of error 1102.
 * - McpMcLimiter: exact Monte Carlo limit, one Durable Object per IP (binding MCP_MC_LIMITER). It stores only the
 *   times of the latest calls; an alarm deletes everything once the window is empty.
 */
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import type { McParams } from './calc/montecarlo.ts';
import { type McSummary } from './mcp/simulation.ts';
export declare class McpSimulator extends WorkerEntrypoint {
    run(params: McParams, seed: number): Promise<McSummary>;
}
export declare class McpMcLimiter extends DurableObject {
    hit(): Promise<{
        ok: boolean;
        retryAfterS: number;
    }>;
    alarm(): Promise<void>;
}
