/**
 * Live data for the MCP tools analyze_market and find_arbitrage, only from public APIs without keys:
 * - Polymarket: Gamma (https://gamma-api.polymarket.com) for market, status and fee type, CLOB
 *   (https://clob.polymarket.com/book) for bid, ask and the quantity at the best price.
 * - Kalshi: market API (https://api.elections.kalshi.com/trade-api/v2) for market and prices, series for fee type
 *   (fee_type) and multiplier (fee_multiplier).
 * Each response is cached for 10 seconds (per Worker instance).
 */
import { CATEGORIES, POLYMARKET_RATES, type Category, type FeeInput, type Role } from '../calc/fees.ts';
import { ToolError } from './protocol.ts';

const GAMMA = 'https://gamma-api.polymarket.com';
const CLOB = 'https://clob.polymarket.com';
const KALSHI = 'https://api.elections.kalshi.com/trade-api/v2';
export const CACHE_MS = 10_000;

type Fetch = typeof fetch;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();

/** GET with JSON response, cached for 10 s. 404 yields null. */
export async function getJson<T>(url: string, f: Fetch = fetch, now = Date.now()): Promise<T | null> {
  const hit = cache.get(url);
  if (hit && now - hit.at < CACHE_MS) return hit.value as Promise<T | null>;
  const value = (async () => {
    const res = await f(url, { headers: { accept: 'application/json', 'user-agent': 'OddsToEdge-MCP/1.0 (+https://oddstoedge.com/en/tools/mcp/)' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new ToolError(`The ${new URL(url).hostname} API answered with status ${res.status}. Please try again in a moment.`);
    return (await res.json()) as T;
  })();
  cache.set(url, { at: now, value });
  // Do not cache errors.
  value.catch(() => cache.delete(url));
  if (cache.size > 500) for (const [k, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(k);
  return value;
}

export function clearCache(): void {
  cache.clear();
}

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
export function feeInputFor(m: MarketData, role: Role): FeeInput {
  // Polymarket: use the rate the API reports for this market; if missing, the category's table rate applies.
  if (m.platform === 'polymarket') return { platform: 'polymarket', category: m.feeCategory ?? 'other', role, ...(m.reportedRate !== null ? { rate: m.reportedRate } : {}) };
  // Series without maker fee: multiplier 0 for makers, so kalshiFee returns 0.
  return { platform: 'kalshi', category: 'other', role, multiplier: role === 'maker' && !m.makerFees ? 0 : m.multiplier };
}

// ---------- Parsing links ----------

export type MarketRef = { platform: 'polymarket'; eventSlug: string | null; marketSlug: string | null } | { platform: 'kalshi'; ticker: string };

export function parseMarketUrl(link: string): MarketRef {
  let url: URL;
  try {
    url = new URL(link.trim().startsWith('http') ? link.trim() : `https://${link.trim()}`);
  } catch {
    throw new ToolError('This is not a valid link. Paste the full address of a Polymarket or Kalshi market, e.g. https://polymarket.com/event/… or https://kalshi.com/markets/….');
  }
  const host = url.hostname.replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'polymarket.com') {
    // Skip a language prefix such as /de/event/….
    const i = parts.findIndex((p) => p === 'event' || p === 'market');
    if (i >= 0 && parts[i + 1]) {
      if (parts[i] === 'market') return { platform: 'polymarket', eventSlug: null, marketSlug: parts[i + 1]! };
      return { platform: 'polymarket', eventSlug: parts[i + 1]!, marketSlug: parts[i + 2] ?? null };
    }
    throw new ToolError('This Polymarket link does not point to a market. Open the market on polymarket.com and copy the address from the browser; it looks like https://polymarket.com/event/<name>.');
  }
  if (host === 'kalshi.com') {
    const i = parts.indexOf('markets');
    const last = i >= 0 ? parts.at(-1) : undefined;
    if (last && parts.length > i + 1) return { platform: 'kalshi', ticker: last.toUpperCase() };
    throw new ToolError('This Kalshi link does not point to a market. Open the market on kalshi.com and copy the address from the browser; it looks like https://kalshi.com/markets/<series>/<name>/<ticker>.');
  }
  throw new ToolError('Only links to polymarket.com and kalshi.com markets are supported.');
}

// ---------- Polymarket ----------

/**
 * Fee type from Gamma (feeType) → category of the fee table (src/calc/fees.ts). Read on 2026-12-08 from all
 * open events; new types fall back to their word parts (sports_fees_v4 → sports).
 */
const FEE_TYPES: Record<string, Category> = {
  sports_fees_v3: 'sports',
  sports_fees_v2: 'sports',
  culture_fees: 'culture',
  weather_fees: 'weather',
  politics_fees: 'politics',
  politics_elections_fees: 'elections',
  crypto_fees_v2: 'crypto',
  crypto_btc_5m_15m_fees: 'crypto-updown',
  finance_prices_fees: 'finance',
  tech_fees: 'tech',
  economics_fees: 'economics',
  mentions_fees: 'mentions',
  general_fees: 'other',
  zero_fees: 'geopolitics',
};

export function categoryFromFeeType(feeType: string | null | undefined, feesEnabled: boolean | undefined): Category | null {
  // No fee (feesEnabled false or zero_fees): rate 0, like Geopolitics in the table.
  if (feesEnabled === false || feeType === 'zero_fees') return 'geopolitics';
  if (!feeType) return null;
  if (feeType in FEE_TYPES) return FEE_TYPES[feeType]!;
  if (feeType.startsWith('crypto_btc')) return 'crypto-updown';
  if (feeType.startsWith('politics_elections')) return 'elections';
  const word = feeType.split('_')[0]!;
  return (CATEGORIES as string[]).includes(word) ? (word as Category) : null;
}

interface GammaMarket {
  question: string;
  slug: string;
  active?: boolean;
  closed?: boolean;
  acceptingOrders?: boolean;
  enableOrderBook?: boolean;
  outcomes?: string;
  clobTokenIds?: string;
  groupItemTitle?: string;
  endDate?: string;
  description?: string;
  feesEnabled?: boolean;
  feeType?: string | null;
  feeSchedule?: { rate?: number } | null;
  events?: { slug: string; title: string; category?: string }[];
  category?: string;
}

interface GammaEvent {
  slug: string;
  title: string;
  category?: string;
  closed?: boolean;
  markets?: GammaMarket[];
  tags?: { label: string }[];
}

interface ClobBook {
  bids?: { price: string; size: string }[];
  asks?: { price: string; size: string }[];
}

function bookQuote(book: ClobBook | null): Quote {
  const bids = (book?.bids ?? []).map((l) => ({ p: Number(l.price), s: Number(l.size) })).filter((l) => l.s > 0);
  const asks = (book?.asks ?? []).map((l) => ({ p: Number(l.price), s: Number(l.size) })).filter((l) => l.s > 0);
  const bid = bids.length ? Math.max(...bids.map((l) => l.p)) : null;
  const ask = asks.length ? Math.min(...asks.map((l) => l.p)) : null;
  return { bid, ask, askSize: ask === null ? 0 : asks.filter((l) => l.p === ask).reduce((t, l) => t + l.s, 0) };
}

function marketList(e: GammaEvent): string {
  const open = (e.markets ?? []).filter((m) => !m.closed);
  const names = open.slice(0, 12).map((m) => `«${m.groupItemTitle || m.question}» https://polymarket.com/event/${e.slug}/${m.slug}`);
  return names.join('\n') + (open.length > 12 ? `\n… and ${open.length - 12} more on https://polymarket.com/event/${e.slug}` : '');
}

async function polymarket(ref: Extract<MarketRef, { platform: 'polymarket' }>, pick: string | undefined, f: Fetch): Promise<MarketData> {
  let market: GammaMarket | undefined;
  let event: GammaEvent | undefined;
  if (ref.marketSlug) {
    market = (await getJson<GammaMarket[]>(`${GAMMA}/markets?slug=${encodeURIComponent(ref.marketSlug)}`, f))?.[0];
  }
  if (!market && ref.eventSlug) {
    event = (await getJson<GammaEvent[]>(`${GAMMA}/events?slug=${encodeURIComponent(ref.eventSlug)}`, f))?.[0];
    if (!event) throw new ToolError(`No Polymarket event found for «${ref.eventSlug}». Check the link.`);
    const markets = event.markets ?? [];
    const open = markets.filter((m) => !m.closed);
    // Closed event: the same message with and without a market name, no empty name list.
    if (open.length === 0) throw new ToolError(`The Polymarket event «${event.title}» is closed; no market in it takes orders any more.`);
    const chosen = pick ? choose(open, pick, (m) => [m.slug, m.groupItemTitle ?? '', m.question]) : undefined;
    if (chosen) market = chosen;
    else if (pick) throw new ToolError(`No open market «${pick}» in the Polymarket event «${event.title}». Pass one of these names as market, or the link of the market:\n${marketList(event)}`);
    else if (markets.length === 1) market = markets[0];
    else if (open.length === 1) market = open[0];
    else if (open.length === 0) throw new ToolError(`The Polymarket event «${event.title}» is closed; no market in it takes orders any more.`);
    else throw new ToolError(`The Polymarket event «${event.title}» has ${open.length} markets. Pass the name of one as market (e.g. market: «${open[0]!.groupItemTitle || open[0]!.question}»), or the link of the market:\n${marketList(event)}`);
  }
  if (!market) throw new ToolError('No Polymarket market found for this link. Check the link.');
  if (market.closed || market.active === false || market.acceptingOrders === false) {
    throw new ToolError(`The Polymarket market «${market.question}» is closed and takes no orders.`);
  }
  const tokens = JSON.parse(market.clobTokenIds ?? '[]') as string[];
  const outcomes = JSON.parse(market.outcomes ?? '["Yes","No"]') as string[];
  if (tokens.length !== 2 || outcomes[0]?.toLowerCase() !== 'yes') {
    throw new ToolError(`The Polymarket market «${market.question}» is not a Yes/No market (outcomes: ${outcomes.join(', ')}). Only Yes/No markets are supported.`);
  }
  const [yesBook, noBook] = await Promise.all(tokens.map((t) => getJson<ClobBook>(`${CLOB}/book?token_id=${encodeURIComponent(t)}`, f)));
  const ev = market.events?.[0] ?? event;
  const eventSlug = ev?.slug ?? ref.eventSlug;
  const feeCategory = categoryFromFeeType(market.feeType, market.feesEnabled);
  return {
    platform: 'polymarket',
    title: market.question,
    event: ev && ev.title !== market.question ? ev.title : null,
    url: eventSlug ? `https://polymarket.com/event/${eventSlug}/${market.slug}` : `https://polymarket.com/market/${market.slug}`,
    categoryLabel: ev?.category ?? market.category ?? (feeCategory ?? 'unknown'),
    feeCategory,
    feeType: market.feeType ?? (market.feesEnabled === false ? 'none' : null),
    multiplier: 1,
    makerFees: false,
    reportedRate: market.feesEnabled === false ? 0 : (market.feeSchedule?.rate ?? null),
    quotes: { yes: bookQuote(yesBook), no: bookQuote(noBook) },
    closes: market.endDate ?? null,
    resolution: market.description ? market.description.slice(0, 600) : null,
  };
}

// ---------- Kalshi ----------

interface KalshiMarket {
  ticker: string;
  event_ticker: string;
  title: string;
  status: string;
  market_type?: string;
  yes_bid_dollars?: string;
  yes_ask_dollars?: string;
  no_bid_dollars?: string;
  no_ask_dollars?: string;
  yes_bid_size_fp?: string;
  yes_ask_size_fp?: string;
  close_time?: string;
  rules_primary?: string;
  yes_sub_title?: string;
}

interface KalshiEvent {
  event_ticker: string;
  series_ticker: string;
  title: string;
  sub_title?: string;
  category?: string;
  markets?: KalshiMarket[];
}

interface KalshiSeries {
  ticker: string;
  title: string;
  category?: string;
  fee_type?: string;
  fee_multiplier?: number;
}

/** Price from the API ("0.4100"); 0 and 1 mean no order on this side. */
function price(s: string | undefined): number | null {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < 1 ? n : null;
}

/**
 * Links to a series (kalshi.com/markets/kxfeddecision) do not point to a single market: list the series' open events
 * with name and link instead. Kalshi redirects short links /markets/<series>/<event> to the full address.
 * Returns if the ticker is not a series.
 */
async function kalshiSeriesError(ticker: string, f: Fetch): Promise<void> {
  const series = (await getJson<{ series: KalshiSeries }>(`${KALSHI}/series/${encodeURIComponent(ticker)}`, f))?.series;
  if (!series) return;
  const res = await getJson<{ events: KalshiEvent[]; cursor?: string }>(`${KALSHI}/events?series_ticker=${encodeURIComponent(series.ticker)}&status=open&limit=200`, f);
  const events = res?.events ?? [];
  if (!events.length) throw new ToolError(`This Kalshi link points to the series «${series.title}», which has no open events right now.`);
  const url = (e: KalshiEvent) => `https://kalshi.com/markets/${series.ticker.toLowerCase()}/${e.event_ticker.toLowerCase()}`;
  const shown = events.slice(0, 15).map((e) => `«${e.title}»${e.sub_title ? ` (${e.sub_title})` : ''} ${url(e)}`);
  const more = events.length > 15 || res?.cursor ? `\n… and more on https://kalshi.com/markets/${series.ticker.toLowerCase()}` : '';
  throw new ToolError(`This Kalshi link points to the series «${series.title}», not to a single event. Pass the link of one of its open events as the url:\n${shown.join('\n')}${more}`);
}

async function kalshi(ref: Extract<MarketRef, { platform: 'kalshi' }>, link: string, pick: string | undefined, f: Fetch): Promise<MarketData> {
  let market = (await getJson<{ market: KalshiMarket }>(`${KALSHI}/markets/${encodeURIComponent(ref.ticker)}`, f))?.market;
  let event: KalshiEvent | undefined;
  if (!market) {
    // Links to an event end with the event ticker.
    event = (await getJson<{ event: KalshiEvent; markets?: KalshiMarket[] }>(`${KALSHI}/events/${encodeURIComponent(ref.ticker)}?with_nested_markets=true`, f))?.event;
    if (!event) await kalshiSeriesError(ref.ticker, f);
    if (!event) throw new ToolError(`No Kalshi market or event found for «${ref.ticker}». Check the link.`);
    const open = (event.markets ?? []).filter((m) => m.status === 'active');
    const list = () => open.slice(0, 15).map((m) => `«${m.yes_sub_title || m.title}» (ticker ${m.ticker})`).join('\n') + (open.length > 15 ? `\n… and ${open.length - 15} more` : '');
    const chosen = pick ? choose(open, pick, (m) => [m.ticker, m.yes_sub_title ?? '', m.title]) : undefined;
    if (chosen) market = chosen;
    else if (pick) throw new ToolError(`No open market «${pick}» in the Kalshi event «${event.title}». Pass one of these names or tickers as market:\n${list()}`);
    else if (open.length === 1) market = open[0];
    else if (open.length === 0) throw new ToolError(`The Kalshi event «${event.title}» is closed; no market in it takes orders.`);
    else throw new ToolError(`The Kalshi event «${event.title}» has ${open.length} markets. Pass the name or ticker of one as market (e.g. market: «${open[0]!.yes_sub_title || open[0]!.ticker}»):\n${list()}`);
  }
  if (market.status !== 'active') throw new ToolError(`The Kalshi market «${market.title}» is ${market.status} and takes no orders.`);
  if (market.market_type && market.market_type !== 'binary') throw new ToolError(`The Kalshi market «${market.title}» is not a Yes/No market.`);
  event ??= (await getJson<{ event: KalshiEvent }>(`${KALSHI}/events/${encodeURIComponent(market.event_ticker)}`, f))?.event;
  const seriesTicker = event?.series_ticker ?? market.event_ticker.split('-')[0]!;
  const series = (await getJson<{ series: KalshiSeries }>(`${KALSHI}/series/${encodeURIComponent(seriesTicker)}`, f))?.series;
  const feeType = series?.fee_type ?? null;
  return {
    platform: 'kalshi',
    title: market.title,
    event: event && event.title !== market.title ? event.title : null,
    // Kalshi addresses contain a name part the API does not return: use the given link, without parameters.
    url: link.trim().split(/[?#]/)[0]!,
    categoryLabel: series?.category ?? event?.category ?? 'unknown',
    feeCategory: null,
    feeType,
    multiplier: series?.fee_multiplier ?? 1,
    // "quadratic" without maker fee; "quadratic_with_maker_fees" (and variants) with.
    makerFees: Boolean(feeType && feeType.includes('maker')),
    reportedRate: null,
    quotes: {
      // The ask of one side is the counterpart of the other side's bid: No ask size = Yes bid size.
      yes: { bid: price(market.yes_bid_dollars), ask: price(market.yes_ask_dollars), askSize: Number(market.yes_ask_size_fp ?? 0) || 0 },
      no: { bid: price(market.no_bid_dollars), ask: price(market.no_ask_dollars), askSize: Number(market.yes_bid_size_fp ?? 0) || 0 },
    },
    closes: market.close_time ?? null,
    resolution: market.rules_primary ? market.rules_primary.slice(0, 600) : null,
  };
}

/**
 * Market for a link. pick selects one market of an event with several (name, slug or ticker); needed for Kalshi,
 * because single markets of an event have no address of their own there.
 */
export async function loadMarket(link: string, pick?: string, f: Fetch = fetch): Promise<MarketData> {
  const ref = parseMarketUrl(link);
  return ref.platform === 'polymarket' ? polymarket(ref, pick, f) : kalshi(ref, link, pick, f);
}

/** Exact match first (case-insensitive), then a unique partial match. */
export function choose<T>(items: T[], pick: string, names: (item: T) => string[]): T | undefined {
  const want = pick.trim().toLowerCase();
  if (!want) return undefined;
  const exact = items.filter((it) => names(it).some((n) => n.toLowerCase() === want));
  if (exact.length === 1) return exact[0];
  const partial = items.filter((it) => names(it).some((n) => n.toLowerCase().includes(want)));
  return partial.length === 1 ? partial[0] : undefined;
}

export { POLYMARKET_RATES };
