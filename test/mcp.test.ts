import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleMcp } from '../src/mcp/handler.ts';
import { categoryFromFeeType, choose, clearCache, parseMarketUrl } from '../src/mcp/markets.ts';
import { handleMessage, SERVER_ICONS, validate } from '../src/mcp/protocol.ts';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/mcp/tools.ts';
import { toolLink } from '../src/mcp/links.ts';
import { SERVER_VERSION } from '../src/version.ts';
import { capSims, MC_MAX_WORK } from '../src/mcp/simulation.ts';
import { clearResultCache } from '../src/mcp/result-cache.ts';
import { admit, counterName } from '../src/mcp/mc-limiter.ts';
import { feeInputFor, type MarketData } from '../src/mcp/markets.ts';
import { orderFee } from '../src/calc/fees.ts';
import { feeCalc } from '../src/calc/calc.ts';

// Mocked API responses: the tests never call Polymarket or Kalshi.
const PM_EVENT = {
  slug: 'fed-dec',
  title: 'Fed Decision in December?',
  category: 'Economics',
  markets: [
    { question: 'No change?', slug: 'no-change', groupItemTitle: 'No change', closed: false, active: true, acceptingOrders: true, outcomes: '["Yes","No"]', clobTokenIds: '["t-yes","t-no"]', feesEnabled: true, feeType: 'economics_fees', feeSchedule: { rate: 0.01 }, events: [{ slug: 'fed-dec', title: 'Fed Decision in December?', category: 'Economics' }] },
    { question: '25 bps cut?', slug: 'cut-25', groupItemTitle: '25 bps decrease', closed: false, active: true, acceptingOrders: true, outcomes: '["Yes","No"]', clobTokenIds: '["c-yes","c-no"]', feesEnabled: true, feeType: 'economics_fees' },
    { question: 'Old one?', slug: 'old', groupItemTitle: 'Old', closed: true },
  ],
};
const BOOKS: Record<string, object> = {
  't-yes': { bids: [{ price: '0.40', size: '50' }, { price: '0.39', size: '10' }], asks: [{ price: '0.45', size: '5' }, { price: '0.44', size: '300' }] },
  't-no': { bids: [{ price: '0.55', size: '40' }], asks: [{ price: '0.60', size: '200' }, { price: '0.58', size: '120' }] },
};
const KS_MARKET = {
  ticker: 'KXFED-26DEC-H0',
  event_ticker: 'KXFED-26DEC',
  title: 'Will the Fed hold?',
  status: 'active',
  market_type: 'binary',
  yes_bid_dollars: '0.4000',
  yes_ask_dollars: '0.4200',
  no_bid_dollars: '0.5800',
  no_ask_dollars: '0.6000',
  yes_bid_size_fp: '150.00',
  yes_ask_size_fp: '80.00',
};

function mockFetch(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const f = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const body = (() => {
      for (const [k, v] of Object.entries(overrides)) if (url.includes(k)) return v;
      if (url.includes('/markets?slug=no-change')) return [PM_EVENT.markets[0]];
      if (url.includes('/markets?slug=')) return [];
      if (url.includes('/events?slug=fed-dec')) return [PM_EVENT];
      if (url.includes('/events?slug=')) return [];
      if (url.includes('/book?token_id=')) return BOOKS[new URL(url).searchParams.get('token_id')!] ?? { bids: [], asks: [] };
      if (url.endsWith('/markets/KXFED-26DEC-H0')) return { market: KS_MARKET };
      if (url.includes('/markets/')) return null;
      if (url.includes('/events/KXFED-26DEC')) return { event: { event_ticker: 'KXFED-26DEC', series_ticker: 'KXFED', title: 'Fed in Dec?', markets: [KS_MARKET, { ...KS_MARKET, ticker: 'KXFED-26DEC-C25', yes_sub_title: 'Cut 25bps' }] } };
      if (url.includes('/series/KXFED')) return { series: { ticker: 'KXFED', title: 'Fed', category: 'Economics', fee_type: 'quadratic', fee_multiplier: 1 } };
      return null;
    })();
    if (body === null) return new Response('not found', { status: 404 });
    if (typeof body === 'number') return new Response('err', { status: body });
    return Response.json(body);
  });
  vi.stubGlobal('fetch', f);
  return calls;
}

