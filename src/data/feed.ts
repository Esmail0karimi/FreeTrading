import type { Bar, Ticker } from '../types';
import { intervalMs } from '../types';
import { BinanceExchange } from './binance';
import { OkxExchange } from './okx';
import { ArcusExchange } from './arcus';
import { parseSym, splitPair, symId, fetchJson, type BarListener, type Exchange, type ExchangeId, type TickerListener } from './exchange';

const ARCUS_REST = ['https://api.arcus.xyz'];
/** Base asset of a raw exchange symbol (BTC from "BTCUSDT" or "BTC-USDT") — used to map onto arcus.xyz "BTC-USD". */
function arcusBase(sym: string): string {
  const u = sym.toUpperCase();
  const dash = u.indexOf('-');
  if (dash > 0) return u.slice(0, dash);
  const quotes = ['USDT','FDUSD','USDC','TUSD','BUSD','USD','BTC','ETH','BNB','SOL','EUR','TRY','BRL'];
  for (const q of quotes) if (u.endsWith(q) && u.length > q.length) return u.slice(0, -q.length);
  return u;
}

export type FeedMode = 'live' | 'demo';
export type { ExchangeId };

export interface FeedTicker extends Ticker {
  /** canonical id "EX:SYMBOL" */
  id: string;
  ex: ExchangeId;
}

/* ------------------------------------------------------------------ demo feed */

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_BASE: Record<string, number> = {
  BTC: 60000, ETH: 3000, BNB: 550, SOL: 150, XRP: 0.55, ADA: 0.45, DOGE: 0.12, AVAX: 30, DOT: 6,
  LINK: 14, TRX: 0.12, LTC: 80, TON: 6, SHIB: 0.00002, ATOM: 8, NEAR: 5, UNI: 8, OP: 2, ARB: 1.1, APT: 9,
};

export function demoBars(id: string, interval: string, count: number, endTime = Date.now()): Bar[] {
  const step = intervalMs(interval);
  const last = Math.floor(endTime / step) * step;
  const { sym } = parseSym(id);
  const { base } = splitPair(sym);
  const rand = rng(hashStr(base + interval));
  let price = DEMO_BASE[base] ?? 1 + (hashStr(base) % 400);
  const vol = Math.min(0.05, 0.002 * Math.sqrt(step / 60000));
  const bars: Bar[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const open = price;
    const close = Math.max(open * (1 + (rand() - 0.495) * vol * 2), 1e-9);
    bars.push({
      time: last - i * step,
      open,
      high: Math.max(open, close) * (1 + rand() * vol),
      low: Math.min(open, close) * (1 - rand() * vol),
      close,
      volume: (500 + rand() * 1500) * Math.pow(60000 / Math.max(price, 1e-6), 0.3),
    });
    price = close;
  }
  return bars;
}

