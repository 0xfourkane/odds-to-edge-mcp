/**
 * Calculation core (no DOM), shared by the MCP tools and the calculator pages on oddstoedge.com.
 * Prices in dollars (0.41), probabilities as fractions (0.45), amounts in dollars.
 */
import { feePerShare, orderFee, type FeeInput } from './fees.ts';

export type SizeUnit = 'shares' | 'dollars';

/** Shares from the input: dollars are converted without fees, Kalshi whole contracts only, Polymarket to 0.01. */
export function sharesFrom(size: number, unit: SizeUnit, price: number, platform: FeeInput['platform']): number {
  if (unit === 'shares') return size;
  if (price <= 0) return 0;
  const raw = size / price;
  return platform === 'kalshi' ? Math.floor(raw + 1e-9) : Math.floor(raw * 100 + 1e-9) / 100;
}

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

export function feeCalc(o: FeeInput, price: number, size: number, unit: SizeUnit): FeeResult {
  const shares = sharesFrom(size, unit, price, o.platform);
  const stake = shares * price;
  const fee = shares > 0 ? orderFee(o, shares, price) : 0;
  const totalCost = stake + fee;
  const payout = shares;
  const profit = payout - stake;
  return {
    shares,
    stake,
    fee,
    totalCost,
    breakEven: payout > 0 ? totalCost / payout : 0,
    feePerShare: shares > 0 ? fee / shares : 0,
    feeOfStake: stake > 0 ? fee / stake : 0,
    feeOfProfit: profit > 0 ? fee / profit : 0,
    payout,
    ifWin: payout - totalCost,
    ifLose: -totalCost,
  };
}

export interface EvResult extends FeeResult {
  expectedProfit: number;
  /** Estimate minus break-even, in percentage points. */
  edgePoints: number;
  expectedReturn: number;
}

export function evCalc(o: FeeInput, price: number, size: number, unit: SizeUnit, estimate: number): EvResult {
  const f = feeCalc(o, price, size, unit);
  const expectedProfit = estimate * f.payout - f.totalCost;
  return {
    ...f,
    expectedProfit,
    edgePoints: (estimate - f.breakEven) * 100,
    expectedReturn: f.totalCost > 0 ? expectedProfit / f.totalCost : 0,
  };
}

// ---------- Odds ----------

export type OddsFormat = 'price' | 'probability' | 'decimal' | 'american' | 'fractional';
export const ODDS_FORMATS: OddsFormat[] = ['price', 'probability', 'decimal', 'american', 'fractional'];

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Fraction a/b, reduced; non-integers via continued fraction with denominator up to 100. */
export function toFraction(x: number): [number, number] {
  if (!(x > 0) || !Number.isFinite(x)) return [0, 1];
  let [h0, h1, k0, k1] = [0, 1, 1, 0];
  let v = x;
  for (let i = 0; i < 20; i++) {
    const a = Math.floor(v);
    const [h2, k2] = [a * h1 + h0, a * k1 + k0];
    if (k2 > 100) break;
    [h0, h1, k0, k1] = [h1, h2, k1, k2];
    if (Math.abs(h1 / k1 - x) < 1e-9 || v - a < 1e-12) break;
    v = 1 / (v - a);
  }
  const g = gcd(h1, k1) || 1;
  return [h1 / g, k1 / g];
}

/** Parse fractional odds "19/31", "5-2" or "2.5": profit per stake. */
export function parseFraction(text: string): number | undefined {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(?:[/:-]\s*(\d+(?:[.,]\d+)?))?\s*$/.exec(text);
  if (!m) return undefined;
  const a = Number(m[1]!.replace(',', '.'));
  const b = m[2] ? Number(m[2].replace(',', '.')) : 1;
  return b > 0 && a > 0 ? a / b : undefined;
}

/** Probability (fraction) from the input, or undefined for an invalid value. */
export function probabilityFrom(format: OddsFormat, value: string): number | undefined {
  if (format === 'fractional') {
    const r = parseFraction(value);
    return r === undefined ? undefined : 1 / (1 + r);
  }
  const n = Number(value.replace(',', '.').replace(/[−–]/g, '-').trim());
  if (!Number.isFinite(n) || value.trim() === '') return undefined;
  switch (format) {
    case 'price':
    case 'probability':
      return n > 0 && n < 100 ? n / 100 : undefined;
    case 'decimal':
      return n > 1 ? 1 / n : undefined;
    case 'american':
      if (n >= 100) return 100 / (n + 100);
      if (n <= -100) return -n / (-n + 100);
      return undefined;
  }
}

export interface OddsResult {
  probability: number;
  decimal: number;
  american: number;
  fraction: [number, number];
  payoutPer100: number;
  profitPer100: number;
}

