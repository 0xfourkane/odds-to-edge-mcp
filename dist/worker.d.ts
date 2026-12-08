/**
 * Standalone Worker for local development: `npm run dev` serves the MCP server at http://localhost:8787/mcp.
 * Bindings come from wrangler.jsonc. Without MCP_IP_LIMITER, MCP_MC_LIMITER or MCP_SIM the server still answers:
 * it logs an error for a missing rate limit and skips it, and runs Monte Carlo in the same call.
 * Everything other than /mcp gets 404. Live, the same handler runs inside the oddstoedge.com Worker.
 */
import { type McpEnv } from './mcp/handler.ts';
export { McpMcLimiter, McpSimulator } from './cloudflare.ts';
declare const _default: {
    fetch(request: Request, env: McpEnv, ctx: ExecutionContext): Promise<Response>;
};
export default _default;
