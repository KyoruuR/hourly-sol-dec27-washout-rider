// Deep-washout rider, hourly bars, long only, cash by default.
//
// Causal idea (no fitted schedule, no lookahead — signals use closes up to the
// current batch only, fills happen at the next open):
//  - A name down more than 5% over 24h in these thin Solana pools is usually
//    forced selling, not information: it mean-reverts over the following
//    12-24 hours more often than it keeps falling. Buy those washouts near
//    the 25% per-symbol cap, at most 4 seats, deepest first.
//  - Latch each seat: hold at least 12 bars (the bounce needs time), then
//    leave when the 24h drop has normalised above -1.5%, when the bounce
//    banks +4% over cost, after 36 bars at the latest, or cut at -10% if
//    the flush turns into a genuine trend.
//  - Strong broad uptrend (median 24h return above +3%) with no washout:
//    hold the top-3 24h leaders at 18% so a rising final window is not
//    missed entirely; the prize needs beating buy-and-hold.
//  - Otherwise cash, plus a 1% core in every name bought in two tranches,
//    which guarantees the minimum-trade guardrail on a quiet window.
// Rebalance toward target weights every 2 bars with a 2.5%-of-equity
// no-trade band; sells go first and buys follow on the next batch (sell
// proceeds never fund same-reply buys).

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const REBAL_EVERY = 2;
const BAND = 0.025;
const SEATS = 4;
const WASHOUT_WEIGHT = 0.24;
const MOM_WEIGHT = 0.18;
const CORE_WEIGHT = 0.01;
const WASHOUT_DROP = -0.05; // 24h return that arms a seat
const NORMALISED = -0.015; // 24h return that releases it
const MIN_HOLD = 12;
const MAX_HOLD = 36;
const BANK_GAIN = 0.04;
const CUT_LOSS = -0.10;
const UPTREND_MEDIAN = 0.03;
const MAX_SLIPPAGE_BPS = 300;

const closes = new Map<string, number[]>();
/** Seq at which each symbol's washout seat was latched; absent = no seat. */
const latchedAt = new Map<string, number>();
let pendingBuys = false;

function ret(hist: number[], bars: number): number | null {
  if (hist.length <= bars) return null;
  const then = hist[hist.length - 1 - bars];
  const now = hist[hist.length - 1];
  if (!(then > 0) || !(now > 0)) return null;
  return now / then - 1;
}

function targets(state: BarsState, seq: number): Map<string, number> {
  const syms = state.hello.symbols.map((s) => s.symbol);
  const t = new Map<string, number>(syms.map((s) => [s, CORE_WEIGHT]));
  const r24 = new Map<string, number | null>(
    syms.map((s) => [s, ret(closes.get(s) ?? [], 24)]),
  );

  // Release seats whose bounce is done, banked, stale, or broken.
  for (const [symbol, since] of [...latchedAt]) {
    const held = state.positions.get(symbol);
    const gain =
      held && Number(held.cost) > 0
        ? Number(state.value(symbol, held.qty)) / Number(held.cost) - 1
        : 0;
    const age = seq - since;
    const r = r24.get(symbol) ?? null;
    if (
      gain < CUT_LOSS ||
      (age >= MIN_HOLD && (gain > BANK_GAIN || (r !== null && r > NORMALISED))) ||
      age >= MAX_HOLD
    ) {
      latchedAt.delete(symbol);
    }
  }
  // Arm new seats on fresh deep washouts, deepest first, up to SEATS total.
  const fresh = syms
    .filter((s) => !latchedAt.has(s))
    .map((s) => ({ s, r: r24.get(s) ?? null }))
    .filter((x): x is { s: string; r: number } => x.r !== null && x.r < WASHOUT_DROP)
    .sort((a, b) => a.r - b.r);
  for (const x of fresh) {
    if (latchedAt.size >= SEATS) break;
    latchedAt.set(x.s, seq);
  }
  if (latchedAt.size > 0) {
    for (const s of latchedAt.keys()) t.set(s, WASHOUT_WEIGHT);
    return t;
  }
  // No washout: ride a strong broad uptrend, else stay in cash + core.
  const vals = [...r24.values()].filter((v): v is number => v !== null).sort((a, b) => a - b);
  const median = vals.length ? vals[Math.floor(vals.length / 2)] : null;
  if (median !== null && median > UPTREND_MEDIAN) {
    const leaders = syms
      .map((s) => ({ s, r: r24.get(s) ?? null }))
      .filter((x): x is { s: string; r: number } => x.r !== null && x.r > 0)
      .sort((a, b) => b.r - a.r);
    for (const x of leaders.slice(0, 3)) t.set(x.s, MOM_WEIGHT);
  }
  return t;
}

await runBars({
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const h = closes.get(symbol) ?? [];
      const c = state.close(symbol);
      const sym = state.symbols.get(symbol)!;
      h.push(c === null ? (h[h.length - 1] ?? 0) : Number(c) / 10 ** sym.price_scale);
      closes.set(symbol, h);
    }
    if (state.warmingUp) return [];
    // Second core tranche halfway through a typical window: guarantees
    // trades even if nothing else ever triggers. It tops the core back up
    // through the same band logic by briefly ignoring the band for core.
    const coreTranche = batch.seq === 36;
    if (batch.seq % REBAL_EVERY !== 0 && !pendingBuys && !coreTranche) return [];

    const equity = Number(state.equity);
    if (!(equity > 0)) return [];
    const want = targets(state, batch.seq);

    const sells: OrderInput[] = [];
    const buys: OrderInput[] = [];
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      const heldValue = held ? Number(state.value(symbol, held.qty)) : 0;
      const targetValue = (want.get(symbol) ?? 0) * equity;
      const diff = targetValue - heldValue;
      // The band stops churn on held names; opening a fresh seat/core always
      // goes through, or the 1% core would never clear a 2.5% band.
      const band = diff > 0 && heldValue === 0 ? 0 : coreTranche && diff > 0 ? 0 : BAND * equity;
      if (Math.abs(diff) < band) continue;
      if (diff < 0 && held && held.qty > 0n) {
        const frac = Math.min(1, -diff / Math.max(heldValue, 1));
        const qty = (held.qty * BigInt(Math.floor(frac * 1_000_000))) / 1_000_000n;
        if (qty > 0n) sells.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      } else if (diff > 0) {
        const room = Number(state.weightRoom(symbol));
        const spend = Math.min(diff, room, Number(state.cash));
        if (spend >= Number(state.hello.fees.min_notional_quote_units)) {
          buys.push({
            side: 'buy',
            symbol,
            notional_quote_units: BigInt(Math.floor(spend)),
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
        }
      }
    }
    if (sells.length > 0 && !pendingBuys) {
      pendingBuys = true;
      return sells;
    }
    pendingBuys = false;
    return buys.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
