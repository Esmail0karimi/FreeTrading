import type { Bar, Ticker } from '../types';
import { fetchJson, type BarListener, type Exchange, type TickerListener } from './exchange';

const REST = ['https://api.arcus.xyz'];
/** Live price feed (primary source): the exchange's own WebSocket, same as the qfex app. */
const WS = 'wss://api.arcus.xyz/v1/ws';

/** Timeframes supported by arcus.xyz (6h and 1M are not). */
const INTERVAL_MAP: Record<string, string> = {
  '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
  '1h': '1h', '2h': '2h', '4h': '4h', '12h': '12h',
  '1d': '1d', '1w': '1w',
};

const BAR_POLL_MS = 2500;
const TICK_POLL_MS = 3000;
const MARKETS_REFRESH_MS = 60_000;

interface RawCandle {
  marketDisplayName: string;
  timeframe: string;
  openTime: number; // unix microseconds
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  isFinal: boolean;
}

interface RawMarket {
  marketDisplayName: string;
  status: string;
  baseAsset: string;
  quoteAsset: string;
  oraclePrice: string;
  markPrice: string;
  lastTradePrice?: string | null;
  priceChange24h: string; // fraction, e.g. "-0.0804" = -8.04%
  volume24h: string;
  volume24hNotional: string;
  high24h: string;
  low24h: string;
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/* Shared candle rate-limit state (one cooldown for the whole page): the server answers
   429 with "slow down" — we wait it out and retry, the same way the qfex app does. */
let candleRateUntil = 0;
let candleRateDelay = 1000;

const parseCandles = (rows: RawCandle[] | undefined): Bar[] =>
  (rows ?? [])
    .map((c) => ({ time: Math.round(c.openTime / 1000), open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: +c.volume }))
    .filter((b) => [b.time, b.open, b.high, b.low, b.close].every(Number.isFinite) && b.time > 0)
    .sort((a, b) => a.time - b.time)
    .filter((b, i, a) => i === 0 || b.time > a[i - 1].time);

/**
 * Arcus (arcus.xyz) perps. Primary live feed is the exchange WebSocket
 * (wss://api.arcus.xyz/v1/ws, channel "oraclePrices") with exponential-backoff
 * reconnect; REST polls (markets / candles) stay as the fallback for when the
 * WebSocket is blocked.
 */
export class ArcusExchange implements Exchange {
  readonly id = 'ARCUS' as const;
  readonly name = 'Arcus';
  onStateChange: (() => void) | null = null;

  private barPolls = new Map<string, { timer: number; lastTime: number }>();
  private tickCbs = new Map<string, Set<TickerListener>>();
  private tickTimer: number | null = null;
  private markets: RawMarket[] = [];
  private marketsAt = 0;

  /* live WebSocket state */
  private ws: WebSocket | null = null;
  private wsOpen = false;
  private wsAt = 0;
  private wsRetry = 1000;
  private wsTimer: number | null = null;
  /** Latest WS price per symbol — used when the REST markets list is unreachable. */
  private wsLast = new Map<string, { p: number; pct: number }>();

  supports(interval: string) {
    return interval in INTERVAL_MAP;
  }

  connected() {
    if (this.wsOpen && Date.now() - this.wsAt < 30_000) return true;
    return this.markets.length > 0 && Date.now() - this.marketsAt < 120_000;
  }

