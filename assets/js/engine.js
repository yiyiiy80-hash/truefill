// TrueFill execution-cost engine — pure functions, unit-tested.
//
// Model: a Solana long-tail pool is approximated as a constant-product market
// (x*y=k) whose two sides are worth reserve/2 USD each at spot. This is the
// standard first-order model for Raydium/Orca/PumpSwap-style pools and it is
// deliberately conservative: concentrated-liquidity pools can fill better
// inside their range and much worse outside it, which the UI states plainly.
//
// Buy leg (spend S USD of quote into quote reserve q = reserve/2):
//   average fill price vs spot  = (q + S) / q        -> premium = S / q
//   spot value of tokens received = S * q / (q + S)
// Sell leg (sell tokens whose spot value is V into the same pool):
//   proceeds = V * q / (q + V)                        -> discount = V / (q + V)
// Round trip = buy then immediately sell everything received, fee f per leg.
// All figures are estimates from live reserve data, never quotes.

export function quoteSide(reserveUsd) {
  const r = Number(reserveUsd);
  return Number.isFinite(r) && r > 0 ? r / 2 : 0;
}

export function buyLeg(reserveUsd, sizeUsd, feePct = 0.25) {
  const q = quoteSide(reserveUsd);
  const s = Math.max(0, Number(sizeUsd) || 0);
  const f = clampFee(feePct);
  if (!q || !s) return zeroLeg(s);
  const premium = s / q;                       // avg price above spot, fraction
  const spotValueReceived = (s * q) / (q + s); // what the tokens are "worth" at spot
  const feeUsd = s * f;
  const effectiveValue = spotValueReceived * (1 - f);
  return {
    sizeUsd: s,
    premiumPct: premium * 100,
    spotValueReceived,
    feeUsd,
    effectiveValue,
    costPct: (1 - effectiveValue / s) * 100,
    costUsd: s - effectiveValue,
  };
}

export function sellLeg(reserveUsd, spotValueUsd, feePct = 0.25) {
  const q = quoteSide(reserveUsd);
  const v = Math.max(0, Number(spotValueUsd) || 0);
  const f = clampFee(feePct);
  if (!q || !v) return zeroLeg(v);
  const discount = v / (q + v);
  const proceedsGross = (v * q) / (q + v);
  const proceeds = proceedsGross * (1 - f);
  return {
    sizeUsd: v,
    discountPct: discount * 100,
    proceeds,
    feeUsd: proceedsGross * f,
    costPct: (1 - proceeds / v) * 100,
    costUsd: v - proceeds,
  };
}

// Buy S USD worth, then immediately sell the whole position back into the
// same pool. This is the number a chart never shows: what the round trip
// costs before the price moves at all.
export function roundTrip(reserveUsd, sizeUsd, feePct = 0.25) {
  const buy = buyLeg(reserveUsd, sizeUsd, feePct);
  const sell = sellLeg(reserveUsd, buy.effectiveValue, feePct);
  const s = Math.max(0, Number(sizeUsd) || 0);
  const back = sell.proceeds;
  return {
    sizeUsd: s,
    buy,
    sell,
    proceedsBack: back,
    totalCostUsd: s - back,
    totalCostPct: s ? (1 - back / s) * 100 : 0,
    breakevenMovePct: back > 0 ? (s / back - 1) * 100 : Infinity,
  };
}

// Largest size whose round-trip cost stays at or under targetPct.
// Bisection on the monotone cost curve; returns 0 if even $1 is too costly.
export function maxSizeForCost(reserveUsd, targetPct, feePct = 0.25) {
  const q = quoteSide(reserveUsd);
  if (!q || !(targetPct > 0)) return 0;
  let lo = 0, hi = q * 4;
  if (roundTrip(reserveUsd, 1, feePct).totalCostPct > targetPct) return 0;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (roundTrip(reserveUsd, mid, feePct).totalCostPct <= targetPct) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function impactCurve(reserveUsd, feePct = 0.25, points = 42) {
  const q = quoteSide(reserveUsd);
  if (!q) return [];
  const min = Math.max(10, q / 5000);
  const max = q * 2;
  const out = [];
  for (let i = 0; i < points; i++) {
    const size = min * Math.pow(max / min, i / (points - 1));
    out.push({ size, costPct: roundTrip(reserveUsd, size, feePct).totalCostPct });
  }
  return out;
}

// Risk verdict from execution cost + pool health. Transparent thresholds.
export function verdict(pool, sizeUsd, feePct = 0.25) {
  const rt = roundTrip(pool.reserveUsd, sizeUsd, feePct);
  const reasons = [];
  let score = 100;
  const cost = rt.totalCostPct;
  if (cost >= 25) { score -= 55; reasons.push(`Round trip burns ${fmt(cost)}% before any price move`); }
  else if (cost >= 10) { score -= 38; reasons.push(`Round trip costs ${fmt(cost)}% — the token must move that much just to break even`); }
  else if (cost >= 4) { score -= 22; reasons.push(`Round trip costs ${fmt(cost)}%, heavy for a single trade`); }
  else if (cost >= 1.5) { score -= 10; reasons.push(`Round trip costs ${fmt(cost)}%`); }
  else reasons.push(`Round trip costs only ${fmt(cost)}% at this size`);

  const reserve = Number(pool.reserveUsd) || 0;
  if (reserve < 5000) { score -= 20; reasons.push('Reserve under $5k — one wallet can move this pool'); }
  else if (reserve < 25000) { score -= 10; reasons.push('Thin reserve — exits compete with everyone else'); }
  else if (reserve >= 250000) reasons.push('Deep reserve for a long-tail pool');

  const volRatio = reserve ? (Number(pool.volume24hUsd) || 0) / reserve : 0;
  if (volRatio > 8) { score -= 12; reasons.push(`24h volume is ${fmt(volRatio)}× the reserve — churn, not depth`); }
  else if (volRatio > 3) { score -= 6; reasons.push(`24h volume ${fmt(volRatio)}× reserve`); }

  const ageH = pool.createdAt ? (Date.now() - new Date(pool.createdAt).getTime()) / 3.6e6 : null;
  if (ageH !== null && ageH < 2) { score -= 12; reasons.push('Pool is under 2 hours old'); }
  else if (ageH !== null && ageH < 24) { score -= 6; reasons.push('Pool is under a day old'); }

  const sells = Number(pool.sells24h) || 0, buys = Number(pool.buys24h) || 0;
  if (buys + sells > 100 && sells / (buys + sells) > 0.58) {
    score -= 8; reasons.push('Sell pressure: most 24h trades are exits');
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  const grade = score >= 80 ? 'CLEAN FILL' : score >= 62 ? 'TRADEABLE' :
    score >= 42 ? 'EXPENSIVE' : score >= 22 ? 'TRAP RISK' : 'DO NOT TOUCH';
  return { score, grade, reasons, roundTrip: rt };
}

function clampFee(feePct) {
  const f = Number(feePct);
  return Number.isFinite(f) ? Math.min(0.05, Math.max(0, f / 100)) : 0.0025;
}
function zeroLeg(s) {
  return { sizeUsd: s, premiumPct: 0, discountPct: 0, spotValueReceived: 0,
    proceeds: 0, feeUsd: 0, effectiveValue: 0, costPct: 0, costUsd: 0 };
}
function fmt(n) { return n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2); }
