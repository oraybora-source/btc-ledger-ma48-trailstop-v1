# STRATEGY.md — BTC Ledger V1: Slow-Trend MA48 + Trailing Stop

## How the bot decides

The bot trades ETH, SOL and RAY against BTC on 15-minute candles quoted in
BTC. It keeps one independent position per asset, never shorts, never sells
while flat, and never adds to an open position.

**Entry (per asset).** Once at least 48 closes have been seen, compute
MA48 — the simple moving average of the last 48 closes (12 hours), in pBTC.
If the bot holds none of the asset and the latest close is above MA48, it
buys **40% of total holdings**.

**Exit (per asset).** While holding, track the highest close since the
position was filled (the fill price is the open of the candle after the buy
decision). If the latest close falls to or below that peak minus **400 bps**
(4%), it sells **100%** of the position.

**Risk limits (explicit numbers).**
- Max position size: 40% of total holdings per asset.
- Max loss per position: trailing stop 400 bps below the peak close since
  entry — worst case from the fill price about 400 bps plus the 60 bps
  round-trip fee, about 460 bps.
- No separate daily loss limit: the window is 72 hours and the trailing stop
  per position is the loss limit.
- Round-trip cost: 60 bps (0.3% fee per fill, two fills).

**What the bot does NOT use.** No future data: every decision uses only
closes at or before the current bar (the moving average, the peak and the
fill price all come from closed candles). No network, no clock, no
randomness, no external files. All arithmetic is exact integer (BigInt), so
two runs produce byte-identical action logs.

## Why this shape

The score is final BTC × (1 − worst drawdown), so a strategy must both gain
and avoid giving gains back. A 48-bar trend filter keeps the bot in BTC
during downtrends (where buy-and-hold loses ~18% on the reversed dev
window) while staying invested through smooth uptrends; the 400 bps
trailing stop caps how far any position can fall from its peak. Backtests
on the dev window (1–4 Dec 2026) and six stress windows (reversed,
per-day and per-half slices):

| Window | Score (BTC) | Final BTC | Worst drawdown | Trades |
|---|---|---|---|---|
| Dev (full) | 1.046869 | 1.068000 | 1.98% | 4 |
| Reversed (downtrend) | 0.987144 | 0.997797 | 1.07% | 2 |
| Day 1 / Day 2 / Day 3 | 0.9768 / 0.9690 / 1.0252 | — | — | 2 / 2 / 2 |
| First half / second half | 0.9856 / 1.0551 | — | — | 2 / 2 |

Median score across the seven windows: 0.9871; worst: 0.9690. Buy-and-hold
on the same windows scores 1.0544 on dev but 0.8216 on the reversed window
— the trend filter trades a little upside in rallies for much smaller
losses in falls. The house momentum baseline scores 0.6209 on dev (440
trades, whipsawed by fees) and was rejected.

The dev leaderboard's top scores are saturated (eight entries share exactly
1.429529 BTC) because the dev data is public and fitted in hindsight; this
bot does not fit the dev window — its three parameters (MA 48 bars, trail
400 bps, buy 40%) sit in the middle of a flat robust region (MA 36–60,
trail 300–600 all score within ~1% of each other), and it was selected on
median/worst-case score across windows, not on the dev score.

## Order mechanics (from the rules)

- A buy of N% spends floor(E × N / 100), where E is total holdings (BTC
  balance plus positions at latest closes). It fills at the next candle's
  open with a 0.3% fee.
- A sell of 100% closes the whole position at the next candle's open with
  a 0.3% fee.
- An order decided on the last step never fills; an order whose asset has
  no candle at the next step is rejected. The bot detects fills by the
  next line's timestamp (exactly one step later) and mirrors its balance
  and positions from its own decisions and fills alone.
