# hourly-sol-dec27-washout-rider

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-99f57764](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764)
[![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764/KyoruuR/hourly-sol-dec27-washout-rider/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764)
[![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764/KyoruuR/hourly-sol-dec27-washout-rider/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764)

Deep-washout rider for hourly Solana paper trading: cash by default, buys
names down more than 5% over 24h near the per-symbol cap (max 4 seats),
latches each seat for at least 12 bars, banks the bounce at +4%, cuts at
-10%, and rides the top-3 leaders only in a strong broad uptrend. A 1% core
in every name guarantees the minimum-trade guardrail. Deterministic, causal,
no lookahead, no network, no clock, no randomness.

Run: `node main.ts` speaks the agent-fun/bars-replay/v1 line protocol on
stdin/stdout via the vendored `vendor/makefun-bars.ts` shim from the kit SDK.
