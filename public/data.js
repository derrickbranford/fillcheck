// Network layer. CoinGecko onchain API through the same-origin proxy (/api/cg/*), which adds the API key
// server-side. Without a key the proxy falls back to GeckoTerminal's public API (same CoinGecko data).
export const RPC = 'https://solana-rpc.publicnode.com';
const DIRECT_GT = 'https://api.geckoterminal.com/api/v2';
let source = 'unknown';
export const dataSource = () => source;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proxyDown = false; // set once the keyless proxy is unavailable or rate-limited, so we stop doubling requests

async function cg(path, tries = 4) {
  for (let a = 0; a < tries; a++) {
    try {
      let r = proxyDown ? null : await fetch(`/api/cg/${path}`).catch(() => null);
      if (r && r.ok) { source = r.headers.get('x-data-source') || 'CoinGecko API'; return r.json(); }
      if (!r || r.status === 404 || r.status === 429 || r.status >= 500) {
        // No proxy (static host), or the keyless proxy shares Cloudflare's egress IP and is rate-limited:
        // call the public endpoint straight from the browser (CORS enabled).
        if (r && (r.status === 404 || (r.status === 429 && !/CoinGecko API$/.test(r.headers.get('x-data-source') || '')))) proxyDown = true;
        r = await fetch(`${DIRECT_GT}/${path}`);
        if (r.ok) { source = 'GeckoTerminal public API (CoinGecko)'; return r.json(); }
      }
    } catch {}
    await sleep(2500 * (a + 1));
  }
  throw new Error(`market data unavailable for ${path}`);
}

export async function rpc(method, params) {
  for (let a = 0; a < 4; a++) {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (r.ok) { const j = await r.json(); if (!j.error) return j.result; if (j.error.code !== 429 && j.error.code !== -32005) throw new Error(j.error.message); }
    await sleep(1500 * (a + 1));
  }
  throw new Error('Solana RPC busy, try again');
}

export async function recentTransactions(wallet, limit, onProgress) {
  const sigs = await rpc('getSignaturesForAddress', [wallet, { limit }]);
  const txs = [];
  for (const [i, s] of sigs.entries()) {
    onProgress?.(i + 1, sigs.length);
    if (s.err) continue;
    try {
      const tx = await rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]);
      if (tx && !tx.meta?.err) txs.push({ signature: s.signature, ...tx });
    } catch (e) { console.warn('skip tx', s.signature, e.message); }
  }
  return txs;
}

const poolCache = {}, metaCache = {};
export async function topPool(mint) {
  if (poolCache[mint]) return poolCache[mint];
  const j = await cg(`networks/solana/tokens/${mint}/pools?page=1&sort=h24_volume_usd_desc`);
  const p = j.data?.[0];
  if (!p) throw new Error(`no pool for ${mint}`);
  const name = p.attributes.name || '';
  const baseId = p.relationships?.base_token?.data?.id;
  const sym = (baseId === `solana_${mint}` ? name.split(' / ')[0] : name.split(' / ')[1]) || mint.slice(0, 4);
  return (poolCache[mint] = { address: p.attributes.address, name, symbol: sym.trim().split(' ')[0] });
}

// Minute candles for a mint covering [from, to] (unix sec). Up to 3 pages of 1000, then hourly fallback.
export async function candles(mint, from, to) {
  const pool = await topPool(mint);
  const out = [];
  let before = to + 60;
  for (let page = 0; page < 3 && before > from; page++) {
    const j = await cg(`networks/solana/pools/${pool.address}/ohlcv/minute?aggregate=1&limit=1000&currency=usd&token=${mint}&before_timestamp=${before}`);
    const list = j.data?.attributes?.ohlcv_list || [];
    if (!list.length) break;
    out.push(...list);
    before = Math.min(...list.map((c) => c[0]));
  }
  if (before > from) {
    const j = await cg(`networks/solana/pools/${pool.address}/ohlcv/hour?aggregate=1&limit=1000&currency=usd&token=${mint}&before_timestamp=${before}`);
    out.push(...(j.data?.attributes?.ohlcv_list || []));
  }
  return out;
}
