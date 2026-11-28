import type { Bar, Ticker } from '../types';
import { intervalMs } from '../types';

/**
 * Market data feed backed by Binance public market-data endpoints (no API key, CORS enabled).
 * Falls back to a deterministic offline demo feed when Binance is unreachable.
 */

const REST_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api1.binance.com'];
const WS_HOSTS = ['wss://data-stream.binance.vision/stream', 'wss://stream.binance.com:9443/stream'];

export type FeedMode = 'live' | 'demo';

export interface BarListener {
  (bar: Bar, closed: boolean): void;
}
export interface TickerListener {
  (t: Ticker): void;
}

async function fetchJson<T>(path: string, timeoutMs = 8000): Promise<T> {
  let lastErr: unknown;
  for (const host of REST_HOSTS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(host + path, { signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as T;
      // remember the working host first
      const i = REST_HOSTS.indexOf(host);
      if (i > 0) REST_HOSTS.unshift(...REST_HOSTS.splice(i, 1));
      return j;
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

type RawKline = [number, string, string, string, string, string, ...unknown[]];

function parseKline(k: RawKline): Bar {
  return { time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] };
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
  BTCUSDT: 60000, ETHUSDT: 3000, BNBUSDT: 550, SOLUSDT: 150, XRPUSDT: 0.55, ADAUSDT: 0.45,
  DOGEUSDT: 0.12, AVAXUSDT: 30, DOTUSDT: 6, LINKUSDT: 14, TRXUSDT: 0.12, LTCUSDT: 80,
  MATICUSDT: 0.7, TONUSDT: 6, SHIBUSDT: 0.00002, ATOMUSDT: 8, NEARUSDT: 5, UNIUSDT: 8,
};

export function demoBars(symbol: string, interval: string, count: number, endTime = Date.now()): Bar[] {
  const step = intervalMs(interval);
  const last = Math.floor(endTime / step) * step;
  const rand = rng(hashStr(symbol + interval));
  let price = DEMO_BASE[symbol] ?? 10 + (hashStr(symbol) % 500);
  const vol = Math.min(0.05, 0.002 * Math.sqrt(step / 60000));
  const bars: Bar[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const open = price;
    const drift = (rand() - 0.495) * vol * 2;
    const close = Math.max(open * (1 + drift), 1e-8);
    const high = Math.max(open, close) * (1 + rand() * vol);
    const low = Math.min(open, close) * (1 - rand() * vol);
    bars.push({ time: last - i * step, open, high, low, close, volume: (500 + rand() * 1500) * (60000 / Math.max(price, 1e-6)) ** 0.3 });
    price = close;
  }
  return bars;
}

/* ------------------------------------------------------------------ feed */

export class MarketFeed {
  mode: FeedMode = 'live';
  onModeChange: (m: FeedMode) => void = () => {};

  private ws: WebSocket | null = null;
  private wsHostIdx = 0;
  private streams = new Set<string>();
  private barListeners = new Map<string, Set<BarListener>>();
  private tickerListeners = new Map<string, Set<TickerListener>>();
  private reconnectTimer: number | null = null;
  private demoTimer: number | null = null;
  private demoState = new Map<string, Bar>();
  private reqId = 1;
  private failures = 0;

  constructor() {
    this.connect();
  }

  setMode(m: FeedMode) {
    if (this.mode === m) return;
    this.mode = m;
    if (m === 'demo') {
      this.ws?.close();
      this.ws = null;
      this.startDemoTimer();
    } else {
      this.stopDemoTimer();
      this.connect();
    }
    this.onModeChange(m);
  }

  /* ---------- history ---------- */

  async history(symbol: string, interval: string, limit = 1000, endTime?: number): Promise<Bar[]> {
    if (this.mode === 'demo') return demoBars(symbol, interval, limit, endTime ?? Date.now());
    const q = `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${Math.min(limit, 1000)}` + (endTime ? `&endTime=${endTime}` : '');
    try {
      const raw = await fetchJson<RawKline[]>(q);
      return raw.map(parseKline);
    } catch (e) {
      console.warn('Binance history failed, switching to demo feed', e);
      this.setMode('demo');
      return demoBars(symbol, interval, limit, endTime ?? Date.now());
    }
  }

  async tickers(): Promise<Ticker[]> {
    if (this.mode === 'demo') return demoTickers();
    try {
      const raw = await fetchJson<any[]>('/api/v3/ticker/24hr', 12000);
      return raw
        .filter((t) => /USDT$|FDUSD$|BTC$|ETH$/.test(t.symbol) && +t.quoteVolume > 0)
        .map((t) => ({
          symbol: t.symbol,
          last: +t.lastPrice,
          change: +t.priceChange,
          changePct: +t.priceChangePercent,
          high: +t.highPrice,
          low: +t.lowPrice,
          volume: +t.volume,
          quoteVolume: +t.quoteVolume,
        }));
    } catch {
      return demoTickers();
    }
  }

  /* ---------- realtime ---------- */

  subscribeBars(symbol: string, interval: string, cb: BarListener): () => void {
    const key = `${symbol.toLowerCase()}@kline_${interval}`;
    return this.addListener(this.barListeners, key, cb);
  }

  subscribeTicker(symbol: string, cb: TickerListener): () => void {
    const key = `${symbol.toLowerCase()}@ticker`;
    return this.addListener(this.tickerListeners, key, cb);
  }

  private addListener<T>(map: Map<string, Set<T>>, key: string, cb: T): () => void {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
      this.streams.add(key);
      this.send('SUBSCRIBE', [key]);
    }
    set.add(cb);
    return () => {
      const s = map.get(key);
      if (!s) return;
      s.delete(cb);
      if (s.size === 0) {
        map.delete(key);
        this.streams.delete(key);
        this.send('UNSUBSCRIBE', [key]);
        this.demoState.delete(key);
      }
    };
  }

  private send(method: string, params: string[]) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ method, params, id: this.reqId++ }));
    }
  }

  private connect() {
    if (this.mode !== 'live') return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const url = WS_HOSTS[this.wsHostIdx % WS_HOSTS.length];
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    const openTimer = setTimeout(() => ws.readyState !== WebSocket.OPEN && ws.close(), 8000);
    ws.onopen = () => {
      clearTimeout(openTimer);
      this.failures = 0;
      if (this.streams.size) this.send('SUBSCRIBE', [...this.streams]);
    };
    ws.onmessage = (ev) => this.onMessage(ev.data as string);
    ws.onclose = () => {
      clearTimeout(openTimer);
      if (this.ws === ws) this.ws = null;
      this.failures++;
      this.wsHostIdx++;
      if (this.failures >= 4 && this.mode === 'live') {
        console.warn('Realtime stream unreachable, switching to demo feed');
        this.setMode('demo');
        return;
      }
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null || this.mode !== 'live') return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, Math.min(1000 * 2 ** this.failures, 15000));
  }

  private onMessage(data: string) {
    let msg: any;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg.stream || !msg.data) return;
    const d = msg.data;
    if (d.e === 'kline') {
      const k = d.k;
      const bar: Bar = { time: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v };
      this.barListeners.get(msg.stream)?.forEach((cb) => cb(bar, !!k.x));
    } else if (d.e === '24hrTicker') {
      const t: Ticker = {
        symbol: d.s, last: +d.c, change: +d.p, changePct: +d.P, high: +d.h, low: +d.l, volume: +d.v, quoteVolume: +d.q,
      };
      this.tickerListeners.get(msg.stream)?.forEach((cb) => cb(t));
    }
  }

  /* ---------- demo realtime ---------- */

  private startDemoTimer() {
    if (this.demoTimer !== null) return;
    this.demoTimer = window.setInterval(() => this.demoTick(), 1000);
  }
  private stopDemoTimer() {
    if (this.demoTimer !== null) clearInterval(this.demoTimer);
    this.demoTimer = null;
  }

  private demoTick() {
    const now = Date.now();
    for (const [key, set] of this.barListeners) {
      const [sym, rest] = key.split('@kline_');
      const symbol = sym.toUpperCase();
      const step = intervalMs(rest);
      let bar = this.demoState.get(key);
      const t0 = Math.floor(now / step) * step;
      if (!bar) {
        const hist = demoBars(symbol, rest, 1, now);
        bar = { ...hist[0] };
      }
      let closed = false;
      if (bar.time < t0) {
        closed = true;
        set.forEach((cb) => cb({ ...bar! }, true));
        bar = { time: t0, open: bar.close, high: bar.close, low: bar.close, close: bar.close, volume: 0 };
      }
      const c = bar.close * (1 + (Math.random() - 0.5) * 0.0015);
      bar.close = c;
      bar.high = Math.max(bar.high, c);
      bar.low = Math.min(bar.low, c);
      bar.volume += Math.random() * 5;
      this.demoState.set(key, bar);
      if (!closed || true) set.forEach((cb) => cb({ ...bar! }, false));
    }
    for (const [key, set] of this.tickerListeners) {
      const symbol = key.split('@')[0].toUpperCase();
      const base = demoTickers().find((t) => t.symbol === symbol);
      if (!base) continue;
      const kb = [...this.demoState.entries()].find(([k]) => k.startsWith(symbol.toLowerCase() + '@'));
      const last = kb ? kb[1].close : base.last * (1 + (Math.random() - 0.5) * 0.001);
      set.forEach((cb) => cb({ ...base, last, change: last - base.last / (1 + base.changePct / 100), changePct: base.changePct }));
    }
  }
}

function demoTickers(): Ticker[] {
  return Object.keys(DEMO_BASE).map((symbol) => {
    const bars = demoBars(symbol, '1h', 25);
    const first = bars[0].open;
    const last = bars[bars.length - 1].close;
    return {
      symbol,
      last,
      change: last - first,
      changePct: ((last - first) / first) * 100,
      high: Math.max(...bars.map((b) => b.high)),
      low: Math.min(...bars.map((b) => b.low)),
      volume: bars.reduce((a, b) => a + b.volume, 0),
      quoteVolume: bars.reduce((a, b) => a + b.volume * b.close, 0),
    };
  });
}
