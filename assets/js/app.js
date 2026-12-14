import { roundTrip, maxSizeForCost, impactCurve, verdict, costDecomposition,
  exitScenarios, depthLadder, splitRoute, slippageGuide } from './engine.js';

const $ = (id) => document.getElementById(id);
const state = {
  pools: [], board: 'trending', selected: null, compare: [],
  size: 1000, fee: 0.25, source: null, sortCheap: false,
};
const SOL = 'So11111111111111111111111111111111111111112';
// Only pools where the token is the base side and the quote is SOL or a
// major stable are directly executable USD routes; a TOKEN/OTHER pool
// would require holding OTHER first, so it is not a comparable fill.
const MAJOR_QUOTES = new Set([SOL,
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']); // USDT

// ---------- formatting ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n, d = 0) => {
  n = Number(n);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (Math.abs(n) >= 1e4) return '$' + (n / 1e3).toFixed(1) + 'k';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const pct = (n, d = 2) => Number.isFinite(n) ? n.toFixed(d) + '%' : '—';
const price = (n) => {
  n = Number(n);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 100) return '$' + n.toFixed(2);
  if (n >= 1) return '$' + n.toFixed(4);
  if (n >= 0.01) return '$' + n.toFixed(5);
  return '$' + n.toPrecision(3);
};
const age = (iso) => {
  if (!iso) return '—';
  const h = (Date.now() - new Date(iso).getTime()) / 3.6e6;
  if (h < 1) return Math.max(1, Math.round(h * 60)) + 'm';
  if (h < 48) return h.toFixed(1) + 'h';
  return (h / 24).toFixed(1) + 'd';
};
const short = (a) => a && a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : (a || '—');

// ---------- data ----------
async function api(path, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch('/api/' + path, { signal: AbortSignal.timeout(12000) });
      const src = res.headers.get('x-truefill-source');
      if (src) { state.source = src; renderSource(); }
      if (res.status === 429 || res.status >= 500) throw new Error('rate_' + res.status);
      if (!res.ok) throw new Error('http_' + res.status);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await sleep(700 * Math.pow(2, i) + Math.random() * 400);
    }
  }
  throw lastErr;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizePool(p) {
  const a = p.attributes || {};
  const rel = p.relationships || {};
  const idOf = (r) => (r?.data?.id || '').replace(/^solana_/, '');
  const tx = a.transactions?.h24 || {};
  return {
    address: a.address,
    name: a.name || 'Unknown pool',
    dex: rel.dex?.data?.id || 'dex',
    baseMint: idOf(rel.base_token),
    quoteMint: idOf(rel.quote_token),
    priceUsd: Number(a.base_token_price_usd),
    reserveUsd: Number(a.reserve_in_usd),
    volume24hUsd: Number(a.volume_usd?.h24),
    fdvUsd: Number(a.fdv_usd),
    change24h: Number(a.price_change_percentage?.h24),
    change1h: Number(a.price_change_percentage?.h1),
    buys24h: Number(tx.buys) || 0,
    sells24h: Number(tx.sells) || 0,
    createdAt: a.pool_created_at,
  };
}

async function loadBoard(kind) {
  state.board = kind;
  $('tabTrending').classList.toggle('active', kind === 'trending');
  $('tabNew').classList.toggle('active', kind === 'new');
  $('boardStatus').textContent = 'Loading live pools…';
  try {
    const ep = kind === 'trending' ? 'trending_pools' : 'new_pools';
    const json = await api(`onchain/networks/solana/${ep}?page=1`);
    state.pools = (json.data || []).map(normalizePool)
      .filter((p) => p.address && p.reserveUsd > 0 && !p.name.includes('[invalid]'));
    $('boardStatus').textContent =
      `${state.pools.length} live pools · updated ${new Date().toUTCString().slice(17, 25)} UTC`;
    renderBoard(); renderTicker();
    if (!state.selected && state.pools.length) {
      // Demo default: a pool thin enough to teach the lesson, deep enough to be real.
      const demo = state.pools.find((p) => p.reserveUsd > 8000 && p.reserveUsd < 400000)
        || state.pools[0];
      selectPool(demo, { scroll: false });
    }
  } catch {
    $('boardStatus').innerHTML =
      'Live data is rate-limiting us right now. <button type="button" id="boardRetry" class="tab">Retry</button>';
    $('boardRetry')?.addEventListener('click', () => loadBoard(kind));
  }
}

