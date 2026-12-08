/**
 * Result cache of the MCP server for expensive tools (Monte Carlo), 24 hours. In the Worker via Cloudflare's
 * Cache API (caches.default, per data center); where it is unavailable (tests, Node), in memory.
 */
export const RESULT_TTL_S = 24 * 60 * 60;
const ORIGIN = 'https://oddstoedge.com/__mcp-cache/';
const memory = new Map();
function edgeCache() {
    return globalThis.caches?.default;
}
async function keyUrl(name, key) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${ORIGIN}${name}/${hex}`;
}
export async function getCached(name, key, now = Date.now()) {
    const url = await keyUrl(name, key);
    const edge = edgeCache();
    if (edge) {
        try {
            const hit = await edge.match(new Request(url));
            if (hit)
                return (await hit.json());
        }
        catch (e) {
            console.error('MCP: cache not readable', e.message);
        }
        return undefined;
    }
    const m = memory.get(url);
    if (m && m.until > now)
        return m.value;
    memory.delete(url);
    return undefined;
}
export async function putCached(name, key, value, now = Date.now()) {
    const url = await keyUrl(name, key);
    const edge = edgeCache();
    if (edge) {
        try {
            await edge.put(new Request(url), new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${RESULT_TTL_S}` } }));
        }
        catch (e) {
            console.error('MCP: cache not writable', e.message);
        }
        return;
    }
    memory.set(url, { until: now + RESULT_TTL_S * 1000, value });
}
export function clearResultCache() {
    memory.clear();
}
