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
near(rt.breakevenMovePct, 21.61, 0.1, 'breakeven move (repriced-depth model)');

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

// --- execution depth additions ---
import { costDecomposition, exitScenarios, sizeToMovePrice, depthLadder,
  splitRoute, slippageGuide } from '../assets/js/engine.js';

// Decomposition sums to the total and impact dominates in a thin pool.
const dec = costDecomposition(20000, 1000, 0.25);
near(dec.impactUsd + dec.feeUsd, dec.totalCostUsd, 0.01, 'decomposition sums to total');
near(dec.impactSharePct + dec.feeSharePct, 100, 0.01, 'shares sum to 100');
ok(dec.impactUsd > dec.feeUsd * 5, 'impact dominates fees in thin pool');
const decDeep = costDecomposition(5000000, 1000, 0.25);
ok(decDeep.feeSharePct > dec.feeSharePct, 'fees dominate in deep pool');

// Exit scenarios: 0% move matches round trip; P&L monotone in the move;
// even +100% does not double your money after exit discount.
const sc = exitScenarios(20000, 1000, 0.25);
near(sc.find((x) => x.movePct === 0).proceeds, rt.proceedsBack, 0.01, '0% scenario = round trip');
ok(sc.every((x, i) => i === 0 || x.pnlUsd > sc[i - 1].pnlUsd), 'P&L monotone in move');
ok(sc.find((x) => x.movePct === 100).pnlPct < 100, 'doubling token < doubling money');
ok(sc.find((x) => x.movePct === -50).pnlPct < -50, 'halving token loses more than half');
// Breakeven move really breaks even.
const be = exitScenarios(20000, 1000, 0.25, [rt.breakevenMovePct])[0];
near(be.pnlUsd, 0, 0.5, 'breakeven scenario P&L ~ 0');

// Depth ladder: price ratio (1+S/q)^2, monotone, exact at +100% (S=q*(sqrt2-1)).
near(sizeToMovePrice(20000, 100), 10000 * (Math.SQRT2 - 1), 0.01, 'size to double price');
const ladder = depthLadder(20000);
ok(ladder.every((x, i) => i === 0 || x.sizeUsd > ladder[i - 1].sizeUsd), 'ladder monotone');
ok(sizeToMovePrice(0, 10) === 0, 'zero reserve ladder safe');

// Split route: proportional split beats best single pool, legs sum to size,
// equal pools split evenly, one pool returns null.
const split = splitRoute(
  [{ reserveUsd: 20000 }, { reserveUsd: 20000 }, { reserveUsd: 60000 }], 5000, 0.25);
ok(split !== null, 'split route computed');
near(split.allocatedUsd, 5000, 0.01, 'legs sum to order size');
ok(split.savingUsd > 0, 'split beats best single pool: $' + split.savingUsd.toFixed(2));
ok(split.totalCostPct < split.bestSingle.roundTrip.totalCostPct, 'split cost % lower');
near(split.legs[2].share, 0.6, 0.001, 'allocation proportional to depth');
const even = splitRoute([{ reserveUsd: 40000 }, { reserveUsd: 40000 }], 2000, 0.25);
near(even.legs[0].legSizeUsd, 1000, 0.01, 'equal pools split evenly');
ok(splitRoute([{ reserveUsd: 40000 }], 2000) === null, 'single pool -> null');
ok(splitRoute([], 2000) === null, 'no pools -> null');
// Split breakeven is below the best single pool's breakeven.
ok(split.breakevenMovePct < split.bestSingle.roundTrip.breakevenMovePct, 'split lowers breakeven');

// Slippage guide: min received falls as tolerance widens; at-risk = gap.
const sg = slippageGuide(20000, 1000, 0.25);
ok(sg.every((x, i) => i === 0 || x.minValueUsd < sg[i - 1].minValueUsd), 'wider tolerance, lower floor');
near(sg[2].expectedValueUsd - sg[2].minValueUsd, sg[2].atRiskUsd, 0.001, 'at-risk = expected - floor');
near(sg[0].expectedValueUsd, rt.buy.effectiveValue, 0.01, 'expected = modelled value received');

console.log(`ALL PASS (${n} assertions, incl. execution-depth)`);
