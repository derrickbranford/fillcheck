# FillCheck: what your Solana swaps really cost

FillCheck takes a Solana wallet address, finds its recent swaps and prices each fill against the **CoinGecko onchain 1-minute candle close at the minute the swap landed**. The result is the hidden cost of every trade: DEX fees, price impact, slippage, MEV and aggregator or front-end fees, all folded into one number in basis points.

Wallets and aggregators show you a quote. FillCheck shows you what you actually got compared with the market.

Built for the **Long Tail hackathon, Trading & Financial Markets track** (CoinGecko API). Built from scratch starting 1 Dec 2026; see the git history.

**Live demo:** https://fillcheck.pages.dev

![FillCheck report](docs/screenshot.png)

## What it does

- Paste any wallet, or click "Use connected wallet" (reads the public key only and never asks for a signature).
- Scans the last 25 to 200 transactions and detects simple swaps: one token out, one token in. Network fees and token-account rent are kept separate.
- Prices both legs at the fill minute using the token's highest-volume Solana pool.
- Reports:
  - KPIs: swaps priced, volume at market, total hidden cost, volume-weighted average cost in bps, network fees, and the worst fill.
  - A per-trade cost chart. Red means you paid more than the market.
  - A breakdown by pair, so you can see which routes cost the most.
  - A table of every swap with Solscan links.
- Excludes outliers from the totals and says so in the UI: trades under $1, and trades whose legs are more than 30% apart, which usually means an MEV/arb bundle or a mispriced token.

## How the CoinGecko API is used

All market data comes from the CoinGecko onchain (GeckoTerminal) API through a same-origin proxy (`functions/api/cg/[[path]].js`), so the API key never reaches the browser.

| Endpoint | Purpose |
|---|---|
| `GET /onchain/networks/solana/tokens/{mint}/pools?sort=h24_volume_usd_desc` | Pick the most liquid pool for each token |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=1&token={mint}&currency=usd&before_timestamp=…` | 1-minute USD candles around each fill (paged up to 3 × 1000) |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?...` | Fallback when minute candles don't reach far enough back |

- The proxy has an allowlist of only these paths, caches responses at the edge for 60 s, and labels each response with `x-data-source`.
- With `CG_API_KEY` set, it calls `pro-api.coingecko.com` (or `api.coingecko.com` when `CG_KEY_TYPE=demo`).
- With no key, the app falls back to GeckoTerminal's keyless public endpoint, which serves the same CoinGecko onchain data at a lower rate limit. The footer always shows which source was used.

Data by [CoinGecko API](https://www.coingecko.com/en/api).

## How Solana is used

- Solana JSON-RPC: `getSignaturesForAddress` plus `getTransaction` (jsonParsed, versioned transactions).
- Per transaction, FillCheck diffs `preTokenBalances`/`postTokenBalances` for the wallet, plus native lamports with the network fee removed, and folds native SOL into WSOL.
- Read-only throughout: nothing is signed or sent.

## Run locally

```bash
npm install
cp .env.example .dev.vars   # optional: add your CoinGecko key
npx wrangler pages dev public
npm test                    # unit tests for swap detection, pricing and summaries
```

## Deploy (Cloudflare Pages)

```bash
npx wrangler pages deploy public --project-name fillcheck
npx wrangler pages secret put CG_API_KEY --project-name fillcheck
npx wrangler pages secret put CG_KEY_TYPE --project-name fillcheck   # pro | demo
```

`npm run build:worker` produces a single `_worker.js` (advanced mode) for direct-upload deploys without the Functions bundler.

## Method and limits

- `hidden cost = market value of what you sold − market value of what you received`, both at the 1-minute close of the fill minute.
- A 1-minute close is a reference price, not the exact mid at your fill. Costs under about 10 bps are within noise.
- Swaps from the last few minutes can be re-priced on a later run as candles for that minute settle. Re-run after about 10 minutes for final numbers.
- Thin tokens with no recent candle (more than 1 h gap) are listed as "not priced".
- Multi-hop transactions that leave more than one token changed, and liquidity add/remove transactions, are skipped.
- The public RPC is rate-limited. Use a dedicated RPC for scanning large histories.
- Not financial or tax advice.

## License

MIT