function renderSource() {
  $('sourceChip').textContent = state.source === 'coingecko-api'
    ? 'CoinGecko API (keyed)' : 'CoinGecko onchain · GeckoTerminal public';
}

function renderTicker() {
  const items = state.pools.slice(0, 14).map((p) => {
    const cls = p.change24h >= 0 ? 'up' : 'down';
    const sign = p.change24h >= 0 ? '+' : '';
    return `<span><b>${esc(p.name)}</b> ${price(p.priceUsd)} <span class="${cls}">${sign}${pct(p.change24h, 1)}</span> · res ${usd(p.reserveUsd)}</span>`;
  }).join('');
  $('tickerTrack').innerHTML = items + items;
}

function rtClass(cost) { return cost < 3 ? 'rt-good' : cost < 10 ? 'rt-mid' : 'rt-bad'; }

function renderBoard() {
  const rows = state.sortCheap
    ? [...state.pools].sort((a, b) =>
        roundTrip(a.reserveUsd, 1000, state.fee).totalCostPct -
        roundTrip(b.reserveUsd, 1000, state.fee).totalCostPct)
    : state.pools;
  $('poolList').innerHTML = rows.map((p) => {
    const rt = roundTrip(p.reserveUsd, 1000, state.fee).totalCostPct;
    const sel = state.selected?.address === p.address ? ' selected' : '';
    return `<li class="pool-row${sel}" data-addr="${esc(p.address)}" tabindex="0" role="button"
      aria-label="Analyse ${esc(p.name)}">
      <span><span class="pool-name">${esc(p.name)}</span><br>
      <span class="pool-sub">${esc(p.dex)} · ${age(p.createdAt)} old</span></span>
      <span class="pool-num">${usd(p.reserveUsd)}</span>
      <span class="pool-num">${usd(p.volume24hUsd)}</span>
      <span class="pool-rt ${rtClass(rt)}">${pct(rt, 1)}</span></li>`;
  }).join('');
  document.querySelectorAll('.pool-row').forEach((row) => {
    const pick = () => {
      const p = state.pools.find((x) => x.address === row.dataset.addr);
      if (p) selectPool(p);
    };
    row.addEventListener('click', pick);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
  });
}

// ---------- selection & analysis ----------
async function selectPool(pool, opts = {}) {
  state.selected = pool;
  try {
    const u = new URL(location.href);
    u.searchParams.set('pool', pool.address);
    u.searchParams.set('size', state.size);
    u.searchParams.set('fee', state.fee);
    history.replaceState(null, '', u);
  } catch { /* file:// etc. */ }
  renderBoard(); renderAnalysis();
  loadCompare(pool); loadOhlcv(pool);
  if (opts.scroll !== false && window.innerWidth < 820) {
    document.querySelector('.hero')?.scrollIntoView({ behavior: 'smooth' });
  }
}

async function loadCompare(pool) {
  const tbody = document.querySelector('#compareTable tbody');
  if (!pool.baseMint) { tbody.innerHTML = emptyRow('No base token for this pool.'); return; }
  tbody.innerHTML = emptyRow('Loading pools for this token…');
  try {
    const json = await api(`onchain/networks/solana/tokens/${pool.baseMint}/pools?page=1`);
    state.compare = (json.data || []).map(normalizePool)
      .filter((p) => p.reserveUsd > 0 && !p.name.includes('[invalid]')
        && p.baseMint === pool.baseMint
        && (MAJOR_QUOTES.has(p.quoteMint) || p.address === pool.address)
        && (p.reserveUsd >= 500 || p.address === pool.address))
      .sort((a, b) => roundTrip(a.reserveUsd, state.size, state.fee).totalCostPct
        - roundTrip(b.reserveUsd, state.size, state.fee).totalCostPct)
      .slice(0, 8);
    renderCompare();
  } catch {
    tbody.innerHTML = emptyRow('Could not load sibling pools (rate limit). The desk above still works.');
  }
}
const emptyRow = (t) => `<tr><td colspan="8" class="empty-cell">${esc(t)}</td></tr>`;

