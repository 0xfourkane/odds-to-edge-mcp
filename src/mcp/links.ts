/**
 * Links from the MCP tools to the calculators on oddstoedge.com, with the inputs in the query string. The parameter
 * names and start values are the ones the calculator pages use; a link only carries values that differ from them.
 */
import { DEFAULT_CATEGORY } from '../calc/fees.ts';

export const SITE_ORIGIN = 'https://oddstoedge.com';

export const CALCULATOR_IDS = ['fee', 'odds', 'ev', 'kelly', 'arbitrage', 'montecarlo'] as const;
export type CalculatorId = (typeof CALCULATOR_IDS)[number];

/** Last part of the English page URL /en/tools/<slug>/. */
export const CALCULATOR_SLUGS: Record<CalculatorId, string> = {
  fee: 'fee-calculator',
  odds: 'odds-converter',
  ev: 'expected-value-calculator',
  kelly: 'kelly-calculator',
  arbitrage: 'arbitrage-calculator',
  montecarlo: 'monte-carlo-simulator',
};

/** Start values of each calculator page, keyed by URL parameter. */
export const CALCULATOR_DEFAULTS: Record<CalculatorId, Record<string, string>> = {
  fee: { platform: 'polymarket', cat: DEFAULT_CATEGORY, order: 'taker', price: '41', unit: 'shares', size: '100', m: '1' },
  odds: { from: 'price', v: '62' },
  ev: { platform: 'polymarket', cat: DEFAULT_CATEGORY, order: 'taker', price: '41', unit: 'shares', size: '100', est: '45', m: '1' },
  kelly: { bankroll: '1000', platform: 'polymarket', cat: DEFAULT_CATEGORY, order: 'taker', price: '41', est: '45', frac: 'quarter', m: '1' },
  arbitrage: { yp: 'polymarket', ypr: '44', cat: DEFAULT_CATEGORY, np: 'kalshi', npr: '52', budget: '1000' },
  montecarlo: {
    bankroll: '1000',
    trades: '200',
    price: '41',
    est: '45',
    fees: `polymarket-${DEFAULT_CATEGORY}`,
    rule: 'pct',
    stake: '2',
    frac: 'quarter',
    sims: '1000',
  },
};

/** Link to a calculator page; only values that differ from the start value, as the page writes them itself. */
export function toolLink(id: CalculatorId, state: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [k, d] of Object.entries(CALCULATOR_DEFAULTS[id])) {
    const v = state[k];
    if (v !== undefined && v !== d) params.set(k, v);
  }
  const search = params.toString();
  return `${SITE_ORIGIN}/en/tools/${CALCULATOR_SLUGS[id]}/${search ? `?${search}` : ''}`;
}