  async history(sym: string, interval: string, limit: number, endTime?: number, onQuick?: (bars: Bar[]) => void, onMore?: (bars: Bar[]) => void): Promise<Bar[]> {
    const iv = INTERVAL_MAP[interval] ?? '1h';
    const to = (endTime ?? Date.now()) * 1000; // ms → µs

    let fast: Bar[] = [];
    // Fast phase (qfex-style): a small request first so the chart appears quickly; the
    // full history follows in the background. Skipped when paging backwards (loadOlder).
    if (!endTime && onQuick) {
      try {
        const q = await fetchJson<{ candles: RawCandle[] }>(REST, `/v1/candles?market=${encodeURIComponent(sym)}&timeframe=${iv}&to=${to}&countback=1000`, 15000);
        fast = parseCandles(q.candles);
        if (fast.length) onQuick(fast);
      } catch { /* the full load below retries */ }
    }

    // Full history: page backward until the source is exhausted, respecting 429 cooldowns.
    // Every page after the fast window is handed to `onMore` so the chart grows as it loads.
    const all = new Map<number, Bar>();
    for (const b of fast) all.set(b.time, b);
    let cursorMs = fast.length ? fast[0].time - 1 : (endTime ?? Date.now()); // ms
    let pages = 0;
    let lastErr: unknown = new Error('no data');
    let quickSent = fast.length > 0;
    const MAX_PAGES = 30; // ~30k candles cap - reduced for faster loading
    const remaining = limit; // Infinity → fetch everything available
    while (cursorMs > 0 && pages < MAX_PAGES) {
      pages++;
      const wait = candleRateUntil - Date.now();
      if (wait > 0) await sleep(wait);
      const pageSize = Math.min(1000, remaining);
      let rows: RawCandle[] = [];
      try {
        const raw = await fetchJson<{ candles: RawCandle[] }>(REST, `/v1/candles?market=${encodeURIComponent(sym)}&timeframe=${iv}&to=${cursorMs * 1000}&countback=${pageSize}`, 15000);
        rows = raw.candles ?? [];
      } catch (e) {
        lastErr = e;
        if (String((e as Error)?.message ?? '').includes('429')) {
          candleRateUntil = Date.now() + candleRateDelay;
          candleRateDelay = Math.min(candleRateDelay * 2, 180_000);
          continue;
        }
        break;
      }
      const bars = parseCandles(rows);
      if (!bars.length) break;
      for (const b of bars) all.set(b.time, b);
      if (!quickSent) {
        quickSent = true;
        if (onQuick) onQuick(bars);
      } else if (onMore) {
        onMore(bars);
      }
      if (bars.length < pageSize || all.size >= limit) break;
      cursorMs = bars[0].time - 1; // ms
    }
    const merged = Array.from(all.values()).sort((a, b) => a.time - b.time);
    const result = limit === Infinity ? merged : merged.slice(0, limit);
    if (result.length) return result;
    throw lastErr ?? new Error('no data');
  }

  async tickers(): Promise<Ticker[]> {
    const list = await this.marketsList();
    return list
      .filter((m) => m.status === 'ONLINE')
      .map((m) => this.toTicker(m))
      .filter((t): t is Ticker => t !== null);
  }

  async price(sym: string): Promise<number> {
    const w = this.wsLast.get(sym.toUpperCase());
    if (w && Date.now() - this.wsAt < 30_000) return w.p;
    const obj = await fetchJson<Record<string, { marketDisplayName?: string; markPrice?: string; oraclePrice?: string }>>(REST, '/v1/prices', 5000);
    for (const key of Object.keys(obj)) {
      const o = obj[key];
      if (o && o.marketDisplayName === sym) {
        const raw = o.markPrice ?? o.oraclePrice;
        const p = raw ? +raw : NaN;
        if (Number.isFinite(p) && p > 0) return p;
      }
    }
    throw new Error(`unknown market ${sym}`);
  }

