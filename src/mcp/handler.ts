/**
 * HTTP part of the public MCP server at /mcp: POST with one JSON-RPC message or a list, without authentication.
 * Per IP at most 60 requests per minute (rate limiting binding MCP_IP_LIMITER, approximate), of which at most
 * 10 Monte Carlo calls (exact: Durable Object MCP_MC_LIMITER, mc-limiter.ts). Monte Carlo runs via the MCP_SIM
 * binding (simulation.ts).
 *
 * Each tool call is passed to hooks.onCall (tool name only, no IP or other user data); an error there does not
 * slow down the response.
 */
import { handleMessage, rpcError, type CallInfo, type CallOptions, type Tool } from './protocol.ts';
import type { McSimulator } from './simulation.ts';
import { counterName, limitMessage, type McCounterNamespace } from './mc-limiter.ts';

export { MC_LIMIT, MC_PERIOD_S } from './mc-limiter.ts';

export const MCP_PATH = '/mcp';

interface Limiter {
  limit(o: { key: string }): Promise<{ success: boolean }>;
}

export interface McpEnv {
  MCP_IP_LIMITER?: Limiter;
  MCP_MC_LIMITER?: McCounterNamespace;
  MCP_SIM?: McSimulator;
}

interface Ctx {
  waitUntil(p: Promise<unknown>): void;
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'mcp-session-id',
  'access-control-max-age': '86400',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS, ...extra } });
}

export function isMcpPath(pathname: string): boolean {
  return pathname === MCP_PATH || pathname === `${MCP_PATH}/`;
}

export interface McpHooks {
  /** Called once per valid tool call, after the response is on its way (ctx.waitUntil); errors are logged only. */
  onCall?: (tool: string) => Promise<void> | void;
}

export async function handleMcp(request: Request, env: McpEnv, ctx: Ctx, tools: Tool[], hooks: McpHooks = {}): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  // With Streamable HTTP, GET opens an SSE channel for messages from the server; this server has none.
  if (request.method === 'GET') {
    const accept = request.headers.get('accept') ?? '';
    if (!accept.includes('text/event-stream')) {
      return Response.redirect('https://oddstoedge.com/en/tools/mcp/', 302);
    }
    return new Response('This server does not offer a server-to-client stream. Send JSON-RPC messages with POST.', { status: 405, headers: { allow: 'POST, OPTIONS', ...CORS } });
  }
  if (request.method === 'DELETE') return new Response(null, { status: 405, headers: { allow: 'POST, OPTIONS', ...CORS } });
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST, OPTIONS', ...CORS } });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error: body is not valid JSON'), 400);
  }

  // Each message counts separately, even in a list (otherwise 20 calls would count as one).
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  // If a binding is missing, do not continue silently: log an error (Workers → Observability).
  if (!env.MCP_IP_LIMITER) console.error('MCP: rate limiting binding MCP_IP_LIMITER is missing; the limit of 60 requests per minute and IP is not enforced.');
  if (env.MCP_IP_LIMITER) {
    const n = Array.isArray(body) ? Math.min(Math.max(body.length, 1), 21) : 1;
    for (let k = 0; k < n; k++) {
      const { success } = await env.MCP_IP_LIMITER.limit({ key: ip });
      if (!success) return json(rpcError(null, -32000, 'Too many requests: at most 60 per minute. Please wait a moment.'), 429, { 'retry-after': '60' });
    }
  }

  const onCall = ({ tool }: CallInfo) => {
    const hook = hooks.onCall;
    if (!hook) return;
    ctx.waitUntil(
      Promise.resolve()
        .then(() => hook(tool))
        .catch((e) => console.error('MCP: onCall hook failed', tool, (e as Error).message)),
    );
  };

  const gate = async (tool: string): Promise<string | null> => {
    if (tool !== 'monte_carlo') return null;
    if (!env.MCP_MC_LIMITER) {
      console.error('MCP: Durable Object binding MCP_MC_LIMITER is missing; the limit of 10 Monte Carlo calls per minute and IP is not enforced.');
      return null;
    }
    try {
      const r = await env.MCP_MC_LIMITER.getByName(await counterName(ip)).hit();
      return r.ok ? null : limitMessage(r.retryAfterS);
    } catch (e) {
      // Counter unreachable: allow the call (the per-call limit and the CPU limit still apply), but log it.
      console.error('MCP: Monte Carlo counter unreachable; call allowed without a limit', (e as Error).message);
      return null;
    }
  };
  const opts: CallOptions = { onCall, gate, context: { simulator: env.MCP_SIM } };

  if (Array.isArray(body)) {
    if (body.length === 0) return json(rpcError(null, -32600, 'Invalid request: empty batch'), 400);
    if (body.length > 20) return json(rpcError(null, -32600, 'Invalid request: at most 20 messages per batch'), 400);
    const answers = (await Promise.all(body.map((m) => handleMessage(tools, m, opts)))).filter(Boolean);
    return answers.length ? json(answers) : new Response(null, { status: 202, headers: CORS });
  }
  const answer = await handleMessage(tools, body, opts);
  return answer ? json(answer) : new Response(null, { status: 202, headers: CORS });
}
