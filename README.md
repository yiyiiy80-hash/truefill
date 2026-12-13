# TrueFill / Desk — the real fill price before you swap

**Superteam × CoinGecko “Long Tail” · Trading & Financial Markets**

The chart shows a price. The pool decides your fill. TrueFill is a pre-swap
execution terminal for Solana long-tail pools: pick any trending/new pool, or
search/paste a token or pool address, set your trade size, and see — from live
CoinGecko onchain reserve data — the entry premium, the exit discount, the
full round-trip cost, the move the token must make just for you to break even,
the maximum size for a 1%/3%/5% cost budget, and which pool of the same token
fills cheapest. No wallet, no signup, read-only.

![TrueFill desk](screenshots/01-desk.png)
![Impact curve and pool comparison](screenshots/02-full.png)
![Mobile](screenshots/03-mobile.png)

## Why it exists

Long-tail traders size positions off the chart price. In a pool with $26k of
reserve and $2.55M of 24h volume (a real trending pool at build time), a
$1,000 buy pays a **+7.7% entry premium**, selling it straight back loses
another **−6.7%**, and the round trip burns **13.8%** — the token must rise
**16%** before the trade makes a cent. Volume looked like depth; it was churn
(98× the reserve). TrueFill makes that visible *before* the swap, with the
formula on the page.

## What it does

- **Market board** — trending and new Solana pools with reserve, 24h volume and
  the round-trip cost of a $1,000 trade on every row.
- **Order ticket** — size slider/presets ($10–$100k), pool-fee selector, entry
  premium, spot value received, exit discount, proceeds back, round-trip cost.
- **Breakeven move** — the headline number: how far the token must run for you
  to be flat.
- **Price impact curve** — round-trip cost vs size (log scale), your size marked.
- **Max size by cost budget** — largest trade that keeps the round trip ≤1/3/5%.
- **Same token, every pool** — sibling pools ranked by round-trip cost at your
  size, cheapest fill flagged, one click to re-run the desk on another pool.
- **Hourly OHLCV candles** and an execution score (0–100) with plain-language
  reasons: cost, reserve depth, volume churn, pool age, sell pressure.
- **Copyable execution report** for sharing the numbers.
- Live demo pool loads automatically; search accepts names, token mints and
  pool addresses. Loading/error/empty states, timeouts and 429 backoff included.

## How CoinGecko API is used

CoinGecko onchain data is the product's only market source:

- `GET /onchain/networks/solana/trending_pools` and `new_pools` — market board
- `GET /onchain/search/pools?query=…&network=solana` — token/pool search
- `GET /onchain/networks/solana/pools/{address}` — address lookup
- `GET /onchain/networks/solana/tokens/{mint}/pools` — sibling-pool comparison
- `GET /onchain/networks/solana/pools/{address}/ohlcv/hour` — hourly candles

Reserve, volume, transactions, FDV and price from those responses drive every
number on screen. Requests go through a same-origin Cloudflare Pages worker
(`_worker.js`, endpoint allowlist, 60s edge cache) so the API key stays
server-side. With the `COINGECKO_API_KEY` secret set it calls
`api.coingecko.com`; without it, it falls back to GeckoTerminal's public API
(CoinGecko's onchain dataset, same response shape) and the header declares
which source served the page. Attribution “Data by CoinGecko API” is in the
footer, the methodology section and the copied report.

## How Solana is used

The desk analyses Solana mainnet pools exclusively — Raydium, Orca, PumpSwap
and other Solana DEXes surfaced by CoinGecko onchain data — and links every
pool and base mint to Solscan so each figure is verifiable onchain. It is
fully read-only: no wallet connection, no signatures, no trades placed.

## The model (transparent, on the page)

Constant-product approximation, quote reserve `q = reserve / 2`:

- entry premium = `size / q`
- exit discount = `value / (q + value)`
- round trip = buy, then sell everything back, fee charged per leg

Worked example in the UI: $20,000 reserve, $1,000 trade, 0.25% fee → +10.0%
entry, ≈$907 received, ≈$829 back, **17.1% round trip**, +20.6% breakeven.
The engine (`assets/js/engine.js`) is pure functions with unit tests
(`node tests/engine.test.mjs` → ALL PASS, 24 assertions).

Honest limits, also stated in the UI: estimates from live reserves, not
quotes; concentrated-liquidity pools can fill better in-range and far worse
out-of-range (the model is conservative); no MEV/priority-fee/token-tax/
honeypot checks.

## Run it

```bash
# local, zero secrets (uses GeckoTerminal public API via the dev proxy)
node tools/dev-server.mjs 8797
# open http://localhost:8797

# tests
node tests/engine.test.mjs
```

Deploy: Cloudflare Pages Direct Upload of the project root (no build command).
Optional secret `COINGECKO_API_KEY` (and `COINGECKO_PLAN=demo|pro`) switches
the worker to keyed CoinGecko API access. See `.env.example` — never commit a
real key.

## Structure

```
index.html            terminal UI
assets/css/style.css  slate/cyan desk theme, tabular mono numerals
assets/js/engine.js   execution-cost model (pure, tested)
assets/js/app.js      data, charts (inline SVG), interactions
_worker.js            Cloudflare proxy + endpoint allowlist
tools/dev-server.mjs  local dev server mirroring the worker
tests/engine.test.mjs unit tests
screenshots/          desktop + mobile captures with live data
video/                demo video
```
