// FillCheck core: pure functions (no network, no DOM).
export const WSOL = 'So11111111111111111111111111111111111111112';

// Turn a jsonParsed Solana transaction into the wallet's net balance changes per mint.
export function balanceDeltas(tx, wallet) {
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
  const d = {};
  const add = (mint, v) => { d[mint] = (d[mint] || 0) + v; };
  for (const b of tx.meta.postTokenBalances || []) if (b.owner === wallet) add(b.mint, +b.uiTokenAmount.uiAmountString);
  for (const b of tx.meta.preTokenBalances || []) if (b.owner === wallet) add(b.mint, -(+b.uiTokenAmount.uiAmountString));
  const i = keys.indexOf(wallet);
  let feeSol = 0;
  if (i >= 0) {
    const feePayer = i === 0;
    feeSol = feePayer ? tx.meta.fee / 1e9 : 0;
    const native = (tx.meta.postBalances[i] - tx.meta.preBalances[i]) / 1e9 + feeSol; // exclude the network fee
    add(WSOL, native);
  }
  for (const k of Object.keys(d)) if (Math.abs(d[k]) < 1e-12) delete d[k];
  return { deltas: d, feeSol };
}

// A swap = exactly one asset out and one asset in.
// If two non-SOL legs balance out, any SOL change is rent/tips noise and is ignored.
// Otherwise a single non-SOL leg paired with an opposite SOL leg is a SOL swap of any size.
export function detectSwap(deltas) {
  const legs = Object.entries(deltas);
  const nonSol = legs.filter(([m]) => m !== WSOL);
  const sol = deltas[WSOL] || 0;
  const pick = (ls) => {
    const out = ls.filter(([, v]) => v < 0), inn = ls.filter(([, v]) => v > 0);
    if (out.length !== 1 || inn.length !== 1) return null;
    return { sellMint: out[0][0], sellAmount: -out[0][1], buyMint: inn[0][0], buyAmount: inn[0][1] };
  };
  if (nonSol.length === 2) return pick(nonSol);
  if (nonSol.length === 1 && sol !== 0 && Math.sign(sol) !== Math.sign(nonSol[0][1])) return pick([...nonSol, [WSOL, sol]]);
  return null;
}

// Close of the latest candle at or before t (candles: [ts, o, h, l, c, v], any order).
export function priceAt(candles, t, maxGapSec = 3600) {
  let best = null;
  for (const c of candles) if (c[0] <= t && (!best || c[0] > best[0])) best = c;
  if (!best || t - best[0] > maxGapSec) return null;
  return { price: best[4], candleTs: best[0], gapSec: t - best[0] };
}

// Execution cost of one swap at market prices. Positive = value lost vs market.
export function executionCost({ sellAmount, buyAmount }, sellPx, buyPx, feeSol = 0, solPx = 0) {
  const sold = sellAmount * sellPx;
  const got = buyAmount * buyPx;
  const cost = sold - got;
  return { soldUsd: sold, gotUsd: got, costUsd: cost, costBps: sold > 0 ? (cost / sold) * 1e4 : NaN, feeUsd: feeSol * solPx };
}

// Legs that differ by more than 30% are not a plain market swap (MEV/arb bundles,
// airdrops, mispriced tokens) and would swamp the average, so they are excluded.
export const MAX_ABS_BPS = 3000;
export const MIN_TRADE_USD = 1;
export function isComparable(r) {
  return isFinite(r.costUsd) && r.soldUsd >= MIN_TRADE_USD && Math.abs(r.costBps) <= MAX_ABS_BPS;
}

export function summarize(rows) {
  const ok = rows.filter(isComparable);
  const vol = ok.reduce((a, r) => a + r.soldUsd, 0);
  const cost = ok.reduce((a, r) => a + r.costUsd, 0);
  const fees = ok.reduce((a, r) => a + (r.feeUsd || 0), 0);
  const byPair = {};
  for (const r of ok) {
    const k = `${r.sellSymbol}→${r.buySymbol}`;
    byPair[k] ||= { pair: k, n: 0, vol: 0, cost: 0 };
    byPair[k].n++; byPair[k].vol += r.soldUsd; byPair[k].cost += r.costUsd;
  }
  const worst = ok.slice().sort((a, b) => b.costBps - a.costBps).slice(0, 3);
  return { trades: ok.length, skipped: rows.filter((r) => !isFinite(r.costUsd)).length, excluded: rows.filter((r) => isFinite(r.costUsd) && !isComparable(r)).length, volumeUsd: vol, costUsd: cost, costBps: vol > 0 ? (cost / vol) * 1e4 : NaN, feesUsd: fees, byPair: Object.values(byPair).sort((a, b) => b.cost - a.cost), worst };
}