  subscribeBars(sym: string, interval: string, cb: BarListener): () => void {
    const key = sym + '|' + interval;
    let st = this.barPolls.get(key);
    if (!st) {
      st = { timer: 0, lastTime: -1 };
      this.barPolls.set(key, st);
      const poll = () => {
        this.history(sym, interval, 2)
          .then((bars) => {
            const s = this.barPolls.get(key);
            if (!s || !bars.length) return;
            const cur = bars[bars.length - 1];
            const prev = bars.length > 1 ? bars[bars.length - 2] : null;
            // bar rolled over: emit the previous one as closed, then the new open one
            if (s.lastTime > 0 && cur.time > s.lastTime && prev) cb({ ...prev }, true);
            s.lastTime = cur.time;
            cb({ ...cur }, false);
          })
          .catch(() => {});
      };
      poll();
      st.timer = window.setInterval(poll, BAR_POLL_MS);
    }
    return () => {
      const s = this.barPolls.get(key);
      if (!s) return;
      clearInterval(s.timer);
      this.barPolls.delete(key);
    };
  }

  subscribeTicker(sym: string, cb: TickerListener): () => void {
    let set = this.tickCbs.get(sym);
    if (!set) {
      set = new Set();
      this.tickCbs.set(sym, set);
    }
    set.add(cb);
    this.ensureWs();
    this.ensureTickLoop();
    void this.pushTicker(sym);
    return () => {
      const s = this.tickCbs.get(sym);
      if (!s) return;
      s.delete(cb);
      if (!s.size) {
        this.tickCbs.delete(sym);
        this.wsLast.delete(sym.toUpperCase());
      }
      if (!this.tickCbs.size) {
        this.stopTickLoop();
        this.stopWs();
      }
    };
  }

  /* ---------- live WebSocket (primary) ---------- */

  private ensureWs() {
    if (this.ws || this.wsTimer !== null) return;
    this.connectWs();
  }

  private stopWs() {
    if (this.wsTimer !== null) {
      clearTimeout(this.wsTimer);
      this.wsTimer = null;
    }
    const s = this.ws;
    this.ws = null;
    const was = this.wsOpen;
    this.wsOpen = false;
    if (s) {
      s.onopen = null;
      s.onmessage = null;
      s.onclose = null;
      s.onerror = null;
      try { s.close(); } catch { /* already gone */ }
    }
    if (was) this.onStateChange?.();
  }

  private connectWs() {
    let sock: WebSocket;
    try {
      sock = new WebSocket(WS);
    } catch {
      this.scheduleWs();
      return;
    }
    this.ws = sock;
    const kill = window.setTimeout(() => { try { sock.close(); } catch { /* ignore */ } }, 10_000);
    sock.onopen = () => {
      clearTimeout(kill);
      this.wsRetry = 1000;
      this.wsOpen = true;
      this.wsAt = Date.now();
      sock.send(JSON.stringify({ type: 'subscribe', channel: 'oraclePrices' }));
      this.onStateChange?.();
      void this.marketsList(true);
    };
    sock.onmessage = (e) => this.onWsMessage(e.data);
    sock.onerror = () => { /* onclose follows */ };
    sock.onclose = () => {
      clearTimeout(kill);
      if (this.ws === sock) this.ws = null;
      const was = this.wsOpen;
      this.wsOpen = false;
      if (was) this.onStateChange?.();
      this.scheduleWs();
    };
  }

  private scheduleWs() {
    if (this.wsTimer !== null || this.tickCbs.size === 0) return;
    this.wsTimer = window.setTimeout(() => {
      this.wsTimer = null;
      this.connectWs();
    }, this.wsRetry);
    this.wsRetry = Math.min(this.wsRetry * 2, 30_000);
  }

  private onWsMessage(data: unknown) {
    let m: any;
    try { m = JSON.parse(String(data)); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m?.type === 'error' || Number(m?.status) >= 400) return;
    if (m.channel === 'markets') {
      void this.marketsList(true);
      return;
    }
    if (m.channel === 'oraclePrices' && m.contents && Array.isArray(m.contents.prices)) {
      this.wsAt = Date.now();
      this.applyWsPrices(m.contents.prices);
    }
  }

