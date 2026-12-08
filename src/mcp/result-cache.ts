/**
 * Result cache of the MCP server for expensive tools (Monte Carlo), 24 hours. In the Worker via Cloudflare's
 * Cache API (caches.default, per data center); where it is unavailable (tests, Node), in memory.
 */
export const RESULT_TTL_S = 24 * 60 * 60;
const ORIGIN = 'https://oddstoedge.com/__mcp-cache/';

type EdgeCache = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void> };
const memory = new Map<string, { until: number; value: unknown }>();

function edgeCache(): EdgeCache | undefined {
  return (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
}

async function keyUrl(name: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${ORIGIN}${name}/${hex}`;
}

export async function getCached<T>(name: string, key: string, now = Date.now()): Promise<T | undefined> {
  const url = await keyUrl(name, key);
  const edge = edgeCache();
  if (edge) {
    try {
      const hit = await edge.match(new Request(url));
      if (hit) return (await hit.json()) as T;
    } catch (e) {
      console.error('MCP: cache not readable', (e as Error).message);
    }
    return undefined;
  }
  const m = memory.get(url);
  if (m && m.until > now) return m.value as T;
  memory.delete(url);
  return undefined;
}

export async function putCached(name: string, key: string, value: unknown, now = Date.now()): Promise<void> {
  const url = await keyUrl(name, key);
  const edge = edgeCache();
  if (edge) {
    try {
      await edge.put(new Request(url), new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${RESULT_TTL_S}` } }));
    } catch (e) {
      console.error('MCP: cache not writable', (e as Error).message);
    }
    return;
  }
  memory.set(url, { until: now + RESULT_TTL_S * 1000, value });
}

export function clearResultCache(): void {
  memory.clear();
}