function renderCompare() {
  const tbody = document.querySelector('#compareTable tbody');
  if (!state.compare.length) { tbody.innerHTML = emptyRow('No other pools found for this token.'); return; }
  tbody.innerHTML = state.compare.map((p, i) => {
    const rt = roundTrip(p.reserveUsd, state.size, state.fee);
    const here = state.selected?.address === p.address;
    return `<tr class="${i === 0 ? 'best' : ''}">
      <td>${esc(p.name)} ${i === 0 ? '<span class="best-tag">CHEAPEST FILL</span>' : ''}${here ? ' <span class="best-tag">● SELECTED</span>' : ''}</td>
      <td>${esc(p.dex)}</td><td>${usd(p.reserveUsd)}</td><td>${usd(p.volume24hUsd)}</td>
      <td>${rt.buy.premiumPct > 999 ? '&gt;999%' : pct(rt.buy.premiumPct, 1)}</td><td>${pct(rt.sell.discountPct, 1)}</td>
      <td class="${rtClass(rt.totalCostPct)}">${pct(rt.totalCostPct, 1)}</td>
      <td><button type="button" class="tab" data-compare="${esc(p.address)}">Run</button></td></tr>`;
  }).join('');
  renderSplit();
  tbody.querySelectorAll('[data-compare]').forEach((b) =>
    b.addEventListener('click', () => {
      const p = state.compare.find((x) => x.address === b.dataset.compare);
      if (p) selectPool(p);
    }));
}

async function loadOhlcv(pool) {
  const box = $('ohlcvChart');
  box.innerHTML = '<p class="skeleton">Loading hourly candles…</p>';
  try {
    const json = await api(
      `onchain/networks/solana/pools/${pool.address}/ohlcv/hour?aggregate=1&limit=48&currency=usd`);
    const rows = (json.data?.attributes?.ohlcv_list || [])
      .map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }))
      .filter((r) => r.c > 0).reverse();
    if (rows.length < 3) throw new Error('thin');
    $('ohlcvNote').textContent = `CoinGecko OHLCV · ${rows.length} hourly candles`;
    box.innerHTML = candleSvg(rows);
  } catch {
    box.innerHTML = '<p class="skeleton">Hourly candles unavailable for this pool right now — impact analysis above is unaffected.</p>';
  }
}

