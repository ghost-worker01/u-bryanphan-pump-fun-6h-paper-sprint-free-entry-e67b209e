// Burst Ladder — a paper-trading bot for the Pump.fun 6H Paper Sprint
// (make.fun, agent-fun/replay/v2, ranked by net PnL on 10 SOL paper money).
//
// A deliberately different bot from the previous round's Tail Rider (tiny 0.01 SOL
// scalps near the floor + one 0.5 SOL deep buy) and from the kit pilots. This one
// was found by sweeping the dev window (1,222 coins, 24h 2-3 Nov 2026) and is
// built on what that window actually shows:
//
//  1. THE FILL EATS THE EDGE. A buy decided at a crossing fills 2 slots later,
//     after the price already moved — so every entry rule was measured on the
//     FILL multiple, not the decision multiple. Buying the floor loses (fill
//     1.36x median, then decay); buying proven runners loses too (fill 2-5x,
//     then flat-to-down). The only entry that stays positive after fees is a
//     small, fast scalp on a coin that just proved real demand.
//  2. REAL DEMAND + A SMALL CREATOR BUY. Enter only once a coin first reaches
//     1 SOL real reserve, already running at least 1.10x, with the creator's
//     own create-slot buy in (0, 1.0] SOL and the creator never selling. The
//     creator-buy window is the strongest filter in the data (coins with a
//     0-0.5 SOL creator buy complete 13.3% of the time vs 0.4% for 0.5-2.5 SOL;
//     widening the cap to 1.0 SOL is what turns the scalp positive), and the
//     1.10x momentum tilt adds the last bit (coins already above 1.30x run on
//     65% of the time vs 20% near the floor).
//  3. SMALL STAKES, FAST ROTATION. The first buy is the 1% cap at 1 SOL real
//     (~0.01 SOL) — small by construction, so a dead launch costs almost
//     nothing. The ladder adds the full cap again only while the multiple
//     climbs in 15% steps, up to 0.20 SOL per coin. The 5-position cap is the
//     real constraint: positions that never run are cut after 30 slots so the
//     slots keep turning over (slow holds starve the entry and were the
//     biggest leak in every earlier variant).
//  4. BANK THE FIRST LEG, ALL OF IT. Full take-profit at +15% — no partial
//     rungs, no trailing stop, no pre-grad harvest: every one of those tested
//     worse, because the peak comes within 2 slots for a third of coins and
//     the tail rarely pays for the wait. Hard stop -20%, stale exit after 500
//     quiet slots, time stop 30 slots. One trip per coin, ever.
//
// Backtests (kit simulator, means over 4 fail keys; the final is one fresh 6h
// window, so the four 6h slices are the honest guide): FULL 24h +0.45 SOL,
// slices +0.05 / -0.17 / +0.36 / +0.21 SOL, qualifying coins 29-48 per slice
// (bar: 20), max drawdown 0.020 (bar: 0.50). Three of four slices positive;
// the strategy is a small, steady edge, not a lottery ticket.
//
// Pure function of the batches the harness sends: no clock, no randomness, no
// I/O, iteration only over insertion-ordered maps. Deterministic by construction.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Rung {
  /** Sell this share of the remaining tokens once value is this far over cost. */
  gain: number;
  part: number;
}

