import type { Bar, Ticker } from '../types';
import { fetchJson, ReconnectingSocket, splitPair, type BarListener, type Exchange, type TickerListener } from './exchange';

const REST = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api1.binance.com'];
const WS = ['wss://data-stream.binance.vision/stream', 'wss://stream.binance.com:9443/stream'];

type RawKline = [number, string, string, string, string, string, ...unknown[]];

const INTERVAL_MAP: Record<string, string> = {
  '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
  '1h': '1h', '2h': '2h', '4h': '4h', '6h': '6h', '12h': '12h',
  '1d': '1d', '1w': '1w', '1M': '1M',
};

export class BinanceExchange implements Exchange {
  readonly id = 'BINANCE' as const;
  readonly name = 'Binance';
  onStateChange: (() => void) | null = null;

  private reqId = 1;
  private barCbs = new Map<string, Set<BarListener>>();
  private tickCbs = new Map<string, Set<TickerListener>>();
  private sock = new ReconnectingSocket(WS, {
    onMessage: (d) => this.onMessage(d),
    onStateChange: () => this.onStateChange?.(),
  });

  supports(interval: string) {
    return interval in INTERVAL_MAP;
  }

  connected() {
    return this.sock.isOpen();
  }

  async history(sym: string, interval: string, limit: number, endTime?: number, onQuick?: (bars: Bar[]) => void, onMore?: (bars: Bar[]) => void): Promise<Bar[]> {
    const iv = INTERVAL_MAP[interval] ?? '1h';
    const toBars = (raw: RawKline[]): Bar[] =>
      raw.map((k) => ({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
    // Finite limit (agent scanner, day-change): a single request, exactly like before.
    if (limit !== Infinity) {
      const q = `/api/v3/klines?symbol=${sym}&interval=${iv}&limit=${Math.min(limit, 1000)}` + (endTime ? `&endTime=${endTime}` : '');
      const raw = await fetchJson<RawKline[]>(REST, q);
      return toBars(raw);
    }
    // Full history: 1000-candle fast page first, then 1000-candle pages backward.
    // Every later page is handed to `onMore` so the chart grows while it loads.
    const all: Bar[] = [];
    let cursor: number | undefined = endTime; // ms; undefined → newest window
    let pages = 0;
    const MAX_PAGES = 30; // ~30k candles cap
    while (pages < MAX_PAGES) {
      pages++;
      // fast first page (1000) so the chart appears immediately, then 1000-candle pages
      const pageSize = 1000;
      const q = `/api/v3/klines?symbol=${sym}&interval=${iv}&limit=${pageSize}` + (cursor ? `&endTime=${cursor}` : '');
      const raw = await fetchJson<RawKline[]>(REST, q);
      if (!raw.length) break;
      const bars = toBars(raw);
      all.push(...bars);
      if (pages === 1) {
        if (onQuick && bars.length) onQuick([...bars]);
      } else if (onMore && bars.length) {
        onMore([...bars]);
      }
      if (raw.length < 1000) break; // the source is exhausted
      cursor = bars[0].time - 1; // ascending order → bars[0] is this page's oldest candle
    }
    all.sort((a, b) => a.time - b.time);
    return all;
  }

  async tickers(): Promise<Ticker[]> {
    const raw = await fetchJson<any[]>(REST, '/api/v3/ticker/24hr', 15000);
    return raw
      .filter((t) => +t.quoteVolume > 0 && splitPair(t.symbol).quote)
      .map((t) => ({
        symbol: t.symbol, last: +t.lastPrice, change: +t.priceChange, changePct: +t.priceChangePercent,
        high: +t.highPrice, low: +t.lowPrice, volume: +t.volume, quoteVolume: +t.quoteVolume,
      }));
  }

  async price(sym: string): Promise<number> {
    const d = await fetchJson<{ price: string }>(REST, '/api/v3/ticker/price?symbol=' + sym, 5000);
    return +d.price;
  }

  subscribeBars(sym: string, interval: string, cb: BarListener): () => void {
    const stream = `${sym.toLowerCase()}@kline_${INTERVAL_MAP[interval] ?? '1h'}`;
    return this.addSub(this.barCbs, stream, cb);
  }

  subscribeTicker(sym: string, cb: TickerListener): () => void {
    return this.addSub(this.tickCbs, `${sym.toLowerCase()}@ticker`, cb);
  }

  private addSub<T>(map: Map<string, Set<T>>, stream: string, cb: T): () => void {
    let set = map.get(stream);
    const payload = JSON.stringify({ method: 'SUBSCRIBE', params: [stream], id: this.reqId++ });
    if (!set) {
      set = new Set();
      map.set(stream, set);
      this.sock.send(payload);
      (set as any).__payload = payload;
    }
    set.add(cb);
    return () => {
      const s = map.get(stream);
      if (!s) return;
      s.delete(cb);
      if (!s.size) {
        map.delete(stream);
        this.sock.forget((s as any).__payload, JSON.stringify({ method: 'UNSUBSCRIBE', params: [stream], id: this.reqId++ }));
      }
    };
  }

  private onMessage(data: string) {
    let m: any;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (!m.stream || !m.data) return;
    const d = m.data;
    if (d.e === 'kline') {
      const k = d.k;
      const bar: Bar = { time: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v };
      this.barCbs.get(m.stream)?.forEach((cb) => cb(bar, !!k.x));
    } else if (d.e === '24hrTicker') {
      const t: Ticker = { symbol: d.s, last: +d.c, change: +d.p, changePct: +d.P, high: +d.h, low: +d.l, volume: +d.v, quoteVolume: +d.q };
      this.tickCbs.get(m.stream)?.forEach((cb) => cb(t));
    }
  }
}