function candleSvg(rows) {
  const W = 860, H = 170, pad = 8;
  const hi = Math.max(...rows.map((r) => r.h)), lo = Math.min(...rows.map((r) => r.l));
  const span = hi - lo || hi * 0.01 || 1;
  const y = (v) => pad + (1 - (v - lo) / span) * (H - pad * 2);
  const bw = (W - pad * 2) / rows.length;
  const candles = rows.map((r, i) => {
    const x = pad + i * bw, up = r.c >= r.o;
    const col = up ? '#34d399' : '#f87171';
    const top = y(Math.max(r.o, r.c)), bot = y(Math.min(r.o, r.c));
    return `<line x1="${x + bw / 2}" y1="${y(r.h)}" x2="${x + bw / 2}" y2="${y(r.l)}" stroke="${col}" stroke-width="1"/>
      <rect x="${x + bw * 0.18}" y="${top}" width="${bw * 0.64}" height="${Math.max(1.5, bot - top)}" fill="${col}"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Hourly price candles">${candles}
    <text x="${pad}" y="14" fill="#8fa3c0" font-size="11" font-family="monospace">high ${price(hi)}</text>
    <text x="${W - pad}" y="${H - 4}" fill="#8fa3c0" font-size="11" font-family="monospace" text-anchor="end">low ${price(lo)}</text></svg>`;
}

function impactSvg(pool) {
  const pts = impactCurve(pool.reserveUsd, state.fee);
  if (!pts.length) return '<p class="skeleton">No reserve data.</p>';
  const W = 860, H = 230, L = 54, R = 14, T = 14, B = 30;
  const xMin = Math.log10(pts[0].size), xMax = Math.log10(pts[pts.length - 1].size);
  const yMax = Math.min(100, Math.max(10, Math.ceil(Math.max(...pts.map((p) => p.costPct)) / 10) * 10));
  const x = (s) => L + (Math.log10(s) - xMin) / (xMax - xMin) * (W - L - R);
  const y = (c) => T + (1 - Math.min(c, yMax) / yMax) * (H - T - B);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.size).toFixed(1)},${y(p.costPct).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts[pts.length - 1].size).toFixed(1)},${H - B} L${L},${H - B} Z`;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const v = yMax * f, yy = y(v);
    return `<line x1="${L}" y1="${yy}" x2="${W - R}" y2="${yy}" stroke="#1c2a44"/>
      <text x="${L - 6}" y="${yy + 4}" fill="#5d7194" font-size="10.5" font-family="monospace" text-anchor="end">${v.toFixed(0)}%</text>`;
  }).join('');
  const ticks = [10, 100, 1000, 10000, 100000, 1000000]
    .filter((s) => s >= pts[0].size && s <= pts[pts.length - 1].size)
    .map((s) => `<text x="${x(s)}" y="${H - 10}" fill="#5d7194" font-size="10.5"
      font-family="monospace" text-anchor="middle">$${s >= 1000 ? s / 1000 + 'k' : s}</text>`).join('');
  const cur = roundTrip(pool.reserveUsd, state.size, state.fee);
  const cx = x(Math.min(Math.max(state.size, pts[0].size), pts[pts.length - 1].size));
  const cy = y(cur.totalCostPct);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Round-trip cost versus trade size">
    ${grid}<path d="${area}" fill="rgba(34,211,238,.10)"/>
    <path d="${line}" fill="none" stroke="#22d3ee" stroke-width="2.5"/>
    <line x1="${cx}" y1="${T}" x2="${cx}" y2="${H - B}" stroke="#fbbf24" stroke-dasharray="4 4"/>
    <circle cx="${cx}" cy="${cy}" r="5" fill="#fbbf24" stroke="#070d18" stroke-width="2"/>
    <text x="${Math.min(cx + 10, W - 190)}" y="${Math.max(cy - 10, 16)}" fill="#fbbf24"
      font-size="12.5" font-family="monospace" font-weight="bold">${usd(state.size)} → ${pct(cur.totalCostPct, 1)} round trip</text>
    ${ticks}</svg>`;
}

function renderSplit() {
  const box = $('splitBody');
  if (!box) return;
  const pools = state.compare.slice(0, 5);
  const plan = splitRoute(pools, state.size, state.fee);
  if (!plan) {
    box.innerHTML = '<p class="skeleton">Needs at least two pools of this token with live reserves — ' +
      'when they exist, the desk plans the cheapest split here.</p>';
    return;
  }
  const legs = plan.legs.map((l) =>
    `<div class="split-leg mono"><span class="split-name">${esc(l.pool.name)} <span class="pool-sub">${esc(l.pool.dex)}</span></span>` +
    `<span class="split-bar"><i style="width:${Math.max(2, l.share * 100).toFixed(1)}%"></i></span>` +
    `<b>${usd(l.legSizeUsd)}</b><span class="split-share">${pct(l.share * 100, 0)}</span></div>`).join('');
  const saving = plan.savingUsd > 0.5
    ? `Splitting saves <b class="up">${usd(plan.savingUsd, 2)}</b> (${plan.savingPctPoints.toFixed(2)} pts) ` +
      `vs the best single pool (${esc(plan.bestSingle.pool.name)}, ${pct(plan.bestSingle.roundTrip.totalCostPct)} round trip).`
    : 'At this size the best single pool is already near-optimal; splitting gains under $0.50.';
  box.innerHTML =
    `<p class="split-summary">Route <b>${usd(state.size)}</b> across <b>${plan.legs.length} pools</b> ` +
    `in proportion to depth → round trip <b>${pct(plan.totalCostPct)}</b> (${usd(plan.totalCostUsd, 2)}), ` +
    `breakeven <b>+${pct(plan.breakevenMovePct, 1)}</b>. ${saving}</p>` + legs +
    '<p class="panel-foot">Assumes the same fee tier in every pool and independent reserves; ' +
    'each leg is sold back into its own pool. Aggregators may route differently.</p>';
}

