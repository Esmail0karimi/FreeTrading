import type { Bar, Ticker } from '../types';
import { fetchJson, type BarListener, type Exchange, type TickerListener } from './exchange';

const REST = ['https://api.arcus.xyz'];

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

/**
 * Arcus (arcus.xyz) perps via REST only — there is no public WebSocket, so
 * "subscriptions" are lightweight polls on port 443 (which works even when
 * exchange WebSocket ports are blocked).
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

  supports(interval: string) {
    return interval in INTERVAL_MAP;
  }

  connected() {
    return true; // REST polling — no persistent socket to track
  }

  async history(sym: string, interval: string, limit: number, endTime?: number): Promise<Bar[]> {
    const iv = INTERVAL_MAP[interval] ?? '1h';
    const to = (endTime ?? Date.now()) * 1000; // ms → µs
    const q = `/v1/candles?market=${encodeURIComponent(sym)}&timeframe=${iv}&to=${to}&countback=${Math.min(limit, 1000)}`;
    const raw = await fetchJson<{ candles: RawCandle[] }>(REST, q, 15000);
    return raw.candles
      .map((c) => ({ time: Math.round(c.openTime / 1000), open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: +c.volume }))
      .sort((a, b) => a.time - b.time);
  }

  async tickers(): Promise<Ticker[]> {
    const list = await this.marketsList();
    return list
      .filter((m) => m.status === 'ONLINE')
      .map((m) => this.toTicker(m))
      .filter((t): t is Ticker => t !== null);
  }

  async price(sym: string): Promise<number> {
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
    this.ensureTickLoop();
    void this.pushTicker(sym);
    return () => {
      const s = this.tickCbs.get(sym);
      if (!s) return;
      s.delete(cb);
      if (!s.size) this.tickCbs.delete(sym);
      if (!this.tickCbs.size) this.stopTickLoop();
    };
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
    } catch { /* keep stale list */ }
    return this.markets;
  }

  private async pushTicker(sym: string) {
    if (!this.markets.length) await this.marketsList();
    const m = this.markets.find((x) => x.marketDisplayName === sym);
    if (!m) return;
    const t = this.toTicker(m);
    if (t) this.tickCbs.get(sym)?.forEach((cb) => cb(t));
  }

  private ensureTickLoop() {
    if (this.tickTimer !== null) return;
    const tick = () => {
      void this.marketsList().then(() => {
        for (const [sym, set] of this.tickCbs) {
          const m = this.markets.find((x) => x.marketDisplayName === sym);
          if (!m) continue;
          const t = this.toTicker(m);
          if (t) set.forEach((cb) => cb(t));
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