  private applyWsPrices(items: any[]) {
    for (const it of items) {
      const name = String(it?.marketDisplayName ?? '').toUpperCase();
      const p = +(it?.markPrice ?? it?.price);
      if (!name || !Number.isFinite(p) || p <= 0) continue;
      const prevPct = this.wsLast.get(name)?.pct ?? 0;
      // WS sends change24h as a percent (e.g. -8.04); the REST field is a fraction (-0.0804).
      const pct = Number.isFinite(+it?.change24h) ? +it.change24h : prevPct;
      this.wsLast.set(name, { p, pct });
      const m = this.markets.find((x) => x.marketDisplayName === name);
      if (m) {
        m.markPrice = String(p);
        if (Number.isFinite(+it?.change24h)) m.priceChange24h = String(+it.change24h / 100);
      }
    }
    for (const [sym, set] of this.tickCbs) {
      const m = this.markets.find((x) => x.marketDisplayName === sym);
      if (m) {
        const t = this.toTicker(m);
        if (t) set.forEach((cb) => cb(t));
        continue;
      }
      const w = this.wsLast.get(sym.toUpperCase());
      if (w) set.forEach((cb) => cb({ symbol: sym, last: w.p, change: w.p * (w.pct / 100), changePct: w.pct, high: w.p, low: w.p, volume: 0, quoteVolume: 0 }));
    }
  }

  /* ---------- internals ---------- */

  private toTicker(m: RawMarket): Ticker | null {
    const last = +(m.lastTradePrice ?? m.markPrice ?? m.oraclePrice);
    if (!Number.isFinite(last) || last <= 0) return null;
    const f = +m.priceChange24h; // fraction, e.g. -0.0804 = -8.04%
    const pct = Number.isFinite(f) ? f * 100 : 0;
    return {
      symbol: m.marketDisplayName,
      last,
      change: last * (pct / 100),
      changePct: pct,
      high: +m.high24h,
      low: +m.low24h,
      volume: +m.volume24h,
      quoteVolume: +m.volume24hNotional,
    };
  }

  private async marketsList(force = false): Promise<RawMarket[]> {
    if (!force && this.markets.length && Date.now() - this.marketsAt < MARKETS_REFRESH_MS) return this.markets;
    try {
      const raw = await fetchJson<{ markets: RawMarket[] } | RawMarket[]>(REST, '/v1/markets', 15000);
      this.markets = Array.isArray(raw) ? raw : raw.markets ?? [];
      this.marketsAt = Date.now();
      this.onStateChange?.();
    } catch { /* keep stale list */ }
    return this.markets;
  }

  private async pushTicker(sym: string) {
    if (!this.markets.length) await this.marketsList();
    const m = this.markets.find((x) => x.marketDisplayName === sym);
    if (m) {
      const t = this.toTicker(m);
      if (t) this.tickCbs.get(sym)?.forEach((cb) => cb(t));
      return;
    }
    const w = this.wsLast.get(sym.toUpperCase());
    if (w) this.tickCbs.get(sym)?.forEach((cb) => cb({ symbol: sym, last: w.p, change: w.p * (w.pct / 100), changePct: w.pct, high: w.p, low: w.p, volume: 0, quoteVolume: 0 }));
  }

  private ensureTickLoop() {
    if (this.tickTimer !== null) return;
    const tick = () => {
      void this.marketsList().then(() => {
        for (const [sym, set] of this.tickCbs) {
          const m = this.markets.find((x) => x.marketDisplayName === sym);
          if (m) {
            const t = this.toTicker(m);
            if (t) set.forEach((cb) => cb(t));
            continue;
          }
          const w = this.wsLast.get(sym.toUpperCase());
          if (w) set.forEach((cb) => cb({ symbol: sym, last: w.p, change: w.p * (w.pct / 100), changePct: w.pct, high: w.p, low: w.p, volume: 0, quoteVolume: 0 }));
        }
      }).catch(() => {});
    };
    tick();
    this.tickTimer = window.setInterval(tick, TICK_POLL_MS);
  }

  private stopTickLoop() {
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.tickTimer = null;
  }
}
