# TrueFill — Superteam submission text (Trading & Financial Markets)

**Title:** TrueFill — the real fill price before you swap on Solana

**One-liner:** A pre-swap execution terminal for Solana long-tail pools: entry
slippage, exit slippage, round-trip cost, breakeven move and cheapest-pool
ranking from live CoinGecko onchain data — before you trade, not after.

**Description:**
Long-tail traders size positions off the chart price, but the pool decides
the fill. TrueFill is a professional execution desk for Solana pools: a live
market board (trending + new pools, each row showing reserve, 24h volume and
the round-trip cost of a $1,000 trade), search by token name, mint or pool
address, and an order ticket where size ($10–$100k slider/presets) and pool
fee drive every number. For the selected pool it computes entry premium vs
spot, spot value received, exit discount if you sell it all back, proceeds
back at the same price, total round-trip cost, and the headline figure — how
far the token must rise just for you to break even. A log-scale price-impact
curve marks your size; max-size-by-budget tells you the largest trade that
keeps the round trip under 1/3/5%; every sibling pool of the same token is
ranked by round-trip cost with the cheapest fill flagged; hourly OHLCV
candles and a 0–100 execution score with plain-language reasons (cost, depth,
volume churn, pool age, sell pressure) complete the desk. Execution depth
beyond the headline numbers: a one-sentence takeaway for the 10-second read;
cost decomposition (price impact vs pool fees, in dollars); a split-route
planner that allocates one order across every SOL/stable-quote pool of the
token in proportion to depth and prices the saving vs the best single pool;
an exit-scenario table (−50%…+100%, breakeven row highlighted) modelled
against arbitrage-repriced depth (quote side scales with √ of the price
move, so headline breakeven and table always agree); a depth ladder (buy
that moves price +2/5/10/25%); slippage tolerance translated into dollars;
cheapest-fill board sorting, refresh and shareable deep links to the exact
desk. The engine is 48 unit-test assertions, all passing. A live demo pool
loads automatically so a judge gets it in ten seconds with no wallet. Real
example at build time: a trending pool with $26k reserve and $2.55M volume —
a $1,000 trade pays +7.7% entry, −6.7% exit, 13.8% round trip, +16%
breakeven. The model is transparent on the page (constant-product formulas +
worked numeric example), limits are stated honestly (estimates, not quotes;
CLMM caveat; no MEV/tax checks), and the engine is unit-tested pure
functions. Loading, empty and rate-limit states are handled with timeouts and
backoff; a copyable execution report shares the numbers.

**How CoinGecko API is used:**
CoinGecko onchain data is the only market source and drives every figure:
`GET /onchain/networks/solana/trending_pools` and `new_pools` feed the market
board; `GET /onchain/search/pools` powers search;
`GET /onchain/networks/solana/pools/{address}` resolves pasted pool addresses;
`GET /onchain/networks/solana/tokens/{mint}/pools` ranks sibling pools;
`GET /onchain/networks/solana/pools/{address}/ohlcv/hour` draws hourly
candles. Reserve, volume, buy/sell counts, FDV and price feed the
constant-product execution model (entry premium = size/q, exit discount =
value/(q+value), q = reserve/2) and the execution score. Requests go through
a same-origin Cloudflare proxy with an endpoint allowlist and edge cache so
the API key stays server-side; without a key it falls back to GeckoTerminal's
public API (CoinGecko's onchain dataset), declared in the header.
Attribution "Data by CoinGecko API" in the footer, methodology and copied
report.

**How Solana is used:**
The desk analyses Solana mainnet pools exclusively — Raydium, Orca, PumpSwap
and other Solana DEXes from CoinGecko onchain data — and links each pool and
base mint to Solscan so every number is verifiable onchain. Fully read-only:
no wallet connection, no signatures, no trades placed; it is the check you
run before signing anything.

**Links:** DEMO_URL · REPO_URL · VIDEO_URL (fill before submitting)
