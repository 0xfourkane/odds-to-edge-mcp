import { describe, expect, it } from 'vitest';
import { kalshiFee, polymarketFee } from '../src/calc/fees.ts';
import { arbCalc, evCalc, feeCalc, kellyCalc, oddsCalc, probabilityFrom } from '../src/calc/calc.ts';
import { seeded, simulate } from '../src/calc/montecarlo.ts';

const poly = { platform: 'polymarket', category: 'sports', role: 'taker' } as const;
const kalshi = { platform: 'kalshi', category: 'sports', role: 'taker' } as const;

describe('Fees', () => {
  it('Polymarket: 100 shares at 41¢ in sports cost $1.21', () => {
    expect(polymarketFee(100, 0.41, 'sports')).toBeCloseTo(1.2095, 10);
    expect(polymarketFee(100, 0.41, 'culture')).toBeCloseTo(0.2419, 10);
    expect(polymarketFee(100, 0.41, 'geopolitics')).toBe(0);
    expect(polymarketFee(100, 0.41, 'sports', 'maker')).toBe(0);
  });
  it('Polymarket rounds to 5 decimal places', () => {
    expect(polymarketFee(1, 0.001, 'culture')).toBe(0.00001);
    expect(polymarketFee(0.1, 0.001, 'culture')).toBe(0);
  });
  it('Kalshi rounds up to $0.0001 per order', () => {
    expect(kalshiFee(1, 0.5)).toBe(0.0175);
    expect(kalshiFee(100, 0.5)).toBe(1.75);
    expect(kalshiFee(1010, 0.52)).toBe(17.6468); // 17.64672
    expect(kalshiFee(1, 0.41)).toBe(0.017); // 0.016933 → 0.0170
    expect(kalshiFee(100, 0.5, 'maker')).toBe(0.4375);
    expect(kalshiFee(100, 0.5, 'taker', 2)).toBe(3.5);
  });
});

describe('Fee calculator (values from the design)', () => {
  it('100 shares at 41¢ in sports', () => {
    const r = feeCalc(poly, 0.41, 100, 'shares');
    expect(r.fee.toFixed(2)).toBe('1.21');
    expect(r.totalCost.toFixed(2)).toBe('42.21');
    expect((r.breakEven * 100).toFixed(2)).toBe('42.21');
    expect((r.feePerShare * 100).toFixed(2)).toBe('1.21');
    expect((r.feeOfStake * 100).toFixed(2)).toBe('2.95');
    expect((r.feeOfProfit * 100).toFixed(2)).toBe('2.05');
    expect(r.payout).toBe(100);
    expect(r.ifWin.toFixed(2)).toBe('57.79');
    expect(r.ifLose.toFixed(2)).toBe('-42.21');
  });
  it('dollars: Kalshi buys whole contracts only', () => {
    expect(feeCalc(kalshi, 0.41, 100, 'dollars').shares).toBe(243);
    expect(feeCalc(poly, 0.41, 100, 'dollars').shares).toBe(243.9);
  });
});

describe('EV calculator', () => {
  it('estimate 45% at 41¢', () => {
    const r = evCalc(poly, 0.41, 100, 'shares', 0.45);
    expect(r.expectedProfit.toFixed(2)).toBe('2.79');
    expect(r.edgePoints.toFixed(2)).toBe('2.79');
    expect((r.expectedReturn * 100).toFixed(1)).toBe('6.6');
    expect(r.ifWin.toFixed(2)).toBe('57.79');
    expect(r.ifLose.toFixed(2)).toBe('-42.21');
  });
});

describe('Odds converter', () => {
  it('62¢ gives 19/31, 1.61 and −163', () => {
    const p = probabilityFrom('price', '62')!;
    const r = oddsCalc(p, 'price', '62');
    expect(r.fraction).toEqual([19, 31]);
    expect(r.decimal.toFixed(2)).toBe('1.61');
    expect(Math.round(r.american)).toBe(-163);
    expect(r.payoutPer100.toFixed(2)).toBe('161.29');
    expect(r.profitPer100.toFixed(2)).toBe('61.29');
  });
  it('reads every format back to the same probability', () => {
    expect(probabilityFrom('american', '+150')).toBeCloseTo(0.4, 10);
    expect(probabilityFrom('american', '−150')).toBeCloseTo(0.6, 10);
    expect(probabilityFrom('decimal', '2,5')).toBeCloseTo(0.4, 10);
    expect(probabilityFrom('fractional', '3/2')).toBeCloseTo(0.4, 10);
    expect(probabilityFrom('american', '50')).toBeUndefined();
    expect(probabilityFrom('price', '100')).toBeUndefined();
    expect(oddsCalc(0.4, 'fractional', '6/4').fraction).toEqual([3, 2]);
    expect(Math.round(oddsCalc(0.5, 'price', '50').american)).toBe(100);
  });
});

