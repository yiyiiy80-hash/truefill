// Local dev server: static files + same-origin proxies mirroring _worker.js
// (GeckoTerminal public API for CoinGecko onchain data, Solana public RPC).
// Upstream failures return 502 JSON instead of crashing the server.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] || 8791);
const MIME = { '.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.md':'text/markdown' };

async function proxy(res, url, opts, source) {
  try {
    const up = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) });
    res.writeHead(up.status, {
      'content-type': 'application/json',
      'x-truefill-source': source,
    });
    res.end(await up.text());
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'upstream_unreachable', detail: String(e?.message || e) }));
  }
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(5).replace(/^onchain\//, '');
      return proxy(res, `https://api.geckoterminal.com/api/v2/${path}${url.search}`,
        { headers: { accept: 'application/json' } }, 'geckoterminal-public');
    }
    if (url.pathname === '/rpc' && req.method === 'POST') {
      let body = ''; for await (const ch of req) body += ch;
      return proxy(res, 'https://api.mainnet-beta.solana.com',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body },
        'solana-public-rpc');
    }
    const file = url.pathname === '/' ? '/index.html' : url.pathname;
    const safe = normalize(join(root, file));
    if (!safe.startsWith(root)) { res.writeHead(403); return res.end(); }
    try {
      const b = await readFile(safe);
      res.writeHead(200, { 'content-type': MIME[extname(safe)] || 'application/octet-stream' });
      res.end(b);
    } catch { res.writeHead(404); res.end('not found'); }
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'dev_server_error', detail: String(e?.message || e) }));
  }
}).listen(port, () => console.log(`dev http://localhost:${port}`));
