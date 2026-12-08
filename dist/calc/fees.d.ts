/**
 * Polymarket and Kalshi fees: the one place where the rates live. All calculators (fees, EV, arbitrage,
 * Monte Carlo) compute through these functions.
 *
 * As of December 2026. Sources:
 * - Polymarket: https://docs.polymarket.com/trading/fees (taker fee per category; makers pay nothing)
 * - Kalshi: https://kalshi.com/fee-schedule (taker 0.07, maker 0.0175 only in certain series)
 * - Kalshi rounding: https://docs.kalshi.com/getting_started/fee_rounding (fee rounded up per order; the balance of
 *   directly opened accounts moves in steps of $0.0001, accounts held through an FCM in $0.01. This code uses
 *   $0.0001 per order, as for directly opened accounts)
 * When changing the rates, also check the fee tables on oddstoedge.com.
 */
/** Date the rates were last checked against the sources (the MCP server returns it in fee_rates). */
export declare const FEES_AS_OF = "2026-12-08";
export declare const FEE_SOURCES: {
    readonly polymarket: "https://docs.polymarket.com/trading/fees";
    readonly kalshi: "https://kalshi.com/fee-schedule";
};
/** Polymarket categories in selection order, with taker rate. */
export declare const POLYMARKET_RATES: {
    readonly sports: 0.05;
    readonly finance: 0.05;
    readonly tech: 0.05;
    readonly elections: 0.05;
    readonly other: 0.05;
    readonly 'crypto-updown': 0.05;
    readonly combos: 0.05;
    readonly crypto: 0.01;
    readonly economics: 0.01;
    readonly culture: 0.01;
    readonly weather: 0.01;
    readonly mentions: 0.01;
    readonly politics: 0.01;
    readonly geopolitics: 0;
};
export type Category = keyof typeof POLYMARKET_RATES;
export declare const CATEGORIES: Category[];
export declare const DEFAULT_CATEGORY: Category;
export declare const KALSHI_TAKER_RATE = 0.07;
export declare const KALSHI_MAKER_RATE = 0.0175;
/** Kalshi rounds the fee per order up to this step (directly opened accounts). */
export declare const KALSHI_ROUNDING = 0.0001;
export type Platform = 'polymarket' | 'kalshi';
export type Role = 'taker' | 'maker';
export declare function isCategory(v: string): v is Category;
/**
 * Polymarket: shares × rate × price × (1 − price), rounded to 5 decimal places. Makers pay 0.
 * rate: taker rate of a specific market (MCP server, from the Polymarket API); if omitted, the table applies.
 */
export declare function polymarketFee(shares: number, price: number, category: Category, role?: Role, rate?: number): number;
/**
 * Kalshi: M × rate × contracts × price × (1 − price), rounded up per order to $0.0001 (KALSHI_ROUNDING).
 * The small subtraction keeps floating-point residue from rounding an exact amount up one step.
 */
export declare function kalshiFee(contracts: number, price: number, role?: Role, multiplier?: number): number;
export interface FeeInput {
    platform: Platform;
    category: Category;
    role: Role;
    /** Kalshi multiplier M, default 1. */
    multiplier?: number;
    /**
     * Polymarket: taker rate the API reports for a specific market. Only the MCP server sets it, when a market is
     * given; the calculator pages on oddstoedge.com always use the table (POLYMARKET_RATES).
     */
    rate?: number;
}
/** Fee of one order in dollars. price in dollars (0.41 for 41¢). */
export declare function orderFee(o: FeeInput, shares: number, price: number): number;
/** Fee per share without rounding (for the Monte Carlo simulator, which works with amounts instead of orders). */
export declare function feePerShare(o: FeeInput, price: number): number;
/** English label of each Polymarket fee category. */
export declare const CATEGORY_LABELS: Record<Category, string>;
/** Fee setting of the Monte Carlo simulator: "kalshi", "polymarket-<category>" or anything else for no fees. */
export declare function feesFrom(value: string | undefined): FeeInput | null;
