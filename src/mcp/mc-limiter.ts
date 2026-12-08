/**
 * Exact Monte Carlo limit of the MCP server: at most MC_LIMIT calls in MC_PERIOD_S seconds per IP.
 *
 * Cloudflare's rate limiting binding counts only approximately (locally cached counters per location, "Requests
 * can exceed your configured limit"); in production on 2026-12-08, 15 of 15 calls in 30 s got through. So a Durable
 * Object per IP counts here (class McpMcLimiter in src/cloudflare.ts, binding MCP_MC_LIMITER), as Cloudflare recommends
 * for strict limits. Only the timestamps of the latest calls are stored; the object's name is a SHA-256 of the IP,
 * not the IP. An alarm clears the storage once the window is empty.
 */
export const MC_LIMIT = 10;
export const MC_PERIOD_S = 60;

export interface Admission {
  ok: boolean;
  /** Seconds until the next allowed call (0 if allowed). */
  retryAfterS: number;
  /** Timestamps in the window after this check (a rejected call does not count). */
  times: number[];
}

/** Sliding window: allowed as long as fewer than `limit` calls fall within the last `periodMs`. */
export function admit(times: readonly number[], now: number, limit = MC_LIMIT, periodMs = MC_PERIOD_S * 1000): Admission {
  const recent = times.filter((t) => t > now - periodMs);
  if (recent.length < limit) return { ok: true, retryAfterS: 0, times: [...recent, now] };
  const oldest = recent[recent.length - limit];
  return { ok: false, retryAfterS: Math.max(1, Math.ceil((oldest + periodMs - now) / 1000)), times: recent };
}

/** What the handler needs from the Durable Object. */
export interface McCounter {
  hit(): Promise<{ ok: boolean; retryAfterS: number }>;
}
export interface McCounterNamespace {
  getByName(name: string): McCounter;
}

/** Counter name for an IP: SHA-256 as hex, so that the IP is not stored as the object name. */
export async function counterName(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mcp-mc:${ip}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function limitMessage(retryAfterS: number): string {
  return `Too many Monte Carlo simulations: at most ${MC_LIMIT} per minute. Please wait ${retryAfterS} second${retryAfterS === 1 ? '' : 's'} and try again. The other tools are not affected.`;
}