function demoTickerList(): FeedTicker[] {
  const out: FeedTicker[] = [];
  for (const ex of ['BINANCE', 'OKX', 'ARCUS'] as ExchangeId[]) {
    for (const base of Object.keys(DEMO_BASE)) {
      const sym = ex === 'OKX' ? `${base}-USDT` : ex === 'ARCUS' ? `${base}-USD` : `${base}USDT`;
      const id = symId(ex, sym);
      const bars = demoBars(id, '1h', 25);
      const first = bars[0].open;
      const last = bars[bars.length - 1].close * (ex === 'OKX' ? 1.0004 : ex === 'ARCUS' ? 1.0008 : 1);
      out.push({
        id, ex, symbol: sym, last, change: last - first, changePct: ((last - first) / first) * 100,
        high: Math.max(...bars.map((b) => b.high)), low: Math.min(...bars.map((b) => b.low)),
        volume: bars.reduce((a, b) => a + b.volume, 0), quoteVolume: bars.reduce((a, b) => a + b.volume * b.close, 0),
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ feed */

export class MarketFeed {
  mode: FeedMode = 'live';
  onModeChange: (m: FeedMode) => void = () => {};
  onStateChange: () => void = () => {};

  private exchanges: Record<ExchangeId, Exchange> = {
    BINANCE: new BinanceExchange(),
    OKX: new OkxExchange(),
    ARCUS: new ArcusExchange(),
  };
  private demoTimer: number | null = null;
  private demoBarsState = new Map<string, { bar: Bar; interval: string; cbs: Set<BarListener> }>();
  private demoTickCbs = new Map<string, Set<TickerListener>>();
  private failures = new Map<ExchangeId, number>();

  constructor() {
    for (const ex of Object.values(this.exchanges)) ex.onStateChange = () => this.onStateChange();
  }

  exchange(id: ExchangeId): Exchange {
    return this.exchanges[id];
  }

  exchangeList(): Exchange[] {
    return [this.exchanges.BINANCE, this.exchanges.OKX, this.exchanges.ARCUS];
  }

  setMode(m: FeedMode) {
    if (this.mode === m) return;
    this.mode = m;
    if (m === 'demo') this.startDemo();
    else this.stopDemo();
    this.onModeChange(m);
  }

  supports(id: string, interval: string): boolean {
    return this.exchanges[parseSym(id).ex].supports(interval);
  }

  /* ---------- history ---------- */

  async history(id: string, interval: string, limit = 1000, endTime?: number): Promise<Bar[]> {
    if (this.mode === 'demo') return demoBars(id, interval, Math.min(limit, 1000), endTime ?? Date.now());
    const { ex, sym } = parseSym(id);
    try {
      const bars = await this.exchanges[ex].history(sym, interval, limit, endTime);
      this.failures.set(ex, 0);
      return bars;
    } catch (e) {
      const f = (this.failures.get(ex) ?? 0) + 1;
      this.failures.set(ex, f);
      console.warn(`${ex} history failed`, e);
      if (f >= 2) {
        this.setMode('demo');
        return demoBars(id, interval, Math.min(limit, 1000), endTime ?? Date.now());
      }
      return [];
    }
  }

  async tickers(): Promise<FeedTicker[]> {
    if (this.mode === 'demo') return demoTickerList();
    const results = await Promise.allSettled(this.exchangeList().map((ex) => ex.tickers().then((ts) => ({ ex: ex.id, ts }))));
    const out: FeedTicker[] = [];
    let ok = 0;
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      ok++;
      for (const t of r.value.ts) out.push({ ...t, ex: r.value.ex, id: symId(r.value.ex, t.symbol) });
    }
    if (!ok) return demoTickerList();
    return out;
  }

  /** Current price for a symbol via REST (port 443). Falls back to arcus.xyz when the exchange is unreachable. */
  async price(id: string): Promise<number> {
    if (this.mode === 'demo') return NaN;
    const { ex, sym } = parseSym(id);
    try {
      const p = await this.exchanges[ex].price(sym);
      if (Number.isFinite(p) && p > 0) return p;
    } catch { /* fall through to arcus.xyz */ }
    try {
      const target = arcusBase(sym) + '-USD';
      const obj = await fetchJson<Record<string, any>>(ARCUS_REST, '/v1/prices', 5000);
      for (const key of Object.keys(obj)) {
        const o = obj[key];
        if (o && String(o.marketDisplayName || o.symbol || '').toUpperCase() === target) {
          const p = +(o.markPrice ?? o.oraclePrice);
          if (Number.isFinite(p) && p > 0) return p;
        }
      }
    } catch { /* give up */ }
    return NaN;
  }

  /* ---------- realtime ---------- */

  subscribeBars(id: string, interval: string, cb: BarListener): () => void {
    if (this.mode === 'demo') return this.demoSubBars(id, interval, cb);
    const { ex, sym } = parseSym(id);
    return this.exchanges[ex].subscribeBars(sym, interval, cb);
  }

  subscribeTicker(id: string, cb: TickerListener): () => void {
    if (this.mode === 'demo') return this.demoSubTicker(id, cb);
    const { ex, sym } = parseSym(id);
    return this.exchanges[ex].subscribeTicker(sym, cb);
  }

  /* ---------- demo realtime ---------- */

  private startDemo() {
    if (this.demoTimer !== null) return;
    this.demoTimer = window.setInterval(() => this.demoTick(), 1000);
  }
  private stopDemo() {
    if (this.demoTimer !== null) clearInterval(this.demoTimer);
    this.demoTimer = null;
    this.demoBarsState.clear();
    this.demoTickCbs.clear();
  }

  private demoSubBars(id: string, interval: string, cb: BarListener): () => void {
    const key = id + '|' + interval;
    let st = this.demoBarsState.get(key);
    if (!st) {
      st = { bar: { ...demoBars(id, interval, 1)[0] }, interval, cbs: new Set() };
      this.demoBarsState.set(key, st);
    }
    st.cbs.add(cb);
    this.startDemo();
    return () => {
      st!.cbs.delete(cb);
      if (!st!.cbs.size) this.demoBarsState.delete(key);
    };
  }

  private demoSubTicker(id: string, cb: TickerListener): () => void {
    let set = this.demoTickCbs.get(id);
    if (!set) {
      set = new Set();
      this.demoTickCbs.set(id, set);
    }
    set.add(cb);
    this.startDemo();
    return () => {
      set!.delete(cb);
      if (!set!.size) this.demoTickCbs.delete(id);
    };
  }

  private demoTick() {
    const now = Date.now();
    for (const [, st] of this.demoBarsState) {
      const step = intervalMs(st.interval);
      const t0 = Math.floor(now / step) * step;
      if (st.bar.time < t0) {
        st.cbs.forEach((cb) => cb({ ...st.bar }, true));
        st.bar = { time: t0, open: st.bar.close, high: st.bar.close, low: st.bar.close, close: st.bar.close, volume: 0 };
      }
      const c = st.bar.close * (1 + (Math.random() - 0.5) * 0.0015);
      st.bar.close = c;
      st.bar.high = Math.max(st.bar.high, c);
      st.bar.low = Math.min(st.bar.low, c);
      st.bar.volume += Math.random() * 5;
      st.cbs.forEach((cb) => cb({ ...st.bar }, false));
    }
    if (this.demoTickCbs.size) {
      const all = demoTickerList();
      for (const [id, set] of this.demoTickCbs) {
        const base = all.find((t) => t.id === id);
        if (!base) continue;
        const kb = [...this.demoBarsState.entries()].find(([k]) => k.startsWith(id + '|'));
        const last = kb ? kb[1].bar.close : base.last * (1 + (Math.random() - 0.5) * 0.001);
        set.forEach((cb) => cb({ ...base, last }));
      }
    }
  }
}
