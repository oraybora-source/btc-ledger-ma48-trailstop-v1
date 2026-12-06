# btc-ledger-ma48-trailstop-v1

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/oraybora-source/btc-ledger-ma48-trailstop-v1/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/oraybora-source/btc-ledger-ma48-trailstop-v1/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A slow-trend trading bot for make.fun's BTC Ledger bounty: it trades ETH, SOL and RAY against BTC on 15-minute candles, buying 40% of holdings when the close is above its 48-bar moving average and selling everything on a 400 bps trailing stop. Dev score 1.046869 BTC (final 1.068000 BTC, worst drawdown 1.98%, 4 trades); median 0.9871 across seven stress windows.

## Run it

```sh
node main.ts
```

The bot reads one candle JSON object per line on stdin and writes exactly one decision JSON object per line on stdout, then exits at end of input. Node 22 or later, no dependencies, no network.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
