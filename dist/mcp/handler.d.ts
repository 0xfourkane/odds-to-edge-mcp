/**
 * HTTP part of the public MCP server at /mcp: POST with one JSON-RPC message or a list, without authentication.
 * Per IP at most 60 requests per minute (rate limiting binding MCP_IP_LIMITER, approximate), of which at most
 * 10 Monte Carlo calls (exact: Durable Object MCP_MC_LIMITER, mc-limiter.ts). Monte Carlo runs via the MCP_SIM
 * binding (simulation.ts).
 *
 * Each tool call is passed to hooks.onCall (tool name only, no IP or other user data); an error there does not
 * slow down the response.
 */
import { type Tool } from './protocol.ts';
import type { McSimulator } from './simulation.ts';
import { type McCounterNamespace } from './mc-limiter.ts';
export { MC_LIMIT, MC_PERIOD_S } from './mc-limiter.ts';
export declare const MCP_PATH = "/mcp";
interface Limiter {
    limit(o: {
        key: string;
    }): Promise<{
        success: boolean;
    }>;
}
export interface McpEnv {
    MCP_IP_LIMITER?: Limiter;
    MCP_MC_LIMITER?: McCounterNamespace;
    MCP_SIM?: McSimulator;
}
interface Ctx {
    waitUntil(p: Promise<unknown>): void;
}
export declare function isMcpPath(pathname: string): boolean;
export interface McpHooks {
    /** Called once per valid tool call, after the response is on its way (ctx.waitUntil); errors are logged only. */
    onCall?: (tool: string) => Promise<void> | void;
}
export declare function handleMcp(request: Request, env: McpEnv, ctx: Ctx, tools: Tool[], hooks?: McpHooks): Promise<Response>;
