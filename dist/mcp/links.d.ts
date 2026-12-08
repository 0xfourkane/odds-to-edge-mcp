export declare const SITE_ORIGIN = "https://oddstoedge.com";
export declare const CALCULATOR_IDS: readonly ["fee", "odds", "ev", "kelly", "arbitrage", "montecarlo"];
export type CalculatorId = (typeof CALCULATOR_IDS)[number];
/** Last part of the English page URL /en/tools/<slug>/. */
export declare const CALCULATOR_SLUGS: Record<CalculatorId, string>;
/** Start values of each calculator page, keyed by URL parameter. */
export declare const CALCULATOR_DEFAULTS: Record<CalculatorId, Record<string, string>>;
/** Link to a calculator page; only values that differ from the start value, as the page writes them itself. */
export declare function toolLink(id: CalculatorId, state: Record<string, string>): string;