describe('Kelly calculator', () => {
  it('bankroll 1000, price 41¢ Polymarket sports (42.21¢ with fee), estimate 45%, quarter', () => {
    const r = kellyCalc(1000, 0.41, 0.45, 'quarter', poly);
    expect(r.price).toBeCloseTo(0.422095, 6);
    expect(r.stake).toBe(12.07);
    expect(r.shares).toBe(28);
    expect((r.fraction * 100).toFixed(2)).toBe('1.21');
    expect(r.tiers.full.stake).toBe(48.29); // with the exact price 42.2095¢
    expect(r.tiers.half.stake).toBe(24.14);
    expect((r.tiers.full.share * 100).toFixed(2)).toBe('4.83');
    expect(r.tiers.tenth.stake).toBe(4.83);
  });
  it('without a fee it uses the price itself', () => {
    expect(kellyCalc(1000, 0.4221, 0.45, 'quarter').stake).toBe(12.07);
  });
  it('without an edge the stake is 0', () => {
    const r = kellyCalc(1000, 0.5, 0.45, 'full');
    expect(r.edge).toBe(false);
    expect(r.stake).toBe(0);
  });
});

describe('Arbitrage calculator', () => {
  it('Yes 44¢ Polymarket Sports, No 52¢ Kalshi, Budget 1000', () => {
    const r = arbCalc({ fee: poly, price: 0.44 }, { fee: kalshi, price: 0.52 }, 1000);
    expect(r.pairs).toBe(1010);
    expect(r.yesCost.toFixed(2)).toBe('444.40');
    expect(r.yesFee.toFixed(2)).toBe('12.44');
    expect(r.noCost.toFixed(2)).toBe('525.20');
    expect(r.noFee).toBe(17.6468);
    expect(r.pairCost.toFixed(4)).toBe('0.9898');
    expect(r.totalCost.toFixed(2)).toBe('999.69');
    expect(r.profit.toFixed(2)).toBe('10.31');
    expect((r.return * 100).toFixed(2)).toBe('1.03');
  });
  it('loss per pair: negative profit', () => {
    const r = arbCalc({ fee: poly, price: 0.5 }, { fee: kalshi, price: 0.5 }, 1000);
    expect(r.perPair).toBeLessThan(0);
    expect(r.profit).toBeLessThan(0);
    expect(r.totalCost).toBeLessThanOrEqual(1000);
  });
});

describe('Monte Carlo simulator', () => {
  const base = {
    bankroll: 1000,
    trades: 200,
    price: 0.41,
    estimate: 0.45,
    fees: poly,
    rule: 'pct',
    stake: 2,
    kelly: 'quarter',
    sims: 1000,
  } as const;

  it('is reproducible and plausible with a fixed seed', () => {
    const a = simulate(base, seeded(1));
    const b = simulate(base, seeded(1));
    expect(a.medianEnd).toBe(b.medianEnd);
    expect(a.breakEven).toBeCloseTo(0.422095, 6);
    expect(a.pProfit).toBeGreaterThan(0.5);
    expect(a.p5End).toBeLessThan(a.medianEnd);
    expect(a.p95End).toBeGreaterThan(a.medianEnd);
    expect(a.runs).toHaveLength(20);
    expect(a.steps.at(-1)).toBe(200);
    expect(a.bands.p50[0]).toBe(1000);
    expect(a.medianStreak).toBeGreaterThan(3);
    expect(a.medianStreak).toBeLessThan(20);
  });
  it('ends a run below $1 and caps the inputs', () => {
    const r = simulate({ ...base, rule: 'fixed', stake: 500, estimate: 0.05, trades: 5000, sims: 50000 }, seeded(2));
    expect(r.trades).toBe(2000);
    expect(r.sims).toBe(10000);
    expect(r.medianEnd).toBeLessThan(1);
    expect(r.pHalf).toBeGreaterThan(0.9);
    expect(r.steps.length).toBeLessThanOrEqual(201);
  });
  it('Kelly without an edge stakes nothing', () => {
    const r = simulate({ ...base, rule: 'kelly', estimate: 0.4, sims: 100 }, seeded(3));
    expect(r.medianEnd).toBe(1000);
  });
});
