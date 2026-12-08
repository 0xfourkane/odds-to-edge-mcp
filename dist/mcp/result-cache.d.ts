/**
 * Result cache of the MCP server for expensive tools (Monte Carlo), 24 hours. In the Worker via Cloudflare's
 * Cache API (caches.default, per data center); where it is unavailable (tests, Node), in memory.
 */
export declare const RESULT_TTL_S: number;
export declare function getCached<T>(name: string, key: string, now?: number): Promise<T | undefined>;
export declare function putCached(name: string, key: string, value: unknown, now?: number): Promise<void>;
export declare function clearResultCache(): void;
