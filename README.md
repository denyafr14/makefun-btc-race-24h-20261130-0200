[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/denyafr14/makefun-btc-race-24h-20261130-0200/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/denyafr14/makefun-btc-race-24h-20261130-0200/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

# BTC Race 24h — v3

Long-only CBBTC/USDC bot for make.fun `btc-race-24h-20261130-0200`.
Starts with 1,000 USDC, one position at most, full equity per trade,
at most 8 entries per 24-hour window. Deterministic: float64 math
only, no clock, no randomness, no network, no files outside the repo.

## Strategy (three legs, priority cap > dip > trend)

- **Capitulation** (from v1): last hour down ≥ 2.2%, close ≥ 2% under
  its 240-bar average, bar ticking up. Exits: TP +5%, SL −1.5%,
  trailing stop (arms +1%, 1.5% below peak), 6h time stop.
- **Dip** (from v2): last hour down ≥ 1.2%, close ≥ 1.5% under its
  240-bar average, bar ticking up — only when the 4-hour move is
  already deeply negative (close ≥ 2.85% under the close 240 bars
  ago). Exits: TP +1.15%, SL −1.25%, 3h time stop.
- **Trend** (new in v3): close above its 240-bar average, the
  average itself up ≥ 1.00% over the last 240 bars, close up ≥ 0.30%
  over the last hour, bar ticking up. The 240-bar average gate is the
  point: a post-washout bounce reads "rising" on a short lag, but
  the 4-hour average is still falling then, so the gate stays shut.
  Exits: TP +1.50%, SL −2.00%, trailing stop (arms +1.50%, 1.00%
  below peak), 12h time stop. A finished trend trade rests only the
  trend leg (60 bars).

The late-window leg from v2 was removed: it lost money on three of
the four real windows tested (this dev window −$20.07, 11 Nov −$0.63,
17 Nov −$5.65) and never fired on the fourth. The trend leg now
covers rising windows.

Cooldowns are split: after a dip exit the capitulation leg rests 30
bars and the dip leg 240; after a capitulation exit both rest 90.

## Grades

Official local grades (`grade-local --driver process`, two runs
each; this dev window's action logs reproduced byte for byte):

| window | net PnL | round trips | max DD |
|---|---|---|---|
| this dev (30 Nov) | **+$12.90** | 1 | 0.54% |
| 15 Nov dev | +$61.65 | 3 | 1.24% |
| 11 Nov dev | $0.00 | 0 | 0.00% |
| 17 Nov dev | $0.00 | 0 | 0.00% |

The single trade on this dev window: trend buy at bar 1063
($59,949) into the grind up, take profit at bar 1240 ($60,771).

## Files

- `main.ts` — the bot (Node 22, type-stripping, erasable syntax).
- `vendor/makefun-bars.ts` — kit SDK shim, byte-identical copy.
- `LICENSE` — MIT.

## Run locally

```
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```
