/**
 * The eight tools of the public MCP server (https://oddstoedge.com/mcp). They use the same functions and fee rates
 * as the calculator pages and each returns a link to the matching calculator page with the inputs in the URL
 * (built by toolLink in ./links.ts). All text for the model is in English.
 */
import { arbCalc, evCalc, feeCalc, KELLY_FRACTIONS, KELLY_WARN, kellyCalc, oddsCalc, probabilityFrom } from "../calc/calc.js";
import { CATEGORIES, CATEGORY_LABELS, feesFrom, FEE_SOURCES, FEES_AS_OF, isCategory, KALSHI_MAKER_RATE, KALSHI_ROUNDING, KALSHI_TAKER_RATE, POLYMARKET_RATES } from "../calc/fees.js";
import { MAX_TRADES } from "../calc/montecarlo.js";
import { capSims, MC_MAX_WORK, mcSummary, seedFrom } from "./simulation.js";
import { getCached, putCached } from "./result-cache.js";
import { toolLink } from "./links.js";
import { feeInputFor, loadMarket } from "./markets.js";
import { defineTool, ToolError } from "./protocol.js";
/** Maximum number of runs over MCP (the calculator page allows more, but computes in the browser). */
export const MCP_MAX_SIMS = 2000;
// ---------- Helpers ----------
const round = (x, places = 4) => {
    const f = 10 ** places;
    return Math.round((x + Math.sign(x) * Number.EPSILON) * f) / f;
};
const pct = (share, places = 2) => round(share * 100, places);
/** Number for the URL, without trailing zeros. */
const q = (x) => String(round(x, 4));
const CATEGORY_HELP = `Polymarket fee category (ignored for Kalshi): ${CATEGORIES.map((c) => `${c} (${POLYMARKET_RATES[c]})`).join(', ')}. Default sports.`;
const common = {
    platform: { type: 'string', enum: ['polymarket', 'kalshi'], description: 'Platform: polymarket or kalshi.' },
    category: { type: 'string', enum: CATEGORIES, optional: true, description: CATEGORY_HELP },
    order: { type: 'string', enum: ['taker', 'maker'], optional: true, description: 'taker (order fills at once against the book, pays the fee) or maker (order rests in the book). Default taker.' },
    price: { type: 'number', min: 0, max: 100, exclusiveMin: true, exclusiveMax: true, description: 'Price of one share in cents, e.g. 41 for 41¢ ($0.41). If you buy No, pass the No price.' },
    multiplier: { type: 'number', min: 0, max: 10, optional: true, description: 'Kalshi fee multiplier of the series (M), usually 1. Ignored for Polymarket. Default 1.' },
    estimate: { type: 'number', min: 0, max: 100, description: 'Your own estimate, in percent, that the side you buy wins, e.g. 45.' },
};
function feeIn(platform, category, order, multiplier) {
    return {
        platform: platform === 'kalshi' ? 'kalshi' : 'polymarket',
        category: category && isCategory(category) ? category : 'sports',
        role: order === 'maker' ? 'maker' : 'taker',
        multiplier: multiplier ?? 1,
    };
}
/** Fee inputs of the calculator page: category only for Polymarket, multiplier only for Kalshi. */
function feeState(o) {
    return o.platform === 'polymarket' ? { platform: o.platform, cat: o.category, order: o.role } : { platform: o.platform, order: o.role, m: q(o.multiplier ?? 1) };
}
function rateOf(o) {
    if (o.platform === 'polymarket')
        return o.role === 'maker' ? 0 : (o.rate ?? POLYMARKET_RATES[o.category]);
    return round((o.multiplier ?? 1) * (o.role === 'maker' ? KALSHI_MAKER_RATE : KALSHI_TAKER_RATE), 6);
}
function feeOut(o, price, size, unit) {
    const r = feeCalc(o, price, size, unit);
    return {
        shares: r.shares,
        stake_usd: round(r.stake, 4),
        fee_usd: round(r.fee, 5),
        total_cost_usd: round(r.totalCost, 5),
        break_even_pct: pct(r.breakEven),
        fee_per_share_usd: round(r.feePerShare, 5),
        fee_as_share_of_stake_pct: pct(r.feeOfStake),
        fee_as_share_of_possible_profit_pct: pct(r.feeOfProfit),
        payout_if_win_usd: round(r.payout, 4),
        profit_if_win_usd: round(r.ifWin, 4),
        loss_if_lose_usd: round(r.ifLose, 4),
    };
}
function kellyOut(full, bankroll) {
    return Object.fromEntries(Object.keys(KELLY_FRACTIONS).map((k) => {
        const share = full * KELLY_FRACTIONS[k];
        return [k, { share_of_bankroll_pct: pct(share), ...(bankroll !== undefined ? { stake_usd: round(share * bankroll, 2) } : {}) }];
    }));
}
const DISCLAIMER = 'For information and education only, not financial advice.';
// ---------- Tools with live data ----------
function marketOut(m) {
    return {
        title: m.title,
        ...(m.event ? { event: m.event } : {}),
        platform: m.platform,
        url: m.url,
        category: m.categoryLabel,
        ...(m.closes ? { closes: m.closes } : {}),
    };
}
function cents(x) {
    return x === null ? null : round(x * 100, 2);
}
const analyzeMarket = defineTool({
    name: 'analyze_market',
    title: 'Analyze a Polymarket or Kalshi market',
    description: 'Reads the live order book of a Polymarket or Kalshi Yes/No market from its link and works out, for the side you buy: bid and ask, fee category and rate, fee, total cost, break-even chance, expected profit and edge at your estimate, and the Kelly stake (full, half, quarter). Prices are the best ask for taker orders and the best bid for maker orders. Returns a link to the expected value calculator with these inputs. Use this when you have a market link: it fetches the live price itself. Without a link, use fee_calculator, expected_value or kelly_stake with a price you pass.',
    params: {
        url: { type: 'string', maxLength: 500, description: 'Link to the market or its event, e.g. https://polymarket.com/event/<event>/<market> or https://kalshi.com/markets/<series>/<name>/<ticker>.' },
        market: { type: 'string', maxLength: 200, optional: true, description: 'If the link is an event with several markets: name or ticker of the market, e.g. «No change» or KXFEDDECISION-27JAN-H0. Needed for most Kalshi events, whose markets have no link of their own.' },
        side: { type: 'string', enum: ['yes', 'no'], description: 'The side you buy: yes or no.' },
        estimate: common.estimate,
        shares: { type: 'number', min: 0, exclusiveMin: true, optional: true, description: 'Number of shares to buy. Pass either shares or amount_usd; default 100 shares.' },
        amount_usd: { type: 'number', min: 0, exclusiveMin: true, optional: true, description: 'Amount in dollars to spend on shares (before fees), instead of shares.' },
        order: common.order,
        bankroll: { type: 'number', min: 0, exclusiveMin: true, optional: true, description: 'Your bankroll in dollars, to turn the Kelly stake into dollars.' },
    },
    async run(i) {
        const m = await loadMarket(i.url, i.market);
        const side = i.side;
        const role = i.order === 'maker' ? 'maker' : 'taker';
        const quote = m.quotes[side];
        const price = role === 'maker' ? quote.bid : quote.ask;
        if (price === null) {
            throw new ToolError(`There is no ${role === 'maker' ? 'bid' : 'offer (ask)'} for ${side.toUpperCase()} in «${m.title}» right now, so there is no price to buy at.`);
        }
        const o = feeInputFor(m, role);
        const unit = i.amount_usd !== undefined && i.shares === undefined ? 'dollars' : 'shares';
        const size = unit === 'dollars' ? i.amount_usd : (i.shares ?? 100);
        const estimate = i.estimate / 100;
        const ev = evCalc(o, price, size, unit, estimate);
        const kelly = kellyCalc(i.bankroll ?? 1000, price, estimate, 'quarter', o);
        const notes = [];
        if (m.platform === 'polymarket' && m.feeCategory === null)
            notes.push(`Polymarket reports the fee type «${m.feeType ?? 'none'}», which is not in the fee table; the calculation uses the rate of «other» (${POLYMARKET_RATES.other}).`);
        if (m.platform === 'kalshi' && role === 'maker' && !m.makerFees)
            notes.push('This Kalshi series charges no maker fee.');
        if (role === 'maker')
            notes.push('Maker price is the best bid: your order rests in the book and may not fill.');
        if (unit === 'shares' && quote.askSize > 0 && role === 'taker' && size > quote.askSize) {
            notes.push(`Only ${round(quote.askSize, 2)} shares are offered at the best ask; a larger order fills partly at worse prices.`);
        }
        return {
            market: marketOut(m),
            side,
            order: role,
            bid_cents: cents(quote.bid),
            ask_cents: cents(quote.ask),
            shares_at_best_ask: round(quote.askSize, 2),
            price_used_cents: cents(price),
            fee_terms: {
                ...(m.platform === 'polymarket' ? { fee_category: m.feeCategory ?? 'other', polymarket_fee_type: m.feeType } : { kalshi_fee_type: m.feeType, multiplier: m.multiplier }),
                rate: rateOf(o),
                ...(m.platform === 'polymarket' ? { rate_source: o.rate !== undefined ? 'Polymarket API for this market' : 'fee table' } : {}),
                formula: m.platform === 'polymarket'
                    ? 'fee = shares × rate × price × (1 − price), rounded to 5 decimal places'
                    : `fee = multiplier × rate × contracts × price × (1 − price), rounded up to $${KALSHI_ROUNDING} per order`,
            },
            ...feeOut(o, price, size, unit),
            expected_profit_usd: round(ev.expectedProfit, 4),
            edge_points: round(ev.edgePoints, 2),
            expected_return_pct: pct(ev.expectedReturn),
            kelly: {
                price_incl_fee_cents: cents(kelly.price),
                has_edge: kelly.edge,
                ...kellyOut(kelly.full, i.bankroll),
            },
            notes,
            calculator: toolLink('ev', { ...feeState(o), price: q(price * 100), unit, size: q(size), est: q(i.estimate) }),
            disclaimer: DISCLAIMER,
        };
    },
});
const findArbitrage = defineTool({
    name: 'find_arbitrage',
    title: 'Find an arbitrage between Polymarket and Kalshi',
    description: 'Reads the live order books of the same event on Polymarket and Kalshi and checks both combinations (Yes on Polymarket + No on Kalshi, and Yes on Kalshi + No on Polymarket). Returns the better one with the cost of one pair including both fees, the profit per pair, and how many pairs fit the budget within the shares offered at the best price. Both markets must resolve under the same rules, or the pair can lose on both sides. Use this only to compare one event across both platforms; for a single market use analyze_market.',
    params: {
        polymarket_url: { type: 'string', maxLength: 500, description: 'Link to the Polymarket market.' },
        polymarket_market: { type: 'string', maxLength: 200, optional: true, description: 'If the Polymarket link is an event with several markets: name of the market.' },
        kalshi_url: { type: 'string', maxLength: 500, description: 'Link to the Kalshi market about the same event.' },
        kalshi_market: { type: 'string', maxLength: 200, optional: true, description: 'If the Kalshi link is an event with several markets: name or ticker of the market, e.g. KXFEDDECISION-27JAN-H0.' },
        budget: { type: 'number', min: 0, exclusiveMin: true, description: 'Most you want to spend on both sides together, fees included, in dollars.' },
    },
    async run(i) {
        const [pm, ks] = await Promise.all([loadMarket(i.polymarket_url, i.polymarket_market), loadMarket(i.kalshi_url, i.kalshi_market)]);
        if (pm.platform !== 'polymarket')
            throw new ToolError('polymarket_url must be a polymarket.com link.');
        if (ks.platform !== 'kalshi')
            throw new ToolError('kalshi_url must be a kalshi.com link.');
        const pmFee = feeInputFor(pm, 'taker');
        const ksFee = feeInputFor(ks, 'taker');
        const combos = [
            { name: 'Yes on Polymarket + No on Kalshi', yes: { m: pm, fee: pmFee }, no: { m: ks, fee: ksFee } },
            { name: 'Yes on Kalshi + No on Polymarket', yes: { m: ks, fee: ksFee }, no: { m: pm, fee: pmFee } },
        ].map((c) => {
            const ya = c.yes.m.quotes.yes;
            const na = c.no.m.quotes.no;
            if (ya.ask === null || na.ask === null)
                return { name: c.name, available: false, reason: `No offer for ${ya.ask === null ? `Yes on ${c.yes.m.platform}` : `No on ${c.no.m.platform}`}.` };
            // Kalshi trades whole contracts; Polymarket trades in 0.01 shares, but pairs are whole numbers here.
            const depth = Math.floor(Math.min(ya.askSize, na.askSize) + 1e-9);
            const r = arbCalc({ fee: c.yes.fee, price: ya.ask }, { fee: c.no.fee, price: na.ask }, i.budget, depth);
            return {
                name: c.name,
                available: true,
                yes_platform: c.yes.m.platform,
                yes_ask_cents: cents(ya.ask),
                no_platform: c.no.m.platform,
                no_ask_cents: cents(na.ask),
                pair_cost_usd: round(1 - r.perPair, 5),
                profit_per_pair_usd: round(r.perPair, 5),
                is_arbitrage: r.perPair > 0,
                pairs_at_best_price: depth,
                pairs_within_budget: r.pairs,
                total_cost_usd: round(r.totalCost, 4),
                yes_fee_usd: round(r.yesFee, 5),
                no_fee_usd: round(r.noFee, 5),
                payout_either_way_usd: round(r.payout, 2),
                profit_usd: round(r.profit, 4),
                return_pct: pct(r.return),
                _state: { yp: c.yes.m.platform, ypr: q(ya.ask * 100), np: c.no.m.platform, npr: q(na.ask * 100) },
            };
        });
        const open = combos.filter((c) => c.available);
        if (open.length === 0)
            throw new ToolError(`Neither combination has offers on both sides right now: ${combos.map((c) => ('reason' in c ? c.reason : '')).join(' ')}`);
        const best = open.reduce((a, b) => (b.profit_per_pair_usd > a.profit_per_pair_usd ? b : a));
        const strip = (c) => {
            if (!c.available)
                return c;
            const { _state, ...rest } = c;
            return rest;
        };
        return {
            polymarket: marketOut(pm),
            kalshi: marketOut(ks),
            best: strip(best),
            other: combos.filter((c) => c !== best).map(strip),
            verdict: best.is_arbitrage
                ? `Arbitrage: ${best.name} costs $${best.pair_cost_usd} per pair including fees and pays $1.00 either way.`
                : `No arbitrage: the cheaper combination (${best.name}) costs $${best.pair_cost_usd} per pair including fees, more than the $1.00 it pays.`,
            warning: 'Both markets must resolve under the same rules (same event, same deadline, same source). Compare the rules on both platforms before buying; if they differ, both sides can lose. Prices move, and only the shares at the best price are counted.',
            calculator: toolLink('arbitrage', { ...best._state, cat: pmFee.category, budget: q(i.budget) }),
            disclaimer: DISCLAIMER,
        };
    },
});
// ---------- Calculators ----------
const feeRates = defineTool({
    name: 'fee_rates',
    title: 'Fee rates of Polymarket and Kalshi',
    description: 'All taker and maker fee rates of Polymarket (by category) and Kalshi, with the source page and when they were last checked. The fee is shares × rate × price × (1 − price). Use this to look up rates; to price a trade, use fee_calculator or analyze_market.',
    params: {
        platform: { type: 'string', enum: ['polymarket', 'kalshi'], optional: true, description: 'Only this platform. Default both.' },
    },
    async run(i) {
        const polymarket = {
            formula: 'fee = shares × rate × price × (1 − price), rounded to 5 decimal places; makers pay nothing',
            rates: CATEGORIES.map((c) => ({ category: c, label: CATEGORY_LABELS[c], taker_rate: POLYMARKET_RATES[c], maker_rate: 0 })),
            applies: 'These category rates apply when no market is given. For a specific market (analyze_market, find_arbitrage) the server uses the taker rate the Polymarket API reports for that market.',
            source: FEE_SOURCES.polymarket,
            last_checked: FEES_AS_OF,
        };
        const kalshi = {
            formula: 'fee = multiplier × rate × contracts × price × (1 − price), rounded up per order',
            rates: [
                { order: 'taker', rate: KALSHI_TAKER_RATE, applies_to: 'all series' },
                { order: 'maker', rate: KALSHI_MAKER_RATE, applies_to: 'only series with maker fees; other series charge makers nothing' },
            ],
            multiplier: 'Set per series, usually 1; some series use 0.5 or 0',
            rounding: `Rounded up per order to $${KALSHI_ROUNDING} (accounts held directly at Kalshi)`,
            source: FEE_SOURCES.kalshi,
            last_checked: FEES_AS_OF,
        };
        return {
            ...(i.platform !== 'kalshi' ? { polymarket } : {}),
            ...(i.platform !== 'polymarket' ? { kalshi } : {}),
            calculator: toolLink('fee', {}),
        };
    },
});
const feeCalculator = defineTool({
    name: 'fee_calculator',
    title: 'Fee calculator',
    description: 'Fee, total cost and break-even chance of a trade on Polymarket or Kalshi for a price and a size, plus profit if your side wins and loss if it loses. Same calculation as the fee calculator on oddstoedge.com. Use this when you pass the price yourself and need cost, not edge; for a market link use analyze_market, for profit at your own estimate use expected_value.',
    params: {
        platform: common.platform,
        category: common.category,
        order: common.order,
        price: common.price,
        size: { type: 'number', min: 0, exclusiveMin: true, description: 'Size of the trade: number of shares, or dollars if unit is dollars.' },
        unit: { type: 'string', enum: ['shares', 'dollars'], optional: true, description: 'Unit of size: shares or dollars. Default shares.' },
        multiplier: common.multiplier,
    },
    async run(i) {
        const o = feeIn(i.platform, i.category, i.order, i.multiplier);
        const unit = i.unit === 'dollars' ? 'dollars' : 'shares';
        return {
            inputs: { platform: o.platform, ...(o.platform === 'polymarket' ? { category: o.category } : { multiplier: o.multiplier }), order: o.role, price_cents: i.price, size: i.size, unit },
            rate: rateOf(o),
            ...feeOut(o, i.price / 100, i.size, unit),
            calculator: toolLink('fee', { ...feeState(o), price: q(i.price), unit, size: q(i.size) }),
        };
    },
});
const oddsConverter = defineTool({
    name: 'odds_converter',
    title: 'Odds converter',
    description: 'Converts a prediction market price, a probability, decimal, American or fractional odds into all the other formats, with the payout and profit of a $100 stake. No fees and no market data: use it only to translate formats.',
    params: {
        from: { type: 'string', enum: ['price', 'probability', 'decimal', 'american', 'fractional'], description: 'Format of value: price (cents), probability (percent), decimal (e.g. 2.5), american (e.g. +150 or -200) or fractional (e.g. 3/2).' },
        value: { type: 'string', maxLength: 30, description: 'The value to convert, e.g. 62, 2.5, +150 or 3/2.' },
    },
    async run(i) {
        const format = i.from;
        const p = probabilityFrom(format, i.value);
        if (p === undefined || !(p > 0 && p < 1))
            throw new ToolError(`«${i.value}» is not a valid ${format} value.`);
        const r = oddsCalc(p, format, i.value);
        const american = Math.round(r.american);
        return {
            probability_pct: pct(r.probability),
            price_cents: pct(r.probability),
            decimal: round(r.decimal, 3),
            american: american > 0 ? `+${american}` : String(american),
            fractional: `${round(r.fraction[0], 2)}/${round(r.fraction[1], 2)}`,
            payout_per_100_usd: round(r.payoutPer100, 2),
            profit_per_100_usd: round(r.profitPer100, 2),
            calculator: toolLink('odds', { from: format, v: i.value }),
        };
    },
});
const expectedValue = defineTool({
    name: 'expected_value',
    title: 'Expected value calculator',
    description: 'Expected profit, edge and expected return of a trade at your own estimate, after fees. Same calculation as the expected value calculator on oddstoedge.com. Use this when you pass the price yourself and want to know if the trade is worth it; for a market link use analyze_market, for how much to stake use kelly_stake.',
    params: {
        platform: common.platform,
        category: common.category,
        order: common.order,
        price: common.price,
        size: { type: 'number', min: 0, exclusiveMin: true, description: 'Size of the trade: number of shares, or dollars if unit is dollars.' },
        unit: { type: 'string', enum: ['shares', 'dollars'], optional: true, description: 'Unit of size: shares or dollars. Default shares.' },
        estimate: common.estimate,
        multiplier: common.multiplier,
    },
    async run(i) {
        const o = feeIn(i.platform, i.category, i.order, i.multiplier);
        const unit = i.unit === 'dollars' ? 'dollars' : 'shares';
        const r = evCalc(o, i.price / 100, i.size, unit, i.estimate / 100);
        return {
            inputs: { platform: o.platform, ...(o.platform === 'polymarket' ? { category: o.category } : { multiplier: o.multiplier }), order: o.role, price_cents: i.price, size: i.size, unit, estimate_pct: i.estimate },
            expected_profit_usd: round(r.expectedProfit, 4),
            edge_points: round(r.edgePoints, 2),
            expected_return_pct: pct(r.expectedReturn),
            ...feeOut(o, i.price / 100, i.size, unit),
            calculator: toolLink('ev', { ...feeState(o), price: q(i.price), unit, size: q(i.size), est: q(i.estimate) }),
        };
    },
});
const kellyStake = defineTool({
    name: 'kelly_stake',
    title: 'Kelly calculator',
    description: 'Stake for your bankroll and estimate by the Kelly formula, with the fee added to the price: full, half, quarter and tenth Kelly in percent and dollars, and whole shares for the chosen fraction. Same calculation as the Kelly calculator on oddstoedge.com. Use this when you pass the price yourself and want a stake size; for a market link use analyze_market, for how a stake rule plays out over many trades use monte_carlo.',
    params: {
        bankroll: { type: 'number', min: 0, exclusiveMin: true, description: 'Your bankroll in dollars.' },
        platform: common.platform,
        category: common.category,
        order: common.order,
        price: common.price,
        estimate: common.estimate,
        fraction: { type: 'string', enum: ['full', 'half', 'quarter', 'tenth'], optional: true, description: 'Kelly fraction to stake: full, half, quarter or tenth. Default quarter.' },
        multiplier: common.multiplier,
    },
    async run(i) {
        const o = feeIn(i.platform, i.category, i.order, i.multiplier);
        const fraction = (i.fraction ?? 'quarter');
        const r = kellyCalc(i.bankroll, i.price / 100, i.estimate / 100, fraction, o);
        return {
            price_incl_fee_cents: round(r.price * 100, 4),
            has_edge: r.edge,
            fraction,
            stake_usd: r.stake,
            shares: r.shares,
            share_of_bankroll_pct: pct(r.fraction),
            tiers: kellyOut(r.full, i.bankroll),
            ...(r.full > KELLY_WARN ? { warning: 'Full Kelly is above 25% of your bankroll. Small errors in your estimate lead to large losses at this size.' } : {}),
            ...(!r.edge ? { note: 'No edge: your estimate is not above the price including the fee, so Kelly stakes nothing.' } : {}),
            calculator: toolLink('kelly', { bankroll: q(i.bankroll), ...feeState(o), price: q(i.price), est: q(i.estimate), frac: fraction }),
        };
    },
});
const monteCarlo = defineTool({
    name: 'monte_carlo',
    title: 'Monte Carlo simulator',
    description: `Simulates many runs of the same strategy (price, estimate, stake rule) over a number of trades and returns the spread of outcomes: median end, chance of a profit, chance of losing half, percentiles 5, 25, 50, 75 and 95 of the end bankroll, median drawdown and longest losing streak. At most ${MCP_MAX_SIMS} runs, and runs × trades at most ${MC_MAX_WORK.toLocaleString('en-US')} (more runs are reduced; the result states the values used). Same inputs return the same result. At most 10 calls per minute.`,
    params: {
        bankroll: { type: 'number', min: 1, max: 1e12, description: 'Starting bankroll in dollars.' },
        trades: { type: 'number', min: 1, max: MAX_TRADES, integer: true, description: `Number of trades per run, at most ${MAX_TRADES}.` },
        price: { type: 'number', min: 0, max: 100, exclusiveMin: true, exclusiveMax: true, description: 'Average price per share in cents, e.g. 41.' },
        estimate: { type: 'number', min: 0, max: 100, description: 'Chance in percent that a trade wins, e.g. 45.' },
        fees: {
            type: 'string',
            optional: true,
            enum: ['none', 'kalshi', ...CATEGORIES.map((c) => `polymarket-${c}`)],
            description: 'Fee every trade pays (taker): none, kalshi, or polymarket-<category> such as polymarket-sports. Default polymarket-sports.',
        },
        rule: { type: 'string', enum: ['fixed', 'pct', 'kelly'], optional: true, description: 'Stake rule: fixed (dollars per trade), pct (percent of the current bankroll) or kelly (a Kelly fraction). Default pct.' },
        stake: { type: 'number', min: 0, exclusiveMin: true, optional: true, description: 'Dollars per trade for fixed, percent of the bankroll for pct (e.g. 2). Not used for kelly. Default 2.' },
        kelly_fraction: { type: 'string', enum: ['full', 'half', 'quarter', 'tenth'], optional: true, description: 'Kelly fraction for rule kelly. Default quarter.' },
        simulations: { type: 'number', min: 1, max: MCP_MAX_SIMS, integer: true, optional: true, description: `Number of runs, at most ${MCP_MAX_SIMS}; reduced if runs × trades exceeds ${MC_MAX_WORK.toLocaleString('en-US')}. Default 1000.` },
    },
    async run(i, ctx) {
        const rule = (i.rule ?? 'pct');
        const stake = i.stake ?? 2;
        if (rule === 'pct' && stake > 100)
            throw new ToolError('stake: for rule pct, the stake is a percent of the bankroll and must be at most 100.');
        const feesValue = i.fees ?? 'polymarket-sports';
        const kelly = (i.kelly_fraction ?? 'quarter');
        const requested = i.simulations ?? 1000;
        // Runs × trades at most 400,000; above that, the runs are reduced.
        const sims = capSims(requested, i.trades);
        const params = { bankroll: i.bankroll, trades: i.trades, price: i.price / 100, estimate: i.estimate / 100, fees: feesFrom(feesValue), rule, stake: rule === 'kelly' ? 0 : stake, kelly, sims };
        const key = JSON.stringify(params);
        let r = ctx.noCache ? undefined : await getCached('monte-carlo', key);
        const cached = r !== undefined;
        if (!r) {
            const seed = seedFrom(key);
            if (ctx.simulator) {
                try {
                    r = await ctx.simulator.run(params, seed);
                }
                catch (e) {
                    console.error('MCP: Monte Carlo aborted', e.message);
                    throw new ToolError(`The simulation was stopped because it needed too much computing time (${sims} runs × ${i.trades} trades). Please try again with fewer runs or fewer trades.`);
                }
            }
            else {
                r = mcSummary(params, seed);
            }
            if (!ctx.noCache)
                await putCached('monte-carlo', key, r);
        }
        const notes = [];
        if (sims < requested) {
            notes.push(`Runs × trades is limited to ${MC_MAX_WORK.toLocaleString('en-US')} per call, so ${requested} runs were reduced to ${sims} runs of ${i.trades} trades.`);
        }
        return {
            runs: r.sims,
            trades: r.trades,
            ...(sims < requested ? { requested_runs: requested } : {}),
            median_end_usd: round(r.medianEnd, 2),
            chance_of_profit_pct: pct(r.pProfit, 1),
            chance_of_losing_half_pct: pct(r.pHalf, 1),
            end_bankroll_percentiles_usd: {
                p5: round(r.percentiles.p5, 2),
                p25: round(r.percentiles.p25, 2),
                p50: round(r.percentiles.p50, 2),
                p75: round(r.percentiles.p75, 2),
                p95: round(r.percentiles.p95, 2),
            },
            median_max_drawdown_pct: pct(r.medianDrawdown, 1),
            median_longest_losing_streak: r.medianStreak,
            break_even_chance_per_trade_pct: pct(r.breakEven),
            seed_note: 'The random seed is derived from the inputs, so the same inputs always return the same result.',
            cached,
            ...(notes.length ? { notes } : {}),
            calculator: toolLink('montecarlo', {
                bankroll: q(i.bankroll),
                trades: String(i.trades),
                price: q(i.price),
                est: q(i.estimate),
                fees: feesValue,
                rule,
                stake: q(stake),
                frac: kelly,
                sims: String(sims),
            }),
        };
    },
});
export const TOOLS = [analyzeMarket, findArbitrage, feeRates, feeCalculator, oddsConverter, expectedValue, kellyStake, monteCarlo];
export const TOOL_NAMES = TOOLS.map((t) => t.name);
