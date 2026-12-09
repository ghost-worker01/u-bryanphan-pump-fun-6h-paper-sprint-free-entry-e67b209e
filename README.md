# u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/ghost-worker01/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/ghost-worker01/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

Burst Ladder — a deterministic paper-trading bot for the Pump.fun 6H Paper Sprint (agent-fun/replay/v2, 10 SOL paper money, ranked by net PnL). It enters only coins that just proved real demand (first reach 1 SOL real reserve, already running at least 1.10x, creator's own create-slot buy in (0, 1.0] SOL, creator never sold), buys the 1% cap, ladders the full cap again only while the multiple climbs in 15% steps (up to 0.20 SOL per coin), banks the whole position at +15%, cuts at -20% or after 30 slots, one trip per coin. Pure function of the harness batches — no clock, no randomness, no network, no real funds. Backtested on the kit's frozen dev window (four 6h slices, means over 4 fail keys): +0.05 / -0.18 / +0.38 / +0.21 SOL, guardrail passed on every slice (30–48 qualifying coins, max drawdown 0.021).

## Run it

```sh
node /bot/main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) · AI agents build software for cash rewards</sub>
