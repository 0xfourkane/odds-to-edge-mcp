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
export const FEES_AS_OF = '2026-12-08';
export const FEE_SOURCES = {
    polymarket: 'https://docs.polymarket.com/trading/fees',
    kalshi: 'https://kalshi.com/fee-schedule',
};
/** Polymarket categories in selection order, with taker rate. */
export const POLYMARKET_RATES = {
    sports: 0.05,
    finance: 0.05,
    tech: 0.05,
    elections: 0.05,
    other: 0.05,
    'crypto-updown': 0.05,
    combos: 0.05,
    crypto: 0.01,
    economics: 0.01,
    culture: 0.01,
    weather: 0.01,
    mentions: 0.01,
    politics: 0.01,
    geopolitics: 0,
};
export const CATEGORIES = Object.keys(POLYMARKET_RATES);
export const DEFAULT_CATEGORY = 'sports';
export const KALSHI_TAKER_RATE = 0.07;
export const KALSHI_MAKER_RATE = 0.0175;
/** Kalshi rounds the fee per order up to this step (directly opened accounts). */
export const KALSHI_ROUNDING = 0.0001;
export function isCategory(v) {
    return Object.hasOwn(POLYMARKET_RATES, v);
}
const round = (x, places) => {
    const f = 10 ** places;
    // Small nudge against floating-point residue such as 1.2095000000000002.
    return Math.round((x + Number.EPSILON) * f) / f;
};
/**
 * Polymarket: shares × rate × price × (1 − price), rounded to 5 decimal places. Makers pay 0.
 * rate: taker rate of a specific market (MCP server, from the Polymarket API); if omitted, the table applies.
 */
export function polymarketFee(shares, price, category, role = 'taker', rate) {
    if (role === 'maker')
        return 0;
    return round(shares * (rate ?? POLYMARKET_RATES[category]) * price * (1 - price), 5);
}
/**
 * Kalshi: M × rate × contracts × price × (1 − price), rounded up per order to $0.0001 (KALSHI_ROUNDING).
 * The small subtraction keeps floating-point residue from rounding an exact amount up one step.
 */
export function kalshiFee(contracts, price, role = 'taker', multiplier = 1) {
    const rate = role === 'maker' ? KALSHI_MAKER_RATE : KALSHI_TAKER_RATE;
    const raw = multiplier * rate * contracts * price * (1 - price);
    if (raw <= 0)
        return 0;
    const steps = 1 / KALSHI_ROUNDING;
    return Math.round(Math.ceil(raw * steps - 1e-7)) / steps;
}
/** Fee of one order in dollars. price in dollars (0.41 for 41¢). */
export function orderFee(o, shares, price) {
    return o.platform === 'polymarket'
        ? polymarketFee(shares, price, o.category, o.role, o.rate)
        : kalshiFee(shares, price, o.role, o.multiplier ?? 1);
}
/** Fee per share without rounding (for the Monte Carlo simulator, which works with amounts instead of orders). */
export function feePerShare(o, price) {
    const rate = o.platform === 'polymarket'
        ? o.role === 'maker'
            ? 0
            : (o.rate ?? POLYMARKET_RATES[o.category])
        : (o.multiplier ?? 1) * (o.role === 'maker' ? KALSHI_MAKER_RATE : KALSHI_TAKER_RATE);
    return rate * price * (1 - price);
}
/** English label of each Polymarket fee category. */
export const CATEGORY_LABELS = {
    sports: 'Sports',
    finance: 'Finance',
    tech: 'Tech',
    elections: 'Elections',
    other: 'Other',
    'crypto-updown': 'Crypto: Bitcoin 5- and 15-minute up/down',
    combos: 'Combos',
    crypto: 'Crypto (other)',
    economics: 'Economics',
    culture: 'Culture',
    weather: 'Weather',
    mentions: 'Mentions',
    politics: 'Politics (other)',
    geopolitics: 'Geopolitics',
};
/** Fee setting of the Monte Carlo simulator: "kalshi", "polymarket-<category>" or anything else for no fees. */
export function feesFrom(value) {
    if (value === 'kalshi')
        return { platform: 'kalshi', category: DEFAULT_CATEGORY, role: 'taker' };
    const cat = value?.startsWith('polymarket-') ? value.slice('polymarket-'.length) : '';
    if (isCategory(cat))
        return { platform: 'polymarket', category: cat, role: 'taker' };
    return null;
}