function renderScenarios(p, rt) {
  const tbody = document.querySelector('#scenarioTable tbody');
  if (!tbody) return;
  const moves = [-50, -25, 0, rt.breakevenMovePct, 25, 50, 100]
    .filter((m, i, a) => Number.isFinite(m) && a.findIndex((x) => Math.abs(x - m) < 0.05) === i)
    .sort((a, b) => a - b);
  tbody.innerHTML = exitScenarios(p.reserveUsd, state.size, state.fee, moves).map((s) => {
    const isBe = Math.abs(s.movePct - rt.breakevenMovePct) < 0.05;
    const cls = s.pnlUsd >= 0 ? 'up' : 'down';
    return `<tr class="${isBe ? 'best' : ''}"><td>${s.movePct >= 0 ? '+' : ''}${pct(s.movePct, 1)}` +
      `${isBe ? ' <span class="best-tag">BREAKEVEN</span>' : ''}</td>` +
      `<td>${usd(s.spotValue, 2)}</td><td>${usd(s.proceeds, 2)}</td>` +
      `<td class="${cls}">${s.pnlUsd >= 0 ? '+' : '−'}${usd(Math.abs(s.pnlUsd), 2)} (${pct(s.pnlPct, 1)})</td>` +
      `<td>${pct(s.exitDiscountPct, 1)}</td></tr>`;
  }).join('');
}

// ---------- render analysis ----------
function renderAnalysis() {
  const p = state.selected;
  if (!p) return;
  const v = verdict(p, state.size, state.fee);
  const rt = v.roundTrip;
  $('poolTitle').textContent = p.name;
  $('poolMeta').innerHTML =
    `pool <a href="https://solscan.io/account/${esc(p.address)}" target="_blank" rel="noopener">${esc(short(p.address))}</a>` +
    ` · base <a href="https://solscan.io/token/${esc(p.baseMint)}" target="_blank" rel="noopener">${esc(short(p.baseMint))}</a>` +
    ` · ${esc(p.dex)} · FDV ${usd(p.fdvUsd)}`;
  $('verdictScore').textContent = v.score;
  $('verdictScore').style.color = v.score >= 62 ? 'var(--green)' : v.score >= 42 ? 'var(--amber)' : 'var(--red)';
  $('verdictGrade').textContent = v.grade;
  $('kpiPrice').textContent = price(p.priceUsd);
  const d = $('kpiDelta');
  d.textContent = `${p.change24h >= 0 ? '▲' : '▼'} ${pct(Math.abs(p.change24h), 1)} 24h`;
  d.className = 'kpi-delta mono ' + (p.change24h >= 0 ? 'up' : 'down');
  $('kpiReserve').textContent = usd(p.reserveUsd);
  $('kpiVolume').textContent = usd(p.volume24hUsd);
  $('kpiVolRatio').textContent = p.reserveUsd
    ? (p.volume24hUsd / p.reserveUsd).toFixed(2) + '× reserve churn' : '';
  $('kpiAge').textContent = age(p.createdAt);
  $('kpiDex').textContent = 'on ' + p.dex;
  $('kpiTrades').textContent = (p.buys24h + p.sells24h).toLocaleString('en-US');
  $('kpiFlow').textContent = `${p.buys24h.toLocaleString()} buys · ${p.sells24h.toLocaleString()} sells`;
  $('impactChart').innerHTML = impactSvg(p);
  const sev = rt.totalCostPct >= 10 ? 'sev-bad' : rt.totalCostPct >= 3 ? 'sev-mid' : 'sev-good';
  const take = $('takeaway');
  take.className = 'takeaway ' + sev;
  take.innerHTML = `A <b>${usd(state.size)}</b> trade in <b>${esc(p.name)}</b> burns ` +
    `<b>${usd(rt.totalCostUsd, 2)} (${pct(rt.totalCostPct, 1)})</b> on the round trip before the price moves at all — ` +
    `the token must rise <b>+${pct(rt.breakevenMovePct, 1)}</b> just for you to break even. ` +
    `Verdict: <b>${esc(v.grade)}</b> (${v.score}/100).`;

  const line = (label, value, cls = '') =>
    `<div class="tline ${cls}"><span>${label}</span><b>${value}</b></div>`;
  const tokens = p.priceUsd > 0 ? rt.buy.effectiveValue / p.priceUsd : NaN;
  const quoteShare = p.reserveUsd ? (state.size / (p.reserveUsd / 2)) * 100 : NaN;
  $('ticketLines').innerHTML =
    line('Entry premium vs spot', '+' + pct(rt.buy.premiumPct)) +
    line('Avg fill price (pre-fee)', price(p.priceUsd * (1 + rt.buy.premiumPct / 100))) +
    line('Spot value received', usd(rt.buy.effectiveValue, 2)) +
    line('Est. tokens received', Number.isFinite(tokens)
      ? tokens.toLocaleString('en-US', { maximumFractionDigits: tokens >= 1000 ? 0 : 4 }) : '—') +
    line('Your size vs quote side', pct(quoteShare, 2)) +
    line('Exit discount (sell all)', '−' + pct(rt.sell.discountPct)) +
    line('You get back, same price', usd(rt.proceedsBack, 2)) +
    line('ROUND-TRIP COST', `${usd(rt.totalCostUsd, 2)} · ${pct(rt.totalCostPct)}`, 'total');

  const dec = costDecomposition(p.reserveUsd, state.size, state.fee);
  $('decompImpact').style.width = dec.impactSharePct.toFixed(1) + '%';
  $('decompFee').style.width = dec.feeSharePct.toFixed(1) + '%';
  $('decompImpactVal').textContent = `${usd(dec.impactUsd, 2)} · ${pct(dec.impactSharePct, 0)}`;
  $('decompFeeVal').textContent = `${usd(dec.feeUsd, 2)} · ${pct(dec.feeSharePct, 0)}`;
  $('depthLadder').innerHTML = depthLadder(p.reserveUsd).map((d) =>
    `<div class="maxsize-row mono"><span>move price +${d.movePct}%</span><b>${usd(d.sizeUsd)}</b></div>`).join('');
  $('slipGuide').innerHTML = slippageGuide(p.reserveUsd, state.size, state.fee).map((g) =>
    `<div class="maxsize-row mono"><span>${pct(g.tolerancePct, 1)} tolerance</span>` +
    `<b>min ${usd(g.minValueUsd, 2)}</b></div>`).join('');
  renderScenarios(p, rt);
  $('breakevenValue').textContent = '+' + pct(rt.breakevenMovePct, 1);
  $('max1').textContent = usd(maxSizeForCost(p.reserveUsd, 1, state.fee));
  $('max3').textContent = usd(maxSizeForCost(p.reserveUsd, 3, state.fee));
  $('max5').textContent = usd(maxSizeForCost(p.reserveUsd, 5, state.fee));
  $('reasonList').innerHTML = v.reasons.map((r) => `<li>${esc(r)}</li>`).join('');
  renderCompare();
}

