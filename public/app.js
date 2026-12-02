import { balanceDeltas, detectSwap, priceAt, executionCost, summarize, isComparable, WSOL } from './core.js';
import { recentTransactions, candles, topPool, dataSource } from './data.js';

const $ = (s) => document.querySelector(s);
const usd = (v) => !isFinite(v) ? '—' : (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amt = (v) => v >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(4) : v.toPrecision(4);
const bps = (v) => !isFinite(v) ? '—' : `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(1)}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isAddr = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

const params = new URLSearchParams(location.search);
if (params.get('wallet')) $('#wallet').value = params.get('wallet');

$('#connect').onclick = async () => {
  const p = window.phantom?.solana || window.solana || window.solflare;
  if (!p) return alert('No Solana wallet extension found. Paste an address instead.');
  try { const r = await p.connect({ onlyIfTrusted: false }); $('#wallet').value = (r?.publicKey || p.publicKey).toString(); } catch {}
};

$('#f').onsubmit = async (e) => {
  e.preventDefault();
  const wallet = $('#wallet').value.trim();
  if (!isAddr(wallet)) return alert('That does not look like a Solana address.');
  history.replaceState(null, '', `?wallet=${wallet}`);
  ['#summary', '#chart-wrap', '#pairs-wrap', '#trades-wrap'].forEach((s) => ($(s).hidden = true));
  const prog = (t) => ($('#progress').textContent = t);
  try {
    await run(wallet, +$('#limit').value, prog);
  } catch (err) { prog(`Error: ${err.message}`); }
};

async function run(wallet, limit, prog) {
  const txs = await recentTransactions(wallet, limit, (i, n) => prog(`Reading transactions from Solana… ${i}/${n}`));
  const swaps = [];
  for (const tx of txs) {
    const { deltas, feeSol } = balanceDeltas(tx, wallet);
    const s = detectSwap(deltas);
    if (s) swaps.push({ ...s, feeSol, t: tx.blockTime, sig: tx.signature });
  }
  if (!swaps.length) { prog(`No simple swaps found in the last ${txs.length} transactions.`); return; }

  // One candle fetch per mint, covering all its swap times.
  const mints = [...new Set(swaps.flatMap((s) => [s.sellMint, s.buyMint]).concat([WSOL]))];
  const series = {}, sym = {};
  let k = 0;
  for (const m of mints) {
    prog(`Pricing ${++k}/${mints.length} tokens with CoinGecko onchain data…`);
    const times = swaps.filter((s) => s.sellMint === m || s.buyMint === m).map((s) => s.t);
    if (m === WSOL) times.push(...swaps.map((s) => s.t));
    try {
      sym[m] = (await topPool(m)).symbol;
      series[m] = await candles(m, Math.min(...times) - 120, Math.max(...times));
    } catch { series[m] = []; sym[m] = m.slice(0, 4) + '…'; }
  }

  const rows = swaps.map((s) => {
    const sp = priceAt(series[s.sellMint], s.t), bp = priceAt(series[s.buyMint], s.t), solp = priceAt(series[WSOL], s.t);
    const base = { ...s, sellSymbol: sym[s.sellMint], buySymbol: sym[s.buyMint] };
    if (!sp || !bp) return { ...base, costUsd: NaN, reason: !sp ? `no market price for ${base.sellSymbol}` : `no market price for ${base.buySymbol}` };
    return { ...base, ...executionCost(s, sp.price, bp.price, s.feeSol, solp?.price || 0), sellPx: sp.price, buyPx: bp.price };
  });
  render(rows, summarize(rows), txs.length);
  prog(`Scanned ${txs.length} transactions · ${swaps.length} swaps found.`);
  $('#src').textContent = `Data by CoinGecko API${dataSource().startsWith('GeckoTerminal') ? ' (via GeckoTerminal public endpoint)' : ''}`;
}

function render(rows, s, scanned) {
  const level = s.costBps > 100 ? 'bad' : s.costBps > 30 ? 'warn' : 'ok';
  $('#summary').innerHTML = `
    <div class="kpi"><span>Swaps priced</span><b>${s.trades}</b></div>
    <div class="kpi"><span>Volume at market</span><b>${usd(s.volumeUsd)}</b></div>
    <div class="kpi ${level}"><span>Hidden cost</span><b>${usd(s.costUsd)}</b></div>
    <div class="kpi ${level}"><span>Average cost</span><b>${bps(s.costBps)} bps</b></div>
    <div class="kpi"><span>Network fees</span><b>${usd(s.feesUsd)}</b></div>
    <div class="kpi"><span>Worst fill</span><b>${s.worst[0] ? bps(s.worst[0].costBps) + ' bps' : '—'}</b></div>`;
  $('#summary').hidden = false;

  const ok = rows.filter(isComparable).sort((a, b) => a.t - b.t);
  const max = Math.max(50, ...ok.map((r) => Math.abs(r.costBps)));
  const w = 1000 / Math.max(ok.length, 1);
  $('#chart').innerHTML = `<line x1="0" y1="110" x2="1000" y2="110" stroke="#2a3550"/>` + ok.map((r, i) => {
    const h = Math.min(105, (Math.abs(r.costBps) / max) * 105);
    const y = r.costBps >= 0 ? 110 - h : 110;
    return `<rect x="${i * w + w * 0.15}" y="${y}" width="${w * 0.7}" height="${h}" fill="${r.costBps >= 0 ? '#ff5c5c' : '#2ecc71'}"><title>${esc(r.sellSymbol)}→${esc(r.buySymbol)}: ${bps(r.costBps)} bps (${usd(r.costUsd)})</title></rect>`;
  }).join('');
  $('#chart-wrap').hidden = !ok.length;

  $('#pairs tbody').innerHTML = s.byPair.map((p) => `<tr><td>${esc(p.pair)}</td><td>${p.n}</td><td>${usd(p.vol)}</td><td>${usd(p.cost)}</td><td>${bps((p.cost / p.vol) * 1e4)} bps</td></tr>`).join('');
  $('#pairs-wrap').hidden = !s.byPair.length;

  $('#trades tbody').innerHTML = rows.slice().sort((a, b) => b.t - a.t).map((r) => `<tr class="${r.costBps > 100 ? 'bad' : ''}">
    <td>${new Date(r.t * 1000).toISOString().slice(0, 16).replace('T', ' ')}</td>
    <td>${amt(r.sellAmount)} ${esc(r.sellSymbol)}</td><td>${amt(r.buyAmount)} ${esc(r.buySymbol)}</td>
    <td>${usd(r.soldUsd)}</td><td>${usd(r.gotUsd)}</td><td>${isFinite(r.costUsd) ? usd(r.costUsd) : esc(r.reason || '—')}</td><td>${bps(r.costBps)}</td>
    <td>${usd(r.feeUsd)}</td><td><a href="https://solscan.io/tx/${r.sig}" target="_blank" rel="noopener">view</a></td></tr>`).join('');
  $('#skipped').textContent = [
    s.skipped ? `${s.skipped} swap(s) could not be priced (no liquid pool or no candle near the fill time).` : '',
    s.excluded ? `${s.excluded} swap(s) excluded from totals (under $1, or legs more than 30% apart, which usually means an MEV/arb bundle or a mispriced token).` : '',
  ].filter(Boolean).join(' ');
  $('#trades-wrap').hidden = false;
}