export interface Params {
  /** Oldest age (slots since CreateEvent) at which a first buy may still be decided. */
  maxAge: number;
  /** Real SOL reserve a coin must reach before it is a candidate (0 = any). */
  entryRqSol: number;
  /** Slots after the reserve crossing during which a first buy may still be decided. */
  entryWindow: number;
  /** Minimum multiple (price / create price) at decision time. */
  minEntryMult: number;
  /** Creator's create-slot buy must be above this (SOL) and at most maxDevBuySol. */
  minDevBuySol: number;
  /** Skip launches whose creator bought more than this in the create slot (SOL). 0 = no cap. */
  maxDevBuySol: number;
  /** Skip the coin when the creator sold in its first slots. */
  skipDevSold: boolean;
  /** Minimum distinct non-creator buyers seen before entry. 0 = no minimum. */
  minBuyers: number;
  /** Share of the 1% cap to spend on the first buy. */
  firstBuyFrac: number;
  /** Smallest first buy worth sending (SOL). */
  minFirstBuySol: number;
  /** Share of the 1% cap to spend on each ladder add. */
  addFrac: number;
  /** Only add while the multiple is at least this far above the last add's multiple. */
  addStep: number;
  /** Never add once the multiple is past this. */
  addMaxMult: number;
  /** Most SOL (buys) one coin may ever take, first buy included. */
  maxStakeSol: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Profit-lock rungs, in order. */
  rungs: Rung[];
  /** Pre-graduation harvest: real SOL reserve at which to sell harvestPart once. 0 = off. */
  harvestRqSol: number;
  harvestPart: number;
  /** Trailing stop: once up at least trailArm, exit on a fall of trail from the best value. */
  trailArm: number;
  trail: number;
  /** Exit when the position is worth this much under its cost. */
  stopLoss: number;
  /** Exit when no trade has hit the coin for this many slots (only below +50%). */
  staleSlots: number;
  /** Exit after holding this many slots when the trailing stop never armed (0 = off). */
  maxHold: number;
  /** Smallest single buy worth paying the tx fee for (SOL). */
  minBuySol: number;
  /** Slippage allowed on buys (bps). */
  buySlipBps: number;
}

