import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balanceDeltas, detectSwap, priceAt, executionCost, summarize, WSOL } from '../public/core.js';

const W = 'Wa11et1111111111111111111111111111111111111';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const tb = (mint, owner, ui) => ({ mint, owner, uiTokenAmount: { uiAmountString: String(ui) } });

test('SOL -> USDC swap with fee and rent: fee excluded, rent dust dropped', () => {
  const tx = {
    transaction: { message: { accountKeys: [{ pubkey: W, signer: true }, { pubkey: 'X' }] } },
    meta: { fee: 5000, preBalances: [2_000_000_000, 0], postBalances: [2_000_000_000 - 1_000_000_000 - 5000, 0],
      preTokenBalances: [tb(USDC, W, 10)], postTokenBalances: [tb(USDC, W, 81.5)] },
  };
  const { deltas, feeSol } = balanceDeltas(tx, W);
  assert.equal(feeSol, 0.000005);
  assert.ok(Math.abs(deltas[WSOL] + 1) < 1e-9);
  assert.ok(Math.abs(deltas[USDC] - 71.5) < 1e-9);
  assert.deepEqual(detectSwap(deltas), { sellMint: WSOL, sellAmount: 1, buyMint: USDC, buyAmount: 71.5 });
});

test('token -> token swap ignores ATA rent paid in SOL', () => {
  const d = { [WSOL]: -0.00203928, A: -5, B: 12 };
  assert.deepEqual(detectSwap(d), { sellMint: 'A', sellAmount: 5, buyMint: 'B', buyAmount: 12 });
});

test('small SOL swap is still a swap', () => {
  assert.deepEqual(detectSwap({ [WSOL]: -0.0002, [USDC]: 0.0163 }), { sellMint: WSOL, sellAmount: 0.0002, buyMint: USDC, buyAmount: 0.0163 });
});

test('transfers and multi-asset moves are not swaps', () => {
  assert.equal(detectSwap({ A: -5 }), null);
  assert.equal(detectSwap({ A: -5, B: 1, C: 2 }), null);
});

test('priceAt picks latest candle at or before t and enforces max gap', () => {
  const c = [[100, 0, 0, 0, 1.0, 0], [160, 0, 0, 0, 1.1, 0], [220, 0, 0, 0, 1.2, 0]];
  assert.equal(priceAt(c, 200).price, 1.1);
  assert.equal(priceAt(c, 50), null);
  assert.equal(priceAt(c, 220 + 7200), null);
});

test('execution cost in USD and bps', () => {
  const r = executionCost({ sellAmount: 1, buyAmount: 71.5 }, 72, 1, 0.000005, 72);
  assert.ok(Math.abs(r.costUsd - 0.5) < 1e-9);
  assert.ok(Math.abs(r.costBps - (0.5 / 72) * 1e4) < 1e-9);
  assert.ok(Math.abs(r.feeUsd - 0.00036) < 1e-12);
});

test('summary is volume-weighted and skips unpriced rows', () => {
  const s = summarize([
    { soldUsd: 100, costUsd: 1, costBps: 100, sellSymbol: 'SOL', buySymbol: 'USDC', feeUsd: 0.01 },
    { soldUsd: 900, costUsd: 0.9, costBps: 10, sellSymbol: 'SOL', buySymbol: 'USDC', feeUsd: 0.01 },
    { costUsd: NaN },
  ]);
  assert.equal(s.trades, 2); assert.equal(s.skipped, 1);
  assert.ok(Math.abs(s.costBps - 19) < 1e-9);
  assert.equal(s.worst[0].costBps, 100);
});

test('outliers and dust are excluded from totals', () => {
  const rows = [
    { sellSymbol: 'SOL', buySymbol: 'USDC', soldUsd: 100, gotUsd: 99.5, costUsd: 0.5, costBps: 50 },
    { sellSymbol: 'SOL', buySymbol: 'USDC', soldUsd: 0.01, gotUsd: 0.5, costUsd: -0.49, costBps: -49000 },
    { sellSymbol: 'X', buySymbol: 'USDC', soldUsd: 50, gotUsd: 10, costUsd: 40, costBps: 8000 },
    { sellSymbol: 'Y', buySymbol: 'USDC', soldUsd: NaN, gotUsd: NaN, costUsd: NaN, costBps: NaN },
  ];
  const s = summarize(rows);
  assert.equal(s.trades, 1); assert.equal(s.excluded, 2); assert.equal(s.skipped, 1);
  assert.equal(Math.round(s.costBps), 50);
});
