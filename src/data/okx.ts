import type { Bar, Ticker } from '../types';
import { fetchJson, ReconnectingSocket, type BarListener, type Exchange, type TickerListener } from './exchange';

const REST = ['https://www.okx.com', 'https://aws.okx.com'];
const WS = ['wss://ws.okx.com:8443/ws/v5/business', 'wss://wsaws.okx.com:8443/ws/v5/business'];
const WS_PUB = ['wss://ws.okx.com:8443/ws/v5/public', 'wss://wsaws.okx.com:8443/ws/v5/public'];

/** OKX candle bar codes */
const BAR_MAP: Record<string, string> = {
  '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
  '1h': '1H', '2h': '2H', '4h': '4H', '6h': '6H', '12h': '12H',
  '1d': '1D', '1w': '1W', '1M': '1M',
};

interface OkxResp<T> {
  code: string;
  msg: string;
  data: T;
}

export class OkxExchange implements Exchange {
  readonly id = 'OKX' as const;
  readonly name = 'OKX';
  onStateChange: (() => void) | null = null;

  private barCbs = new Map<string, Set<BarListener>>();
  private tickCbs = new Map<string, Set<TickerListener>>();
  private sockBiz = new ReconnectingSocket(WS, {
    onMessage: (d) => this.onMessage(d),
    onStateChange: () => this.onStateChange?.(),
    ping: () => 'ping',
  });
  private sockPub = new ReconnectingSocket(WS_PUB, {
    onMessage: (d) => this.onMessage(d),
    onStateChange: () => this.onStateChange?.(),
    ping: () => 'ping',
  });

  supports(interval: string) {
    return interval in BAR_MAP;
  }

  connected() {
    return this.sockBiz.isOpen() || this.sockPub.isOpen();
  }

  async history(sym: string, interval: string, limit: number, endTime?: number): Promise<Bar[]> {
    const bar = BAR_MAP[interval] ?? '1H';
    const n = Math.min(limit, endTime ? 100 : 300);
    const base = endTime ? '/api/v5/market/history-candles' : '/api/v5/market/candles';
    const q = `${base}?instId=${sym}&bar=${bar}&limit=${n}` + (endTime ? `&after=${endTime}` : '');
    const r = await fetchJson<OkxResp<string[][]>>(REST, q);
    if (r.code !== '0') throw new Error(r.msg || 'OKX error');
    // OKX returns newest first
    return r.data
      .map((k) => ({ time: +k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }))
      .sort((a, b) => a.time - b.time);
  }

  async tickers(): Promise<Ticker[]> {
    const r = await fetchJson<OkxResp<any[]>>(REST, '/api/v5/market/tickers?instType=SPOT', 15000);
    if (r.code !== '0') throw new Error(r.msg || 'OKX error');
    return r.data
      .filter((t) => +t.volCcy24h > 0)
      .map((t) => {
        const last = +t.last;
        const open = +t.open24h || last;
        return {
          symbol: t.instId, last, change: last - open, changePct: open ? ((last - open) / open) * 100 : 0,
          high: +t.high24h, low: +t.low24h, volume: +t.vol24h, quoteVolume: +t.volCcy24h,
        };
      });
  }

  async price(sym: string): Promise<number> {
    const r = await fetchJson<OkxResp<any[]>>(REST, '/api/v5/market/ticker?instId=' + sym, 5000);
    if (r.code !== '0') throw new Error(r.msg || 'OKX error');
    return +r.data[0].last;
  }

  subscribeBars(sym: string, interval: string, cb: BarListener): () => void {
    const channel = 'candle' + (BAR_MAP[interval] ?? '1H');
    return this.addSub(this.barCbs, channel, sym, cb, this.sockBiz);
  }

  subscribeTicker(sym: string, cb: TickerListener): () => void {
    return this.addSub(this.tickCbs, 'tickers', sym, cb, this.sockPub);
  }

  private addSub<T>(map: Map<string, Set<T>>, channel: string, instId: string, cb: T, sock: ReconnectingSocket): () => void {
    const key = channel + '|' + instId;
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
      const payload = JSON.stringify({ op: 'subscribe', args: [{ channel, instId }] });
      (set as any).__payload = payload;
      sock.send(payload);
    }
    set.add(cb);
    return () => {
      const s = map.get(key);
      if (!s) return;
      s.delete(cb);
      if (!s.size) {
        map.delete(key);
        sock.forget((s as any).__payload, JSON.stringify({ op: 'unsubscribe', args: [{ channel, instId }] }));
      }
    };
  }

  private onMessage(data: string) {
    if (data === 'pong') return;
    let m: any;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (m.event || !m.arg || !m.data) return;
    const { channel, instId } = m.arg;
    if (typeof channel === 'string' && channel.startsWith('candle')) {
      const set = this.barCbs.get(channel + '|' + instId);
      if (!set) return;
      for (const k of m.data as string[][]) {
        const bar: Bar = { time: +k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] };
        const closed = k[8] === '1';
        set.forEach((cb) => cb(bar, closed));
      }
    } else if (channel === 'tickers') {
      const set = this.tickCbs.get('tickers|' + instId);
      if (!set) return;
      for (const t of m.data as any[]) {
        const last = +t.last;
        const open = +t.open24h || last;
        const tk: Ticker = {
          symbol: t.instId, last, change: last - open, changePct: open ? ((last - open) / open) * 100 : 0,
          high: +t.high24h, low: +t.low24h, volume: +t.vol24h, quoteVolume: +t.volCcy24h,
        };
        set.forEach((cb) => cb(tk));
      }
    }
  }
}