// ---------- search ----------
async function search(q) {
  q = q.trim();
  if (!q) return;
  toast(null);
  $('boardStatus').textContent = 'Searching…';
  try {
    let pools = [];
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
      // Address: try as pool first, then as token.
      try {
        const one = await api(`onchain/networks/solana/pools/${q}`);
        if (one.data) pools = [normalizePool(one.data)];
      } catch { /* fall through to token */ }
      if (!pools.length) {
        const json = await api(`onchain/networks/solana/tokens/${q}/pools?page=1`);
        pools = (json.data || []).map(normalizePool).filter((p) => p.reserveUsd > 0);
      }
    } else {
      const json = await api(`onchain/search/pools?query=${encodeURIComponent(q)}&network=solana&page=1`);
      pools = (json.data || []).map(normalizePool).filter((p) => p.reserveUsd > 0);
    }
    if (!pools.length) {
      $('boardStatus').textContent = 'No Solana pools found for that search.';
      toast('No pools found — check the address or try the token name.');
      return;
    }
    pools.sort((a, b) => b.reserveUsd - a.reserveUsd);
    state.pools = pools.slice(0, 20);
    $('boardStatus').textContent = `${pools.length} pool(s) found · deepest first`;
    renderBoard();
    selectPool(state.pools[0]);
  } catch {
    $('boardStatus').textContent = 'Search failed — data source is rate-limiting. Try again in a few seconds.';
    toast('Search hit the data rate limit. Give it a few seconds and retry.');
  }
}

function toast(msg) {
  const t = $('toast');
  if (!msg) { t.hidden = true; return; }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._h);
  toast._h = setTimeout(() => { t.hidden = true; }, 5200);
}

