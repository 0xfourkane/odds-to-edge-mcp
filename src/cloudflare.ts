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
import { admit, MC_PERIOD_S } from './mcp/mc-limiter.ts';
import { mcSummary, type McSummary } from './mcp/simulation.ts';

export class McpSimulator extends WorkerEntrypoint {
  async run(params: McParams, seed: number): Promise<McSummary> {
    return mcSummary(params, seed);
  }
}

export class McpMcLimiter extends DurableObject {
  async hit(): Promise<{ ok: boolean; retryAfterS: number }> {
    const now = Date.now();
    const r = admit((await this.ctx.storage.get<number[]>('t')) ?? [], now);
    await this.ctx.storage.put('t', r.times);
    await this.ctx.storage.setAlarm(Math.max(...r.times) + MC_PERIOD_S * 1000 + 1000);
    return { ok: r.ok, retryAfterS: r.retryAfterS };
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