export function oddsCalc(p: number, format: OddsFormat, value: string): OddsResult {
  const decimal = 1 / p;
  const american = p > 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p;
  // Reduce whole numbers exactly (62¢ → 38/62 → 19/31), approximate everything else via continued fraction.
  const whole = /^\s*(\d+)\s*[/:-]\s*(\d+)\s*$/.exec(value);
  const cents = Number(value.replace(',', '.'));
  let ratio: [number, number] | undefined;
  if (format === 'fractional' && whole) ratio = [Number(whole[1]), Number(whole[2])];
  else if ((format === 'price' || format === 'probability') && Number.isInteger(cents)) ratio = [100 - cents, cents];
  const g = ratio ? gcd(ratio[0], ratio[1]) || 1 : 1;
  const fraction: [number, number] = ratio ? [ratio[0] / g, ratio[1] / g] : toFraction((1 - p) / p);
  return { probability: p, decimal, american, fraction, payoutPer100: 100 * decimal, profitPer100: 100 * (decimal - 1) };
}

// ---------- Kelly ----------

export const KELLY_FRACTIONS = { full: 1, half: 0.5, quarter: 0.25, tenth: 0.1 } as const;
/** From this share of the bankroll on, the Kelly calculator shows a warning below the result. */
export const KELLY_WARN = 0.25;
export type KellyFraction = keyof typeof KELLY_FRACTIONS;

/** Full Kelly (share of bankroll): (estimate − price) ÷ (1 − price); 0 if negative. */
export function kellyFull(estimate: number, price: number): number {
  if (!(price > 0 && price < 1)) return 0;
  return Math.max(0, (estimate - price) / (1 - price));
}

export interface KellyResult {
  /** Price including fee per share, used for the calculation. */
  price: number;
  edge: boolean;
  full: number;
  fraction: number;
  stake: number;
  shares: number;
  tiers: Record<KellyFraction, { share: number; stake: number }>;
}

/** Amounts are rounded to cents before shares are derived (as one would enter the stake). */
const cents = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** price: price without fee; with fee, the calculator adds the fee per share itself. */
export function kellyCalc(
  bankroll: number,
  rawPrice: number,
  estimate: number,
  fraction: KellyFraction,
  fee?: FeeInput,
): KellyResult {
  const price = rawPrice + (fee ? feePerShare(fee, rawPrice) : 0);
  const full = kellyFull(estimate, price);
  const tiers = Object.fromEntries(
    (Object.keys(KELLY_FRACTIONS) as KellyFraction[]).map((k) => {
      const share = full * KELLY_FRACTIONS[k];
      return [k, { share, stake: cents(share * bankroll) }];
    }),
  ) as KellyResult['tiers'];
  const stake = tiers[fraction].stake;
  return {
    price,
    edge: full > 0,
    full,
    fraction: tiers[fraction].share,
    stake,
    shares: price > 0 ? Math.floor(stake / price + 1e-9) : 0,
    tiers,
  };
}

// ---------- Arbitrage ----------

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

function arbAt(yes: ArbSide, no: ArbSide, n: number) {
  const yesCost = n * yes.price;
  const noCost = n * no.price;
  const yesFee = n > 0 ? orderFee(yes.fee, n, yes.price) : 0;
  const noFee = n > 0 ? orderFee(no.fee, n, no.price) : 0;
  return { yesCost, noCost, yesFee, noFee, totalCost: yesCost + noCost + yesFee + noFee };
}

/**
 * Largest number of whole pairs whose cost including fees is at most the budget. maxPairs adds a further cap, e.g.
 * the quantity at the best price in the order book (MCP tool find_arbitrage).
 */
export function arbCalc(yes: ArbSide, no: ArbSide, budget: number, maxPairs = Infinity): ArbResult {
  const one = arbAt(yes, no, 1);
  const unit = one.totalCost;
  let n = unit > 0 ? Math.min(Math.floor(budget / unit), Math.floor(maxPairs)) : 0;
  // Kalshi rounds up per order: large orders are slightly cheaper per pair than a single pair.
  while (n > 0 && arbAt(yes, no, n).totalCost > budget + 1e-9) n--;
  while (unit > 0 && n + 1 <= maxPairs && arbAt(yes, no, n + 1).totalCost <= budget + 1e-9) n++;
  const at = arbAt(yes, no, n);
  const profit = n - at.totalCost;
  return {
    pairs: n,
    ...at,
    payout: n,
    profit,
    return: at.totalCost > 0 ? profit / at.totalCost : 0,
    perPair: 1 - unit,
    pairCost: n > 0 ? at.totalCost / n : unit,
  };
}