// ---------- controls ----------
const sizeFromSlider = (v) => Math.round(10 * Math.pow(100000 / 10, v / 100) / 10) * 10;
const sliderFromSize = (s) => Math.round(100 * Math.log(s / 10) / Math.log(100000 / 10));
function setSize(s, fromSlider = false) {
  state.size = Math.min(1000000, Math.max(10, Math.round(Number(s) || 10)));
  $('sizeInput').value = state.size;
  if (!fromSlider) $('sizeRange').value = sliderFromSize(state.size);
  renderAnalysis();
}
$('sizeRange').addEventListener('input', (e) => setSize(sizeFromSlider(+e.target.value), true));
$('sizeInput').addEventListener('change', (e) => setSize(e.target.value));
document.querySelectorAll('[data-size]').forEach((b) =>
  b.addEventListener('click', () => setSize(+b.dataset.size)));
$('feeSelect').addEventListener('change', (e) => {
  state.fee = Number(e.target.value); renderBoard(); renderAnalysis();
});
$('sortCheap').addEventListener('click', () => {
  state.sortCheap = !state.sortCheap;
  $('sortCheap').classList.toggle('active', state.sortCheap);
  $('sortCheap').setAttribute('aria-pressed', String(state.sortCheap));
  renderBoard();
});
$('refreshBoard').addEventListener('click', () => loadBoard(state.board));
$('shareLink').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $('copyStatus').textContent = 'Desk link copied ✓';
  } catch { $('copyStatus').textContent = 'Clipboard blocked — copy the address bar URL.'; }
  setTimeout(() => { $('copyStatus').textContent = ''; }, 3000);
});
$('tabTrending').addEventListener('click', () => loadBoard('trending'));
$('tabNew').addEventListener('click', () => loadBoard('new'));
$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault(); search($('searchInput').value);
});
$('copyReport').addEventListener('click', async () => {
  const p = state.selected;
  if (!p) return;
  const v = verdict(p, state.size, state.fee), rt = v.roundTrip;
  const text =
`TRUEFILL execution report — ${p.name} (${p.dex})
Pool ${p.address}
Reserve ${usd(p.reserveUsd)} · Vol24h ${usd(p.volume24hUsd)} · Age ${age(p.createdAt)}
Trade ${usd(state.size)} · fee ${state.fee}%/leg
Entry premium +${pct(rt.buy.premiumPct)} · Exit discount −${pct(rt.sell.discountPct)}
Round-trip cost ${usd(rt.totalCostUsd, 2)} (${pct(rt.totalCostPct)}) · breakeven move +${pct(rt.breakevenMovePct, 1)}
Verdict ${v.grade} (${v.score}/100)
Cost split: impact ${usd(costDecomposition(p.reserveUsd, state.size, state.fee).impactUsd, 2)} · fees ${usd(costDecomposition(p.reserveUsd, state.size, state.fee).feeUsd, 2)}
Estimate from live CoinGecko onchain data — not a quote. Data by CoinGecko API.`;
  try {
    await navigator.clipboard.writeText(text);
    $('copyStatus').textContent = 'Report copied ✓';
  } catch {
    $('copyStatus').textContent = 'Clipboard blocked by the browser.';
  }
  setTimeout(() => { $('copyStatus').textContent = ''; }, 3000);
});

setInterval(() => {
  $('clock').textContent = new Date().toUTCString().slice(17, 25);
}, 1000);
(async function init() {
  const q = new URLSearchParams(location.search);
  const size = Number(q.get('size')), fee = Number(q.get('fee'));
  if (size >= 10) state.size = Math.min(1000000, size);
  if ([0.05, 0.25, 0.5, 1, 2].includes(fee)) { state.fee = fee; $('feeSelect').value = String(fee); }
  $('sizeInput').value = state.size;
  $('sizeRange').value = sliderFromSize(state.size);
  const poolAddr = q.get('pool');
  loadBoard('trending');
  if (poolAddr && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(poolAddr)) {
    try {
      const one = await api(`onchain/networks/solana/pools/${poolAddr}`);
      if (one.data) selectPool(normalizePool(one.data), { scroll: false });
    } catch { /* demo pool from the board stays */ }
  }
})();
