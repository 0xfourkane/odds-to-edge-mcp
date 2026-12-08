/**
 * Live data for the MCP tools analyze_market and find_arbitrage, only from public APIs without keys:
 * - Polymarket: Gamma (https://gamma-api.polymarket.com) for market, status and fee type, CLOB
 *   (https://clob.polymarket.com/book) for bid, ask and the quantity at the best price.
 * - Kalshi: market API (https://api.elections.kalshi.com/trade-api/v2) for market and prices, series for fee type
 *   (fee_type) and multiplier (fee_multiplier).
 * Each response is cached for 10 seconds (per Worker instance).
 */
import { POLYMARKET_RATES, type Category, type FeeInput, type Role } from '../calc/fees.ts';
export declare const CACHE_MS = 10000;
type Fetch = typeof fetch;
/** GET with JSON response, cached for 10 s. 404 yields null. */
export declare function getJson<T>(url: string, f?: Fetch, now?: number): Promise<T | null>;
export declare function clearCache(): void;
export type Side = 'yes' | 'no';
export interface Quote {
    /** Best buy price (ask) and sell price (bid) in dollars; null if that side of the book is empty. */
    bid: number | null;
    ask: number | null;
    /** Shares available at the best ask in the book. */
    askSize: number;
}
export interface MarketData {
    platform: 'polymarket' | 'kalshi';
    title: string;
    /** Event title, if it differs from the market title. */
    event: string | null;
    url: string;
    /** Market category as the platform names it. */
    categoryLabel: string;
    /** Polymarket: category in the fee table; Kalshi: null. */
    feeCategory: Category | null;
    /** Polymarket: fee type from Gamma; Kalshi: fee_type of the series. */
    feeType: string | null;
    /** Kalshi: multiplier of the series. */
    multiplier: number;
    /** Kalshi: whether the series also charges makers a fee. */
    makerFees: boolean;
    /** Polymarket: taker rate Gamma reports for this market; the server uses it (otherwise the table). */
    reportedRate: number | null;
    quotes: Record<Side, Quote>;
    closes: string | null;
    resolution: string | null;
}
/** Fee input for the calculation functions in src/calc. */
export declare function feeInputFor(m: MarketData, role: Role): FeeInput;
export type MarketRef = {
    platform: 'polymarket';
    eventSlug: string | null;
    marketSlug: string | null;
} | {
    platform: 'kalshi';
    ticker: string;
};
export declare function parseMarketUrl(link: string): MarketRef;
export declare function categoryFromFeeType(feeType: string | null | undefined, feesEnabled: boolean | undefined): Category | null;
/**
 * Market for a link. pick selects one market of an event with several (name, slug or ticker); needed for Kalshi,
 * because single markets of an event have no address of their own there.
 */
export declare function loadMarket(link: string, pick?: string, f?: Fetch): Promise<MarketData>;
/** Exact match first (case-insensitive), then a unique partial match. */
export declare function choose<T>(items: T[], pick: string, names: (item: T) => string[]): T | undefined;
export { POLYMARKET_RATES };
