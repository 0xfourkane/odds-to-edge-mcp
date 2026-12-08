/**
 * Exact Monte Carlo limit of the MCP server: at most MC_LIMIT calls in MC_PERIOD_S seconds per IP.
 *
 * Cloudflare's rate limiting binding counts only approximately (locally cached counters per location, "Requests
 * can exceed your configured limit"); in production on 2026-12-08, 15 of 15 calls in 30 s got through. So a Durable
 * Object per IP counts here (class McpMcLimiter in src/cloudflare.ts, binding MCP_MC_LIMITER), as Cloudflare recommends
 * for strict limits. Only the timestamps of the latest calls are stored; the object's name is a SHA-256 of the IP,
 * not the IP. An alarm clears the storage once the window is empty.
 */
export declare const MC_LIMIT = 10;
export declare const MC_PERIOD_S = 60;
export interface Admission {
    ok: boolean;
    /** Seconds until the next allowed call (0 if allowed). */
    retryAfterS: number;
    /** Timestamps in the window after this check (a rejected call does not count). */
    times: number[];
}
/** Sliding window: allowed as long as fewer than `limit` calls fall within the last `periodMs`. */
export declare function admit(times: readonly number[], now: number, limit?: number, periodMs?: number): Admission;
/** What the handler needs from the Durable Object. */
export interface McCounter {
    hit(): Promise<{
        ok: boolean;
        retryAfterS: number;
    }>;
}
export interface McCounterNamespace {
    getByName(name: string): McCounter;
}
/** Counter name for an IP: SHA-256 as hex, so that the IP is not stored as the object name. */
export declare function counterName(ip: string): Promise<string>;
export declare function limitMessage(retryAfterS: number): string;
