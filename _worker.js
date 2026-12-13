// TrueFill Cloudflare Pages worker.
// /api/* -> CoinGecko onchain data. With COINGECKO_API_KEY secret set it uses
// api.coingecko.com (Demo/Pro header); otherwise it falls back to
// GeckoTerminal's public API (CoinGecko's onchain dataset, same response
// shape) so the demo works with zero secrets. The fallback is declared in
// the UI via the x-truefill-source header. The key never reaches the browser.
const ALLOWED = [
  /^onchain\/networks\/solana\/(trending_pools|new_pools)$/,
  /^onchain\/networks\/solana\/pools\/[A-Za-z0-9]+$/,
  /^onchain\/networks\/solana\/pools\/[A-Za-z0-9]+\/(ohlcv\/(minute|hour|day)|trades)$/,
  /^onchain\/networks\/solana\/tokens\/[A-Za-z0-9]+\/pools$/,
  /^onchain\/search\/pools$/,
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
    const path = url.pathname.slice('/api/'.length);
    if (!ALLOWED.some((re) => re.test(path))) return json({ error: 'endpoint_not_allowed' }, 403);

    const cache = caches.default;
    const cacheKey = new Request(`https://truefill-cache.internal/${path}${url.search}`);
    const hit = await cache.match(cacheKey);
    if (hit) return hit;

    let upstream, headers = { accept: 'application/json' };
    if (env.COINGECKO_API_KEY) {
      upstream = `https://api.coingecko.com/api/v3/${path}${url.search}`;
      headers[env.COINGECKO_PLAN === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = env.COINGECKO_API_KEY;
    } else {
      upstream = `https://api.geckoterminal.com/api/v2/${path.replace(/^onchain\//, '')}${url.search}`;
    }
    let res;
    try {
      res = await fetch(upstream, { headers, signal: AbortSignal.timeout(15000) });
    } catch {
      return json({ error: 'upstream_unreachable' }, 502);
    }
    const body = await res.text();
    const out = new Response(body, {
      status: res.status,
      headers: {
        'content-type': 'application/json',
        'cache-control': res.ok ? 'public, max-age=60' : 'no-store',
        'x-truefill-source': env.COINGECKO_API_KEY ? 'coingecko-api' : 'geckoterminal-public',
      },
    });
    if (res.ok) ctx.waitUntil(cache.put(cacheKey, out.clone()));
    return out;
  },
};

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