async function call(name: string, args: object) {
  const r = (await handleMessage(TOOLS, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as {
    result: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, any> };
  };
  return { error: r.result.isError ? r.result.content[0]!.text : null, out: r.result.structuredContent ?? {} };
}

beforeEach(() => {
  clearCache();
  clearResultCache();
});
afterEach(() => vi.unstubAllGlobals());

describe('Parsing market links', () => {
  it('Polymarket: event, market, language prefix', () => {
    expect(parseMarketUrl('https://polymarket.com/event/fed-dec/no-change?tid=1')).toEqual({ platform: 'polymarket', eventSlug: 'fed-dec', marketSlug: 'no-change' });
    expect(parseMarketUrl('polymarket.com/de/event/fed-dec')).toEqual({ platform: 'polymarket', eventSlug: 'fed-dec', marketSlug: null });
    expect(parseMarketUrl('https://www.polymarket.com/market/no-change')).toEqual({ platform: 'polymarket', eventSlug: null, marketSlug: 'no-change' });
  });
  it('Kalshi: last path segment is the ticker', () => {
    expect(parseMarketUrl('https://kalshi.com/markets/kxfed/fed-meeting/kxfed-26dec')).toEqual({ platform: 'kalshi', ticker: 'KXFED-26DEC' });
  });
  it('other sites and broken links: clear message', () => {
    expect(() => parseMarketUrl('https://example.com/event/x')).toThrow(/Only links to polymarket.com and kalshi.com/);
    expect(() => parseMarketUrl('https://polymarket.com/sports')).toThrow(/does not point to a market/);
    expect(() => parseMarketUrl('https://kalshi.com/')).toThrow(/does not point to a market/);
  });
});

describe('Polymarket fee type → fee table category', () => {
  it('known types, no fee, new variants', () => {
    expect(categoryFromFeeType('sports_fees_v3', true)).toBe('sports');
    expect(categoryFromFeeType('crypto_btc_5m_15m_fees', true)).toBe('crypto-updown');
    expect(categoryFromFeeType('politics_elections_fees', true)).toBe('elections');
    expect(categoryFromFeeType(null, false)).toBe('geopolitics');
    expect(categoryFromFeeType('zero_fees', true)).toBe('geopolitics');
    expect(categoryFromFeeType('weather_fees_v9', true)).toBe('weather');
    expect(categoryFromFeeType('unknown_thing', true)).toBeNull();
  });
  it('choosing a market: exact before partial match, ambiguous gives nothing', () => {
    const items = ['No change', '25 bps decrease', '50 bps decrease'];
    expect(choose(items, 'no change', (x) => [x])).toBe('No change');
    expect(choose(items, '25', (x) => [x])).toBe('25 bps decrease');
    expect(choose(items, 'decrease', (x) => [x])).toBeUndefined();
  });
});

describe('Protocol', () => {
  it('initialize, tools/list with eight tools, notification without response', async () => {
    const init = (await handleMessage(TOOLS, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })) as any;
    expect(init.result.protocolVersion).toBe('2025-06-18');
    expect(init.result.serverInfo.name).toBe('odds-to-edge');
    // Icons as in ./server.json
    expect(init.result.serverInfo.icons).toEqual(SERVER_ICONS);
    expect(JSON.parse(readFileSync('server.json', 'utf-8')).icons).toEqual(SERVER_ICONS);
    const list = (await handleMessage(TOOLS, { jsonrpc: '2.0', id: 2, method: 'tools/list' })) as any;
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(['analyze_market', 'find_arbitrage', 'fee_rates', 'fee_calculator', 'odds_converter', 'expected_value', 'kelly_stake', 'monte_carlo']);
    for (const t of list.result.tools) expect(t.inputSchema.type).toBe('object');
    expect(await handleMessage(TOOLS, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  });
  it('input validation: required, range, enum, number as string', () => {
    const params = { price: { type: 'number', min: 0, max: 100, exclusiveMin: true, exclusiveMax: true, description: '' }, side: { type: 'string', enum: ['yes', 'no'], description: '' } } as const;
    expect(validate(params, { price: '41', side: 'YES' })).toEqual({ ok: true, input: { price: 41, side: 'yes' } });
    expect(validate(params, { price: 100, side: 'maybe' })).toEqual({ ok: false, errors: ['price: must be less than 100', 'side: must be one of yes, no'] });
    expect(validate(params, {})).toEqual({ ok: false, errors: ['price: required', 'side: required'] });
  });
  it('unknown tool: protocol error', async () => {
    const r = (await handleMessage(TOOLS, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope' } })) as any;
    expect(r.error.code).toBe(-32602);
  });
});

describe('Calculators: same numbers as the calculator pages', () => {
  it('fee_calculator: fee calculator defaults', async () => {
    const { out } = await call('fee_calculator', { platform: 'polymarket', price: 41, size: 100 });
    expect(out).toMatchObject({ fee_usd: 1.2095, total_cost_usd: 42.2095, break_even_pct: 42.21, calculator: 'https://oddstoedge.com/en/tools/fee-calculator/' });
  });
  it('fee_calculator: Kalshi rounded up, link with inputs', async () => {
    const { out } = await call('fee_calculator', { platform: 'kalshi', price: 52, size: 1010 });
    expect(out.fee_usd).toBe(17.6468);
    expect(out.calculator).toBe('https://oddstoedge.com/en/tools/fee-calculator/?platform=kalshi&price=52&size=1010');
  });
  it('expected_value and kelly_stake', async () => {
    expect((await call('expected_value', { platform: 'polymarket', price: 41, size: 100, estimate: 45 })).out).toMatchObject({ expected_profit_usd: 2.7905, edge_points: 2.79 });
    const k = (await call('kelly_stake', { bankroll: 1000, platform: 'polymarket', price: 41, estimate: 45 })).out;
    expect(k).toMatchObject({ stake_usd: 12.07, shares: 28 });
    expect(k.tiers.full.stake_usd).toBe(48.29);
    expect(k.tiers.tenth.stake_usd).toBe(4.83);
  });
  it('kelly_stake: warning above 25%', async () => {
    const k = (await call('kelly_stake', { bankroll: 1000, platform: 'kalshi', price: 20, estimate: 60, fraction: 'half' })).out;
    expect(k.warning).toMatch(/above 25%/);
  });
  it('odds_converter', async () => {
    const { out } = await call('odds_converter', { from: 'price', value: '62' });
    expect(out).toMatchObject({ probability_pct: 62, decimal: 1.613, american: '-163', fractional: '19/31' });
    expect((await call('odds_converter', { from: 'decimal', value: '0.5' })).error).toMatch(/not a valid decimal/);
  });
  it('fee_rates: source and check date per platform', async () => {
    const { out } = await call('fee_rates', {});
    expect(out.polymarket.rates).toHaveLength(14);
    expect(out.polymarket.source).toBe('https://docs.polymarket.com/trading/fees');
    expect(out.kalshi.rates[0]).toMatchObject({ order: 'taker', rate: 0.07 });
    expect((await call('fee_rates', { platform: 'kalshi' })).out.polymarket).toBeUndefined();
  });
  it('monte_carlo: percentiles, at most 2000 runs', async () => {
    const { out } = await call('monte_carlo', { bankroll: 1000, trades: 50, price: 41, estimate: 45, simulations: 200 });
    const p = out.end_bankroll_percentiles_usd;
    expect(p.p5).toBeLessThanOrEqual(p.p25);
    expect(p.p25).toBeLessThanOrEqual(p.p50);
    expect(p.p75).toBeLessThanOrEqual(p.p95);
    expect(out.runs).toBe(200);
    expect((await call('monte_carlo', { bankroll: 1000, trades: 50, price: 41, estimate: 45, simulations: 2001 })).error).toMatch(/simulations: must be at most 2000/);
  });
  it('toolLink: only values that differ from the defaults', () => {
    expect(toolLink('kelly', { bankroll: '1000', price: '41', frac: 'half' })).toBe('https://oddstoedge.com/en/tools/kelly-calculator/?frac=half');
  });
});

describe('analyze_market with mocked APIs', () => {
  it('Polymarket: event with several markets lists the markets', async () => {
    mockFetch();
    const { error } = await call('analyze_market', { url: 'https://polymarket.com/event/fed-dec', side: 'yes', estimate: 50 });
    expect(error).toMatch(/has 2 markets/);
    expect(error).toMatch(/No change/);
  });
  it('Polymarket: market chosen via market, ask from the CLOB, category fee', async () => {
    mockFetch();
    const { out, error } = await call('analyze_market', { url: 'https://polymarket.com/event/fed-dec', market: 'No change', side: 'yes', estimate: 50, bankroll: 2000 });
    expect(error).toBeNull();
    expect(out).toMatchObject({ bid_cents: 40, ask_cents: 44, shares_at_best_ask: 300, price_used_cents: 44 });
    expect(out.fee_terms).toMatchObject({ fee_category: 'economics', rate: 0.01, rate_source: 'Polymarket API for this market' });
    expect(out.notes ?? []).not.toContainEqual(expect.stringMatching(/reports a taker rate/));
    // 100 × 0.01 × 0.44 × 0.56 = 0.2464
    expect(out.fee_usd).toBe(0.2464);
    expect(out.kelly.quarter.stake_usd).toBeGreaterThan(0);
    expect(out.calculator).toContain('/en/tools/expected-value-calculator/?');
    expect(out.calculator).toContain('cat=economics');
    expect(out.calculator).toContain('price=44');
  });
  it('Polymarket: No side with an amount instead of shares', async () => {
    mockFetch();
    const { out } = await call('analyze_market', { url: 'https://polymarket.com/event/fed-dec/no-change', side: 'no', estimate: 50, amount_usd: 58 });
    expect(out.price_used_cents).toBe(58);
    expect(out.shares).toBe(100);
  });
  it('closed market: clear message', async () => {
    mockFetch({ '/markets?slug=no-change': [{ ...PM_EVENT.markets[0], closed: true }] });
    const { error } = await call('analyze_market', { url: 'https://polymarket.com/event/fed-dec/no-change', side: 'yes', estimate: 50 });
    expect(error).toMatch(/is closed and takes no orders/);
  });
  it('Kalshi: event link plus ticker, maker without a series maker fee', async () => {
    mockFetch();
    const { out, error } = await call('analyze_market', { url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec', market: 'KXFED-26DEC-H0', side: 'yes', estimate: 50, order: 'maker' });
    expect(error).toBeNull();
    expect(out.price_used_cents).toBe(40);
    expect(out.fee_usd).toBe(0);
    expect(out.notes.join(' ')).toMatch(/charges no maker fee/);
  });
  it('Kalshi: taker pays 0.07, rounded up', async () => {
    mockFetch();
    const { out } = await call('analyze_market', { url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec-h0', side: 'yes', estimate: 50 });
    // 0.07 × 100 × 0.42 × 0.58 = 1.7052
    expect(out.fee_usd).toBe(1.7052);
    expect(out.fee_terms).toMatchObject({ kalshi_fee_type: 'quadratic', multiplier: 1, rate: 0.07 });
  });
  it('API error: readable message', async () => {
    mockFetch({ '/series/': 503 });
    const { error } = await call('analyze_market', { url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec-h0', side: 'yes', estimate: 50 });
    expect(error).toMatch(/status 503/);
  });
  it('responses are cached for 10 seconds', async () => {
    const calls = mockFetch();
    await call('analyze_market', { url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec-h0', side: 'yes', estimate: 50 });
    const first = calls.length;
    await call('analyze_market', { url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec-h0', side: 'no', estimate: 50 });
    expect(calls.length).toBe(first);
  });
});

describe('find_arbitrage with mocked APIs', () => {
  it('best combination, pairs capped at the size at the best price', async () => {
    mockFetch();
    const { out, error } = await call('find_arbitrage', {
      polymarket_url: 'https://polymarket.com/event/fed-dec/no-change',
      kalshi_url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec-h0',
      budget: 100000,
    });
    expect(error).toBeNull();
    // Yes Polymarket 0.44 + No Kalshi 0.60 > 1; Yes Kalshi 0.42 + No Polymarket 0.58 = 1.00 before fees.
    expect(out.best.name).toBe('Yes on Kalshi + No on Polymarket');
    expect(out.best.is_arbitrage).toBe(false);
    // Yes ask size Kalshi 80, No ask size Polymarket 120 → 80 pairs
    expect(out.best.pairs_at_best_price).toBe(80);
    expect(out.best.pairs_within_budget).toBe(80);
    expect(out.warning).toMatch(/same rules/);
    expect(out.calculator).toContain('/en/tools/arbitrage-calculator/?');
  });
  it('wrong platform for a field', async () => {
    mockFetch();
    const { error } = await call('find_arbitrage', { polymarket_url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec-h0', kalshi_url: 'https://kalshi.com/markets/kxfed/fed/kxfed-26dec-h0', budget: 100 });
    expect(error).toMatch(/polymarket_url must be a polymarket.com link/);
  });
});

describe('Error messages: series link and closed event', () => {
  it('Kalshi series link: open events with name and link', async () => {
    mockFetch({
      '/series/KXFEDDECISION': { series: { ticker: 'KXFEDDECISION', title: 'Fed decision' } },
      '/events?series_ticker=KXFEDDECISION': {
        events: [
          { event_ticker: 'KXFEDDECISION-26DEC', series_ticker: 'KXFEDDECISION', title: 'Fed decision in Dec 2026?', sub_title: 'On Dec 9, 2026' },
          { event_ticker: 'KXFEDDECISION-27JAN', series_ticker: 'KXFEDDECISION', title: 'Fed decision in Jan 2027?' },
        ],
      },
    });
    const { error } = await call('analyze_market', { url: 'https://kalshi.com/markets/kxfeddecision', side: 'yes', estimate: 50 });
    expect(error).toMatch(/series «Fed decision», not to a single event/);
    expect(error).toMatch(/«Fed decision in Dec 2026\?» \(On Dec 9, 2026\) https:\/\/kalshi.com\/markets\/kxfeddecision\/kxfeddecision-26dec/);
    expect(error).toMatch(/kxfeddecision-27jan/);
    expect(error).not.toMatch(/No Kalshi market or event found/);
  });
  it('Kalshi series without open events', async () => {
    mockFetch({ '/series/KXOLD': { series: { ticker: 'KXOLD', title: 'Old series' } }, '/events?series_ticker=KXOLD': { events: [] } });
    const { error } = await call('analyze_market', { url: 'https://kalshi.com/markets/kxold', side: 'yes', estimate: 50 });
    expect(error).toMatch(/series «Old series», which has no open events/);
  });
  it('closed Polymarket event with market name: "closed", not an empty list', async () => {
    const closed = { slug: 'closed-ev', title: 'Past vote', markets: [{ question: 'A?', slug: 'a', groupItemTitle: 'A', closed: true }, { question: 'B?', slug: 'b', groupItemTitle: 'B', closed: true }] };
    mockFetch({ '/events?slug=closed-ev': [closed] });
    const withName = (await call('analyze_market', { url: 'https://polymarket.com/event/closed-ev', market: 'A', side: 'yes', estimate: 50 })).error;
    const without = (await call('analyze_market', { url: 'https://polymarket.com/event/closed-ev', side: 'yes', estimate: 50 })).error;
    expect(withName).toBe(without);
    expect(withName).toMatch(/«Past vote» is closed/);
    expect(withName).not.toMatch(/Pass one of these names/);
  });
});

describe('Fee rate per market', () => {
  const pm = (reportedRate: number | null) =>
    ({ platform: 'polymarket', feeCategory: 'sports', reportedRate, multiplier: 1, makerFees: false }) as unknown as MarketData;
  it('Polymarket market: rate from the API instead of the table', () => {
    const o = feeInputFor(pm(0.03), 'taker');
    expect(o.rate).toBe(0.03);
    // 100 × 0.03 × 0.5 × 0.5 = 0.75 instead of 1.25 from the table (sports 0.05)
    expect(orderFee(o, 100, 0.5)).toBe(0.75);
  });
  it('without a reported rate and on the website: table', () => {
    expect(feeInputFor(pm(null), 'taker').rate).toBeUndefined();
    expect(feeCalc({ platform: 'polymarket', category: 'sports', role: 'taker' }, 0.5, 100, 'shares').fee).toBe(1.25);
  });
});

describe('monte_carlo: limits, cache, abort', () => {
  const args = { bankroll: 1000, trades: 400, price: 41, estimate: 45, simulations: 2000 };
  it('reduces runs to runs × trades ≤ 400,000 and states the values', async () => {
    expect(capSims(2000, 200)).toBe(2000);
    expect(capSims(2000, 2000)).toBe(200);
    const { out } = await call('monte_carlo', args);
    expect(out.runs * out.trades).toBeLessThanOrEqual(MC_MAX_WORK);
    expect(out).toMatchObject({ runs: 1000, trades: 400, requested_runs: 2000 });
    expect(out.notes[0]).toMatch(/reduced to 1000 runs of 400 trades/);
  });
  it('same inputs: same result, cached the second time', async () => {
    const a = { ...args, simulations: 300, trades: 50 };
    const first = (await call('monte_carlo', a)).out;
    clearResultCache();
    const again = (await call('monte_carlo', a)).out;
    const cached = (await call('monte_carlo', a)).out;
    expect(again.median_end_usd).toBe(first.median_end_usd);
    expect(again.end_bankroll_percentiles_usd).toEqual(first.end_bankroll_percentiles_usd);
    expect(first.cached).toBe(false);
    expect(cached.cached).toBe(true);
  });
  it('simulator abort: readable message instead of error 1102', async () => {
    const r = (await handleMessage(
      TOOLS,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'monte_carlo', arguments: { ...args, simulations: 100 } } },
      { context: { simulator: { run: async () => Promise.reject(new Error('Worker exceeded CPU time limit.')) } } },
    )) as any;
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/too much computing time.*fewer runs or fewer trades/);
  });
});

describe('HTTP: rate limit, counting, GET', () => {
  const ctx = () => {
    const waits: Promise<unknown>[] = [];
    return { waits, waitUntil: (p: Promise<unknown>) => void waits.push(p) };
  };
  const post = (body: unknown) => new Request('https://oddstoedge.com/mcp', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' } });

  it('counts calls per tool without user data', async () => {
    const counted: unknown[][] = [];
    const c = ctx();
    const res = await handleMcp(post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fee_rates', arguments: {} } }), {}, c, TOOLS, { onCall: async (...args: unknown[]) => void counted.push(args) });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    await Promise.all(c.waits);
    expect(counted).toEqual([['fee_rates']]);
  });
  it('counting fails: still responds', async () => {
    const c = ctx();
    const res = await handleMcp(post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fee_rates', arguments: {} } }), {}, c, TOOLS, { onCall: async () => Promise.reject(new Error('nope')) });
    expect(res.status).toBe(200);
    await expect(Promise.all(c.waits)).resolves.toBeDefined();
  });
  it('per-IP limit: 429, every message in a batch counts', async () => {
    let n = 0;
    const keys: string[] = [];
    const env = { MCP_IP_LIMITER: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: ++n <= 2 }) } };
    const ping = (id: number) => ({ jsonrpc: '2.0', id, method: 'ping' });
    expect((await handleMcp(post(ping(1)), env, ctx(), TOOLS)).status).toBe(200);
    const res = await handleMcp(post([ping(2), ping(3)]), env, ctx(), TOOLS);
    expect(res.status).toBe(429);
    expect(keys.every((k) => k === '1.2.3.4')).toBe(true);
  });
  // Fake of the McpMcLimiter Durable Object: same logic (admit), one store per object name.
  const fakeCounter = (clock: () => number) => {
    const store = new Map<string, number[]>();
    const names: string[] = [];
    return {
      store,
      names,
      ns: {
        getByName: (name: string) => ({
          hit: async () => {
            names.push(name);
            const r = admit(store.get(name) ?? [], clock());
            store.set(name, r.times);
            return { ok: r.ok, retryAfterS: r.retryAfterS };
          },
        }),
      },
    };
  };
  const mcCall = (id: number) => post({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'monte_carlo', arguments: { bankroll: 1000, trades: 5, price: 41, estimate: 45, simulations: 10 } } });

  it('Monte Carlo window: 10 allowed, the 11th waits until the oldest call is 60 s old', () => {
    let times: number[] = [];
    for (let k = 0; k < 10; k++) {
      const r = admit(times, 1_000 + k * 2_000);
      expect(r.ok).toBe(true);
      times = r.times;
    }
    const eleventh = admit(times, 21_000);
    expect(eleventh).toMatchObject({ ok: false, retryAfterS: 40 });
    expect(eleventh.times).toHaveLength(10);
    expect(admit(times, 61_001).ok).toBe(true);
  });
  it('Monte Carlo: 11th call within a minute gets the wait message, other tools unaffected', async () => {
    let now = 1_000_000;
    const counter = fakeCounter(() => now);
    const env = { MCP_MC_LIMITER: counter.ns };
    const texts: { error: boolean; text: string }[] = [];
    for (let k = 1; k <= 11; k++) {
      const b = (await (await handleMcp(mcCall(k), env, ctx(), TOOLS)).json()) as any;
      texts.push({ error: Boolean(b.result.isError), text: b.result.content[0].text });
      now += 2_000;
    }
    expect(texts.slice(0, 10).every((t) => !t.error)).toBe(true);
    expect(texts[10]!.error).toBe(true);
    expect(texts[10]!.text).toBe('Too many Monte Carlo simulations: at most 10 per minute. Please wait 40 seconds and try again. The other tools are not affected.');
    // One counter for the IP, keyed by its hash, not the plain IP.
    expect(new Set(counter.names).size).toBe(1);
    expect(counter.names[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(counter.names[0]).toBe(await counterName('1.2.3.4'));
    const other = (await (await handleMcp(post({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'fee_rates', arguments: {} } }), env, ctx(), TOOLS)).json()) as any;
    expect(other.result.isError).toBeUndefined();
    // Works again after the wait.
    now += 40_000;
    const again = (await (await handleMcp(mcCall(12), env, ctx(), TOOLS)).json()) as any;
    expect(again.result.isError).toBeUndefined();
  });
  it('Monte Carlo counter unreachable: error logged, call proceeds', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const env = { MCP_MC_LIMITER: { getByName: () => ({ hit: async () => { throw new Error('boom'); } }) } };
    const b = (await (await handleMcp(mcCall(1), env, ctx(), TOOLS)).json()) as any;
    expect(b.result.isError).toBeUndefined();
    expect(log.mock.calls.some((c) => String(c[0]).includes('Monte Carlo counter unreachable'))).toBe(true);
    log.mockRestore();
  });
  it('missing rate limit binding: error logged instead of silent skip', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await handleMcp(post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'monte_carlo', arguments: { bankroll: 1000, trades: 5, price: 41, estimate: 45, simulations: 10 } } }), {}, ctx(), TOOLS);
    const msgs = log.mock.calls.map((c) => String(c[0]));
    expect(msgs.some((m) => m.includes('MCP_IP_LIMITER is missing'))).toBe(true);
    expect(msgs.some((m) => m.includes('MCP_MC_LIMITER is missing'))).toBe(true);
    log.mockRestore();
  });
  it('browser GET redirects to the page, notification gives 202', async () => {
    const get = await handleMcp(new Request('https://oddstoedge.com/mcp', { headers: { accept: 'text/html' } }), {}, ctx(), TOOLS);
    expect(get.status).toBe(302);
    expect(get.headers.get('location')).toBe('https://oddstoedge.com/en/tools/mcp/');
    expect((await handleMcp(post({ jsonrpc: '2.0', method: 'notifications/initialized' }), {}, ctx(), TOOLS)).status).toBe(202);
    expect((await handleMcp(new Request('https://oddstoedge.com/mcp', { method: 'POST', body: '{' }), {}, ctx(), TOOLS)).status).toBe(400);
  });
});

describe('Version', () => {
  it('package.json, server.json and the server report the same version', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));
    const server = JSON.parse(readFileSync('server.json', 'utf-8'));
    expect(pkg.version).toBe(SERVER_VERSION);
    expect(server.version).toBe(SERVER_VERSION);
    expect(server.repository).toEqual({ url: 'https://github.com/0xfourkane/odds-to-edge-mcp', source: 'github' });
  });
});
