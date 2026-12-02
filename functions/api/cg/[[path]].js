// Same-origin proxy to the CoinGecko onchain API. The API key never reaches the browser.
//   CG_API_KEY   your CoinGecko key (set as an encrypted Pages secret)
//   CG_KEY_TYPE  "pro" (default, pro-api.coingecko.com) or "demo" (api.coingecko.com)
// With no key it falls back to GeckoTerminal's public API, which serves the same CoinGecko onchain data.
const ALLOWED = /^networks\/solana\/(tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}\/pools|pools\/[1-9A-HJ-NP-Za-km-z]{32,44}\/ohlcv\/(minute|hour|day))$/;
export async function onRequestGet({ request, env, params }) {
  const path = (params.path || []).join('/');
  if (!ALLOWED.test(path)) return new Response('{"error":"path not allowed"}', { status: 400, headers: { 'content-type': 'application/json' } });
  const qs = new URL(request.url).search;
  const cache = caches.default;
  const key = new Request(`https://cache.local/cg/${path}${qs}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  let upstream, headers = { accept: 'application/json' }, label;
  if (env.CG_API_KEY) {
    const pro = (env.CG_KEY_TYPE || 'pro') !== 'demo';
    upstream = `https://${pro ? 'pro-api' : 'api'}.coingecko.com/api/v3/onchain/${path}${qs}`;
    headers[pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = env.CG_API_KEY;
    label = 'CoinGecko API';
  } else {
    upstream = `https://api.geckoterminal.com/api/v2/${path}${qs}`;
    label = 'GeckoTerminal public API (CoinGecko)';
  }
  const r = await fetch(upstream, { headers });
  const body = await r.text();
  const res = new Response(body, { status: r.status, headers: { 'content-type': 'application/json', 'x-data-source': label, 'cache-control': 'public, max-age=60' } });
  if (r.ok) await cache.put(key, res.clone());
  return res;
}
