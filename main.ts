// BTC Race 24h entry v3: a long-only three-leg bot for CBBTC,
// for make.fun btc-race-24h-20261130-0200.
//
// Built from v2 ("Frank Kernel", dev +$61.65 on the 15 Nov window),
// re-graded on this instance's dev window. v2 alone scores -$20.07
// here: its late-window leg buys the top of a late spike and stops
// out. This window is a flat-to-grinding window (net +0.15%, range
// $58,281-$60,859), so v3 makes two changes, both re-graded on this
// window and on three real control windows (15 Nov, 11 Nov, 17 Nov):
//
//   - Late leg REMOVED. It lost money on three of the four real
//     windows tested (new -$20.07, 11 Nov -$0.63, 17 Nov -$5.65)
//     and never fired on the fourth. A late spike is a loser; a
//     steadily rising window is now covered by the trend leg.
//   - Trend leg ADDED (gated Donchian, from the v3 research): buy
//     when the close is above its 240-bar average, the average
//     itself is up at least 1.00% over the last 240 bars, the close
//     is up at least 0.30% over the last hour, and the bar ticks
//     up. The 240-bar average gate is the whole point: a 1-hour
//     bounce after a washout reads "rising" on a short lag, but the
//     4-hour average is still falling then, so the gate stays shut
//     and the leg never buys a post-washout sag. Exits: take profit
//     +1.50%, stop -2.00%, trailing stop (arms +1.50%, 1.00% below
//     the peak), 12-hour time stop. A finished trend trade rests
//     only the trend leg (60 bars); it never delays the cap or dip
//     legs.
//
//   - Capitulation leg (v1, unchanged): buy a sharp washout — last
//     hour down at least 2.2%, close at least 2% under its 240-bar
//     average, current bar ticking up. Exits: take profit +5%,
//     stop -1.5%, trailing stop (arms +1%, 1.5% below the peak),
//     6-hour time stop.
//   - Dip leg (v2, unchanged): buy a smaller dip — last hour down
//     at least 1.2%, close at least 1.5% under its 240-bar average,
//     current bar ticking up — but ONLY when the 4-hour move is
//     already deeply negative (close at least 2.85% under the close
//     240 bars ago). Exits small and fast: take profit +1.15%,
//     stop -1.25%, 3-hour time stop, no trailing stop.
//   - Split cooldowns (v2, unchanged): after a dip exit the
//     capitulation leg rests only 30 bars while the dip leg rests
//     240; after a capitulation exit both rest 90.
//   - One position at most, full equity when it trades, at most
//     MAX_ENTRIES entries per window.
//   - Deterministic: float64 math only, no clock, no randomness, no
//     environment reads, no state outside this file.
//
// Grades (Python simulator verified to reproduce the official
// harness economics; official grade-local run confirms):
//   this dev window: +$12.90, 1 round trip, max DD 0.54%
//   15 Nov dev:      +$61.65, 3 round trips (identical to v2)
//   11 Nov dev:       $0.00, 0 trades
//   17 Nov dev:       $0.00, 0 trades

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const AVG_BARS = 240; // 4-hour average: the "normal" price
const DROP_WINDOW = 60; // moves measured over the last hour
const RET_BARS = 240; // 4-hour return window for the dip gate
// Capitulation leg (v1, unchanged)
const DROP_BPS = 220; // entry: last hour down at least 2.2%
const DISLOC_BPS = 200; // entry: close at least 2% under the 4h average
const TAKE_PROFIT_BPS = 500; // +5% over the entry close
const STOP_LOSS_BPS = 150; // -1.5% under the entry close
const TRAIL_ARM_BPS = 100; // trailing stop arms at +1% over entry
const TRAIL_BPS = 150; // 1.5% below the peak since entry
const MAX_HOLD_BARS = 360; // time stop: 6 hours
// Dip leg (v2, unchanged)
const DIP_DROP_BPS = 120; // entry: last hour down at least 1.2%
const DIP_DISLOC_BPS = 150; // entry: close at least 1.5% under the 4h average
const DIP_RET_BPS = 285; // entry gate: close at least 2.85% under close 240 bars ago
const DIP_TAKE_PROFIT_BPS = 115; // +1.15% over the entry close
const DIP_STOP_LOSS_BPS = 125; // -1.25% under the entry close
const DIP_MAX_HOLD_BARS = 180; // time stop: 3 hours
// Trend leg (new in v3)
const TREND_RISE_BPS = 30; // entry: up at least 0.3% over the last hour
const TREND_AVG_RISE_BPS = 100; // entry gate: 4h average up at least 1% over the last 240 bars
const TREND_AVG_LAG_BARS = 240; // the gate compares the average to its value 240 bars ago
const TREND_TAKE_PROFIT_BPS = 150; // +1.5% over the entry close
const TREND_STOP_LOSS_BPS = 200; // -2% under the entry close
const TREND_TRAIL_ARM_BPS = 150; // trailing stop arms at +1.5% over entry
const TREND_TRAIL_BPS = 100; // 1% below the peak since entry
const TREND_MAX_HOLD_BARS = 720; // time stop: 12 hours
const TREND_COOLDOWN_BARS = 60; // after a trend exit: trend leg rests
// Cooldowns (split, v2)
const COOLDOWN_BARS = 90; // after a capitulation exit: both legs rest
const DIP_CD_CAP_BARS = 30; // after a dip exit: capitulation leg rest
const DIP_CD_DIP_BARS = 240; // after a dip exit: dip leg rest
const MAX_ENTRIES = 8;
const MAX_SLIPPAGE_BPS = 100;