export const DEFAULT_PARAMS: Params = {
  maxAge: 100000,
  entryRqSol: 1,
  entryWindow: 5,
  minEntryMult: 1.1,
  minDevBuySol: 0.001,
  maxDevBuySol: 1.0,
  skipDevSold: true,
  minBuyers: 0,
  firstBuyFrac: 1.0,
  minFirstBuySol: 0.003,
  addFrac: 1.0,
  addStep: 1.15,
  addMaxMult: 6.0,
  maxStakeSol: 0.2,
  maxExposureSol: 10,
  rungs: [
    { gain: 0.15, part: 1.0 },
  ],
  harvestRqSol: 0,
  harvestPart: 0.48,
  trailArm: 100,
  trail: 0.5,
  stopLoss: 0.2,
  staleSlots: 500,
  maxHold: 30,
  minBuySol: 0.003,
  buySlipBps: 10_000,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Coin {
  created: number;
  creator: Pubkey;
  /** Create price (virtual SOL per virtual token). */
  p0: number;
  devBuy: number;
  devSold: boolean;
  buyers: Set<Pubkey>;
  /** Last slot with a trade. */
  lastTrade: number;
  /** Highest multiple (price / p0) seen. */
  peakMult: number;
  /** Slot the coin first reached entryRqSol real SOL (-1 = not yet / not required). */
  crossedAt: number;
  /** Never buy it again (exited, filtered out, or completed). */
  done: boolean;
}

interface Held {
  opened: number;
  /** Entry multiple (price / create price) at the first buy. */
  entryMult: number;
  /** Multiple at the last buy (ladder step reference). */
  lastBuyMult: number;
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  /** Best close value seen (SOL, curve + tx fees deducted). */
  peakValue: number;
  /** Index of the next profit-lock rung not yet taken. */
  rung: number;
  harvested: boolean;
}

export interface BotStats {
  /** Mints whose filled buys total >= 0.01 SOL and whose trip has closed or is open at end. */
  qualifyingCoins: number;
  /** Mints bought at all. */
  boughtCoins: number;
  /** Total SOL sent in filled buys. */
  buyVolumeSol: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot & { stats: () => BotStats } {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Filled buy volume per mint (SOL), for the guardrail count. */
  const buyTotals = new Map<Pubkey, number>();
  /** Trips already counted as qualifying. */
  const counted = new Set<Pubkey>();
  let qualifying = 0;

  const coinOf = (mint: Pubkey, slot: number): Coin => {
    let c = coins.get(mint);
    if (c === undefined) {
      c = { created: slot, creator: '', p0: 0, devBuy: 0, devSold: false, buyers: new Set(), lastTrade: slot, peakMult: 1, crossedAt: p.entryRqSol > 0 ? -1 : 0, done: false };
      coins.set(mint, c);
    }
    return c;
  };

  /** What selling `tokens` would pay now, curve fees and one tx fee deducted (SOL). */
  const sellValue = (state: BotState, mint: Pubkey, tokens: bigint): number => {
    const curve = state.curves.get(mint);
    if (curve === undefined) return 0;
    const vq = Number(curve.virtual_quote_reserves);
    const vt = Number(curve.virtual_token_reserves);
    const t = Number(tokens);
    if (vt + t === 0) return 0;
    const q = (t * vq) / (vt + t);
    return (q / LAMPORTS) * (1 - CURVE_FEE) - Number(state.txFeeLamports()) / LAMPORTS;
  };

  const bot: Bot & { stats: () => BotStats } = {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const c = coinOf(e.mint, e.slot);
          c.created = e.slot;
          c.creator = e.creator;
          c.p0 = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const c = coinOf(e.mint, e.slot);
          const sol = Number(e.sol_amount) / LAMPORTS;
          c.lastTrade = e.slot;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          if (c.p0 > 0) {
            const mult = price / c.p0;
            if (mult > c.peakMult) c.peakMult = mult;
          }
          if (e.is_buy) {
            if (e.user === c.creator && e.slot === c.created) c.devBuy += sol;
            else if (e.user !== c.creator) c.buyers.add(e.user);
          } else if (e.user === c.creator && e.slot - c.created <= 5) {
            c.devSold = true;
          }
          traded.add(e.mint);
        } else {
          const c = coinOf(e.mint, e.slot);
          c.done = true;
        }
      }
      // Filled buys feed the guardrail count (round trips of >= 0.01 SOL).
      for (const f of batch.fills) {
        if (f.side === 'buy' && f.status === 'filled' && !f.client_id.startsWith('_')) {
          buyTotals.set(f.mint, (buyTotals.get(f.mint) ?? 0) + Number(f.quote_lamports) / LAMPORTS);
        }
      }
      // Reserve crossings are read off the curves (marks + events keep them current).
      if (p.entryRqSol > 0) {
        for (const mint of traded) {
          const c = coins.get(mint);
          const curve = state.curves.get(mint);
          if (c === undefined || curve === undefined || c.done) continue;
          if (c.crossedAt < 0 && Number(curve.real_quote_reserves) / LAMPORTS >= p.entryRqSol) c.crossedAt = now;
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      // 1. Exits first: profit-lock rungs, pre-grad harvest, trailing stop, hard stop, stale, time stop.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          // The trip closed (sold out, completed, or flattened): count it for the guardrail.
          if (!pendingByMint.has(mint)) {
            if (!counted.has(mint)) {
              counted.add(mint);
              if ((buyTotals.get(mint) ?? 0) >= 0.01) qualifying++;
            }
            held.delete(mint);
          }
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        const value = sellValue(state, mint, pos.token_amount);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        const c = coins.get(mint);
        if (pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        // Profit-lock rung: sell part of the tokens once, then keep riding the rest.
        // A rung of part 1.0 sells the whole position (a full take-profit).
        if (h.rung < p.rungs.length && cost > 0) {
          const rung = p.rungs[h.rung]!;
          if (value >= cost * (1 + rung.gain)) {
            const part = (pos.token_amount * BigInt(Math.round(rung.part * 1000))) / 1000n;
            if (part > 0n) {
              const full = part >= pos.token_amount;
              orders.push({ side: 'sell', mint, token_amount: full ? pos.token_amount : part, max_slippage_bps: 10_000 });
              h.rung++;
              // The peak tracks the remaining position: rescale it by the unsold share.
              h.peakValue *= 1 - rung.part;
              if (full && c !== undefined) c.done = true;
              continue;
            }
          }
        }
        // Pre-graduation harvest: the curve is about to migrate; bank part of what is left.
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!h.harvested && p.harvestRqSol > 0 && rqSol >= p.harvestRqSol) {
          const part = (pos.token_amount * BigInt(Math.round(p.harvestPart * 1000))) / 1000n;
          if (part > 0n) {
            const full = part >= pos.token_amount;
            orders.push({ side: 'sell', mint, token_amount: full ? pos.token_amount : part, max_slippage_bps: 10_000 });
            h.harvested = true;
            h.peakValue *= 1 - p.harvestPart;
            if (full && c !== undefined) c.done = true;
            continue;
          }
        }
        let exit = false;
        if (cost > 0 && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && c !== undefined && now - c.lastTrade >= p.staleSlots && value < cost * (1 + p.trailArm)) exit = true;
        // Time stop: if it never ran enough to arm the trail, cut it and free the slot.
        if (!exit && p.maxHold > 0 && now - h.opened >= p.maxHold && h.peakValue < cost * (1 + p.trailArm)) exit = true;
        if (!exit) continue;
        // Full exit ends the coin (one trip per coin — never re-buy a dumped launch).
        if (c !== undefined) c.done = true;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // 2. Ladder adds and ignition entries on coins that traded this batch.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, h] of held) exposure += h.invested;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint)) continue;
        const c = coins.get(mint);
        if (c === undefined || c.done || c.p0 <= 0) continue;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const mult = price / c.p0;
        const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
        if (h !== undefined) {
          // Ladder add: only while the coin keeps climbing in steps, never past the ceiling.
          if (h.invested >= p.maxStakeSol) continue;
          if (mult < h.lastBuyMult * p.addStep) continue;
          if (mult > p.addMaxMult) continue;
          let amount = Math.min(capSol * p.addFrac, p.maxStakeSol - h.invested, p.maxExposureSol - exposure);
          if (amount > free - tx) amount = free - tx;
          if (amount < p.minBuySol) continue;
          const lamports = BigInt(Math.floor(amount * LAMPORTS));
          orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
          free -= amount + tx;
          exposure += amount;
          h.invested += amount;
          h.lastBuyMult = mult;
          continue;
        }
        // Ignition / proven entry: fresh, already running, small creator buy, clean.
        if (slotsLeft <= 0) continue;
        if (now - c.created > p.maxAge && p.entryRqSol <= 0) {
          c.done = true;
          continue;
        }
        if (p.entryRqSol > 0) {
          if (c.crossedAt < 0) continue;
          if (now - c.crossedAt > p.entryWindow) {
            c.done = true;
            continue;
          }
        }
        if (mult < p.minEntryMult) continue;
        if (c.devBuy < p.minDevBuySol) {
          c.done = true;
          continue;
        }
        if (p.maxDevBuySol > 0 && c.devBuy > p.maxDevBuySol) {
          c.done = true;
          continue;
        }
        if (p.skipDevSold && c.devSold) {
          c.done = true;
          continue;
        }
        if (c.buyers.size < p.minBuyers) continue;
        let amount = Math.min(capSol * p.firstBuyFrac, p.maxStakeSol, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minFirstBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        held.set(mint, { opened: now, entryMult: mult, lastBuyMult: mult, invested: amount, peakValue: 0, rung: 0, harvested: false });
        slotsLeft--;
      }
      return orders;
    },

    stats(): BotStats {
      // Open positions will be flattened by the harness, which closes their trips too.
      let openQualifying = 0;
      for (const mint of held.keys()) {
        if (!counted.has(mint) && (buyTotals.get(mint) ?? 0) >= 0.01) openQualifying++;
      }
      return {
        qualifyingCoins: qualifying + openQualifying,
        boughtCoins: buyTotals.size,
        buyVolumeSol: [...buyTotals.values()].reduce((a, b) => a + b, 0),
      };
    },
  };
  return bot;
}
