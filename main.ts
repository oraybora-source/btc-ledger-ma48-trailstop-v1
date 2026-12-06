// BTC Ledger V1: slow-trend bot (MA48 + trailing stop).
//
// Strategy (see STRATEGY.md): per asset, buy 40% of total holdings when the
// close is above the 48-bar simple moving average of closes (12 hours), and
// sell 100% when the close falls 400 bps below the highest close since the
// position was filled. One position per asset, no adds while holding, no
// short, never a sell while flat. All arithmetic is exact BigInt; every
// decision is a pure function of the closed candles seen so far, so two runs
// give byte-identical action logs.
//
// Risk limits, explicit numbers (see rubrik.md):
//   - Max position size: 40% of total holdings per asset (BUY_PCT).
//   - Max loss per position: trailing stop 400 bps below the peak close
//     since entry (TRAIL_BPS); worst case from the fill price about 400 bps
//     plus the 60 bps round-trip fee, about 460 bps.
//   - No separate daily loss limit: the 72-hour window is one run, and the
//     trailing stop per position IS the loss limit.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
//     Prices are decimal integer strings in pBTC per whole unit; volume is
//     always "0". One line per asset per 15-minute step, in the order
//     ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Anything else counts as a hold.
//   - Read lines until end of input, then exit. A second line for one
//     candle, a line over 64 KiB, writing after the last line, exiting
//     before the last line is answered or over 1 MiB of stderr fails the run.
//
// Fill tracking (from the rules): an order decided on an asset's line fills
// at the open of that asset's next candle, i.e. when the next line for the
// asset closes exactly one step (15 minutes) later. Anything else means the
// order was rejected (no candle at the next step, or decided on the last
// step) and nothing changed. The bot mirrors its own balance and positions
// from its own decisions and these fills alone: it never sees a balance.

const STEP_MS = 15 * 60_000;
const PBTC_PER_BTC = 10n ** 12n;
const QTY_PER_UNIT = 10n ** 12n;
const BPS = 10_000n;
const FEE_BPS = 30n;

// Strategy parameters (tuned on the dev window + 6 stress windows, see
// notes/rubrik.md; the plateau is flat across MA 36-60 and trail 300-600,
// so these are the middle of the robust region, not a dev-fitted peak).
const MA_N = 48; // bars of closes in the moving average (12 hours)
const TRAIL_BPS = 400; // trailing stop, bps below the peak close since entry
const BUY_PCT = 40; // percent of total holdings per buy
const SELL_PCT = 100; // always close the whole position

const HOLD = { action: 'hold' } as const;

const value = (qty: bigint, price: bigint): bigint => (qty * price) / QTY_PER_UNIT;
const afterFee = (x: bigint): bigint => (x * (BPS - FEE_BPS)) / BPS;

/** One asset's mirrored view: closes seen, position, and the order decided on its last line. */
interface AssetView {
  closes: bigint[];
  qty: bigint;
  pending: { side: 'buy' | 'sell'; t: number; pct: number; amount: bigint } | null;
  entryPrice: bigint | null; // fill price (open) of the open position, else null
  peak: bigint | null; // highest close since the fill, else null
  lastT: number; // close time of the last line seen for this asset (-1: none)
}

const ASSETS = ['ETH', 'SOL', 'RAY'] as const;
const views = new Map<string, AssetView>();
for (const a of ASSETS) views.set(a, { closes: [], qty: 0n, pending: null, entryPrice: null, peak: null, lastT: -1 });

/** Mirrored BTC balance (pBTC). Starts at 1 BTC; only fills move it. */
let btc = PBTC_PER_BTC;
/** Latest close per asset (pBTC), updated line by line, ETH -> SOL -> RAY. */
const latest = new Map<string, bigint>();

/** Total holdings E: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const a of ASSETS) {
    const v = views.get(a)!;
    if (v.qty > 0n) e += value(v.qty, latest.get(a)!);
  }
  return e;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/** Resolve the order decided on this asset's previous line, if it filled at this candle's open. */
function resolvePending(v: AssetView, asset: string, t: number, open: bigint): void {
  const p = v.pending;
  v.pending = null;
  if (p === null) return;
  // The order filled only when this is the very next step. Otherwise it was
  // rejected (no candle at the next step, or decided on the last step).
  if (t !== p.t + STEP_MS) return;
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * QTY_PER_UNIT) / open;
    if (q === 0n) return; // rejected at the fill (zero quantity), takes no BTC
    btc -= p.amount;
    v.qty += q;
    v.entryPrice = open;
    v.peak = open;
  } else {
    const gross = value(p.amount, open);
    btc += afterFee(gross);
    v.qty -= p.amount;
    if (v.qty === 0n) {
      v.entryPrice = null;
      v.peak = null;
    }
  }
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, a price that is not a U64 decimal of at most 20 digits)
 * is answered hold, so it stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !ASSETS.includes(asset as (typeof ASSETS)[number]) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as string;
  const v = views.get(a)!;
  const o = BigInt(open);
  const k = BigInt(close);
  const tNum = t as number;
  // A line that is not strictly later than this asset's previous line is a
  // duplicate or out-of-order delivery: answer hold WITHOUT mutating any
  // state, so one bad line can never corrupt the mirrored balance, the
  // pending order or the moving average. (The rules fail a run that sends
  // two lines for one candle anyway; this only keeps the bot's own state
  // clean and deterministic.)
  if (tNum <= v.lastT) return HOLD;
  v.lastT = tNum;
  latest.set(a, k);
  v.closes.push(k);
  // The moving average only ever reads the last MA_N closes; keep a small
  // bounded history instead of growing it for the whole run.
  if (v.closes.length > MA_N + 16) v.closes.splice(0, v.closes.length - (MA_N + 16));
  resolvePending(v, a, tNum, o);
  if (v.qty > 0n && v.peak !== null && k > v.peak) v.peak = k;

  // Too little history for the moving average: hold.
  if (v.closes.length < MA_N) return HOLD;
  let sum = 0n;
  for (let i = v.closes.length - MA_N; i < v.closes.length; i++) sum += v.closes[i]!;
  const ma = sum / BigInt(MA_N);

  if (v.qty > 0n) {
    // Exit first: trailing stop 400 bps below the peak close since entry.
    const trail = (v.peak! * (BPS - BigInt(TRAIL_BPS))) / BPS;
    if (k <= trail) {
      const want = (equity() * BigInt(SELL_PCT)) / 100n;
      const q = (want * QTY_PER_UNIT) / k;
      if (q === 0n) return HOLD;
      const sellQty = q >= v.qty ? v.qty : q;
      v.pending = { side: 'sell', t: t as number, pct: SELL_PCT, amount: sellQty };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }
  // Entry: close above the 48-bar moving average.
  if (k > ma) {
    const spend = (equity() * BigInt(BUY_PCT)) / 100n;
    let waiting = 0n;
    for (const other of ASSETS) {
      const p = views.get(other)!.pending;
      if (p !== null && p.side === 'buy') waiting += p.amount;
    }
    if (spend > btc - waiting) return HOLD; // would be rejected: insufficient BTC
    v.pending = { side: 'buy', t: t as number, pct: BUY_PCT, amount: spend };
    return { action: 'buy', pct: BUY_PCT };
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