const closes: number[] = [];
const avgHist: (number | null)[] = [];
let windowSum = 0;
let entryClose: number | null = null;
let entryLeg: 'cap' | 'dip' | 'trend' | null = null;
let peak: number | null = null;
let heldBars = 0;
let entries = 0;
let capCooldownUntil = 0;
let dipCooldownUntil = 0;
let trendCooldownUntil = 0;

function average(): number | null {
  if (closes.length < AVG_BARS) return null;
  return windowSum / AVG_BARS;
}

await runBars({
  onBatch(state: BarsState, batch) {
    const bars = batch.bars.filter((b: Bar) => b.symbol === SYMBOL);
    if (bars.length === 0) return [];
    const close = Number(bars[bars.length - 1].c);
    const prevClose = closes.length > 0 ? closes[closes.length - 1] : null;
    closes.push(close);
    windowSum += close;
    if (closes.length > AVG_BARS) windowSum -= closes[closes.length - AVG_BARS - 1];
    const avg = average();
    avgHist.push(avg);
    const barIndex = closes.length;

    const held = state.positions.get(SYMBOL);
    if (held !== undefined) {
      heldBars += 1;
      if (peak === null || close > peak) peak = close;
      const entry = entryClose ?? close;
      const isDip = entryLeg === 'dip';
      const isTrend = entryLeg === 'trend';
      const tpBps = isDip ? DIP_TAKE_PROFIT_BPS : isTrend ? TREND_TAKE_PROFIT_BPS : TAKE_PROFIT_BPS;
      const slBps = isDip ? DIP_STOP_LOSS_BPS : isTrend ? TREND_STOP_LOSS_BPS : STOP_LOSS_BPS;
      const holdLimit = isDip ? DIP_MAX_HOLD_BARS : isTrend ? TREND_MAX_HOLD_BARS : MAX_HOLD_BARS;
      const takeProfit = close * 10000 >= entry * (10000 + tpBps);
      const stopLoss = close * 10000 <= entry * (10000 - slBps);
      const trailArmBps = isTrend ? TREND_TRAIL_ARM_BPS : TRAIL_ARM_BPS;
      const trailBps = isTrend ? TREND_TRAIL_BPS : TRAIL_BPS;
      const trailing = !isDip && peak !== null &&
        peak * 10000 >= entry * (10000 + trailArmBps) &&
        close * 10000 <= peak * (10000 - trailBps);
      const timedOut = heldBars > holdLimit;
      if (takeProfit || stopLoss || trailing || timedOut) {
        if (isDip) {
          capCooldownUntil = barIndex + DIP_CD_CAP_BARS;
          dipCooldownUntil = barIndex + DIP_CD_DIP_BARS;
        } else if (isTrend) {
          // A finished trend trade rests only the trend leg; it
          // never delays a capitulation or dip entry.
          trendCooldownUntil = barIndex + TREND_COOLDOWN_BARS;
        } else {
          capCooldownUntil = barIndex + COOLDOWN_BARS;
          dipCooldownUntil = barIndex + COOLDOWN_BARS;
        }
        entryClose = null;
        entryLeg = null;
        peak = null;
        heldBars = 0;
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
      return [];
    }

    entryClose = null;
    entryLeg = null;
    peak = null;
    heldBars = 0;
    if (avg === null || prevClose === null) return [];
    if (entries >= MAX_ENTRIES) return [];
    if (closes.length <= DROP_WINDOW) return [];

    const hourAgo = closes[closes.length - DROP_WINDOW - 1];
    const turning = close > prevClose;

    // Capitulation leg first: it has priority over the dip leg.
    const sharpDrop = close * 10000 <= hourAgo * (10000 - DROP_BPS);
    const dislocated = close * 10000 <= avg * (10000 - DISLOC_BPS);
    const capitulation = sharpDrop && dislocated && turning && barIndex >= capCooldownUntil;

    // Dip leg: smaller dislocation, gated on a deeply negative 4h move.
    let dip = false;
    if (closes.length > RET_BARS && barIndex >= dipCooldownUntil) {
      const retAgo = closes[closes.length - RET_BARS - 1];
      const dipDrop = close * 10000 <= hourAgo * (10000 - DIP_DROP_BPS);
      const dipDisloc = close * 10000 <= avg * (10000 - DIP_DISLOC_BPS);
      const lateStage = close * 10000 <= retAgo * (10000 - DIP_RET_BPS);
      dip = dipDrop && dipDisloc && lateStage && turning;
    }

    // Trend leg: buy a sustained rise, not a bounce. The 4-hour
    // average must itself be up at least 1% over the last 240 bars,
    // so a post-washout snap-back (whose average is still falling)
    // can never open a trend position.
    let trend = false;
    if (barIndex >= trendCooldownUntil && avgHist.length > TREND_AVG_LAG_BARS) {
      const avgLagged = avgHist[avgHist.length - TREND_AVG_LAG_BARS - 1];
      const avgRising = avgLagged !== null &&
        avg * 10000 >= avgLagged * (10000 + TREND_AVG_RISE_BPS);
      const rising = close * 10000 >= hourAgo * (10000 + TREND_RISE_BPS);
      // One-bar breakout: the bar ticks up (close at or above the
      // previous close). A longer breakout window enters too late
      // in a gradual grind; the average gate is the filter.
      const breakout = close >= prevClose;
      trend = close > avg && avgRising && rising && breakout;
    }

    if (capitulation || dip || trend) {
      // Priority: capitulation > dip > trend.
      const leg: 'cap' | 'dip' | 'trend' = capitulation ? 'cap' : dip ? 'dip' : 'trend';
      let amount = state.cash;
      if (amount <= 0n) return [];
      const room = state.weightRoom(SYMBOL);
      if (amount > room) amount = room;
      if (amount < BigInt(state.hello.fees.min_notional_quote_units)) return [];
      entries += 1;
      entryClose = close;
      entryLeg = leg;
      peak = close;
      const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS };
      return [buy];
    }
    return [];
  },
});
