/**
 * Calculation core (no DOM), shared by the MCP tools and the calculator pages on oddstoedge.com.
 * Prices in dollars (0.41), probabilities as fractions (0.45), amounts in dollars.
 */
import { type FeeInput } from './fees.ts';
export type SizeUnit = 'shares' | 'dollars';
/** Shares from the input: dollars are converted without fees, Kalshi whole contracts only, Polymarket to 0.01. */
export declare function sharesFrom(size: number, unit: SizeUnit, price: number, platform: FeeInput['platform']): number;
export interface FeeResult {
    shares: number;
    stake: number;
    fee: number;
    totalCost: number;
    /** Required win probability (fraction) = total cost ÷ payout. */
    breakEven: number;
    feePerShare: number;
    feeOfStake: number;
    feeOfProfit: number;
    payout: number;
    /** Result if your side wins (payout minus total cost) or loses (minus total cost). */
    ifWin: number;
    ifLose: number;
}
export declare function feeCalc(o: FeeInput, price: number, size: number, unit: SizeUnit): FeeResult;
export interface EvResult extends FeeResult {
    expectedProfit: number;
    /** Estimate minus break-even, in percentage points. */
    edgePoints: number;
    expectedReturn: number;
}
export declare function evCalc(o: FeeInput, price: number, size: number, unit: SizeUnit, estimate: number): EvResult;
export type OddsFormat = 'price' | 'probability' | 'decimal' | 'american' | 'fractional';
export declare const ODDS_FORMATS: OddsFormat[];
/** Fraction a/b, reduced; non-integers via continued fraction with denominator up to 100. */
export declare function toFraction(x: number): [number, number];
/** Parse fractional odds "19/31", "5-2" or "2.5": profit per stake. */
export declare function parseFraction(text: string): number | undefined;
/** Probability (fraction) from the input, or undefined for an invalid value. */
export declare function probabilityFrom(format: OddsFormat, value: string): number | undefined;
export interface OddsResult {
    probability: number;
    decimal: number;
    american: number;
    fraction: [number, number];
    payoutPer100: number;
    profitPer100: number;
}
export declare function oddsCalc(p: number, format: OddsFormat, value: string): OddsResult;
export declare const KELLY_FRACTIONS: {
    readonly full: 1;
    readonly half: 0.5;
    readonly quarter: 0.25;
    readonly tenth: 0.1;
};
/** From this share of the bankroll on, the Kelly calculator shows a warning below the result. */
export declare const KELLY_WARN = 0.25;
export type KellyFraction = keyof typeof KELLY_FRACTIONS;
/** Full Kelly (share of bankroll): (estimate − price) ÷ (1 − price); 0 if negative. */
export declare function kellyFull(estimate: number, price: number): number;
export interface KellyResult {
    /** Price including fee per share, used for the calculation. */
    price: number;
    edge: boolean;
    full: number;
    fraction: number;
    stake: number;
    shares: number;
    tiers: Record<KellyFraction, {
        share: number;
        stake: number;
    }>;
}
/** price: price without fee; with fee, the calculator adds the fee per share itself. */
export declare function kellyCalc(bankroll: number, rawPrice: number, estimate: number, fraction: KellyFraction, fee?: FeeInput): KellyResult;
export interface ArbSide {
    fee: FeeInput;
    price: number;
}
export interface ArbResult {
    pairs: number;
    yesCost: number;
    yesFee: number;
    noCost: number;
    noFee: number;
    totalCost: number;
    payout: number;
    profit: number;
    return: number;
    /** Profit per pair for a single pair; negative means no arbitrage. */
    perPair: number;
    /** Cost of one pair with fees: average over the pairs bought; if none are bought, the cost of a single pair. */
    pairCost: number;
}
/**
 * Largest number of whole pairs whose cost including fees is at most the budget. maxPairs adds a further cap, e.g.
 * the quantity at the best price in the order book (MCP tool find_arbitrage).
 */
export declare function arbCalc(yes: ArbSide, no: ArbSide, budget: number, maxPairs?: number): ArbResult;
