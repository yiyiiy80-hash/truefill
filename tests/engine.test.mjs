import assert from 'node:assert';
import { buyLeg, sellLeg, roundTrip, maxSizeForCost, impactCurve, verdict } from '../assets/js/engine.js';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`); n++; };

// Worked example from the UI: reserve $20k, size $1k, fee 0.25%.
const rt = roundTrip(20000, 1000, 0.25);
near(rt.buy.premiumPct, 10, 0.001, 'entry premium = size/q');
near(rt.buy.effectiveValue, 906.8, 0.5, 'spot value received after fee');
near(rt.proceedsBack, 829.3, 0.5, 'proceeds back');
near(rt.totalCostPct, 17.07, 0.05, 'round-trip cost %');
near(rt.breakevenMovePct, 20.58, 0.1, 'breakeven move');

// Zero fee, tiny size in deep pool: cost tends to ~2*size/q.
const tiny = roundTrip(2_000_000, 100, 0);
ok(tiny.totalCostPct < 0.05, 'tiny trade in deep pool is nearly free');

// Monotonicity: bigger size, bigger cost; deeper pool, smaller cost.
ok(roundTrip(50000, 5000).totalCostPct > roundTrip(50000, 500).totalCostPct, 'cost grows with size');
ok(roundTrip(500000, 5000).totalCostPct < roundTrip(50000, 5000).totalCostPct, 'depth cuts cost');

// Sell leg symmetry: selling spot value V into q discounts by V/(q+V).
near(sellLeg(20000, 1000, 0).discountPct, 1000 / 11000 * 100, 0.001, 'exit discount formula');
near(buyLeg(20000, 1000, 0).spotValueReceived, 1000 * 10000 / 11000, 0.01, 'buy spot value');

// maxSizeForCost respects its budget and is monotone in the budget.
const m1 = maxSizeForCost(100000, 1, 0.25);
const m5 = maxSizeForCost(100000, 5, 0.25);
ok(m5 > m1 && m1 > 0, 'bigger budget allows bigger size');
ok(roundTrip(100000, m1, 0.25).totalCostPct <= 1.001, 'max size stays within 1%');
ok(roundTrip(100000, m5, 0.25).totalCostPct <= 5.001, 'max size stays within 5%');
ok(maxSizeForCost(100000, 0.1, 0.25) === 0, 'impossible budget under fees returns 0');

// Impact curve is monotone and bounded.
const curve = impactCurve(50000, 0.25);
ok(curve.length === 42, 'curve points');
ok(curve.every((p, i) => i === 0 || p.costPct >= curve[i - 1].costPct), 'curve monotone');
ok(curve[curve.length - 1].costPct < 100, 'cost bounded under 100%');

// Verdict ordering: deep old pool beats thin newborn pool at same size.
const deep = verdict({ reserveUsd: 900000, volume24hUsd: 400000, buys24h: 500, sells24h: 480,
  createdAt: new Date(Date.now() - 90 * 864e5).toISOString() }, 1000);
const thin = verdict({ reserveUsd: 3000, volume24hUsd: 90000, buys24h: 100, sells24h: 300,
  createdAt: new Date(Date.now() - 36e5).toISOString() }, 1000);
ok(deep.score > thin.score, 'deep pool scores higher');
ok(deep.grade === 'CLEAN FILL' || deep.grade === 'TRADEABLE', 'deep pool grade sane: ' + deep.grade);
ok(thin.score < 42, 'thin churny newborn pool flagged: ' + thin.score);
ok(deep.reasons.length >= 1 && thin.reasons.length >= 3, 'reasons given');

// Degenerate inputs never explode.
ok(roundTrip(0, 1000).totalCostPct === 100, 'zero reserve = total loss, no crash');
ok(roundTrip(10000, 0).totalCostPct === 0, 'zero size safe');
ok(impactCurve(0).length === 0, 'zero reserve curve empty');

console.log(`ALL PASS (${n} assertions)`);
