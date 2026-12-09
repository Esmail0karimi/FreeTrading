import type { Bar, Ticker } from '../types';

export type ExchangeId = 'BINANCE' | 'OKX' | 'ARCUS';

export interface SymbolRef {
  ex: ExchangeId;
  sym: string;
}

/** Canonical id: "BINANCE:BTCUSDT" / "OKX:BTC-USDT" */
export function symId(ex: ExchangeId, sym: string): string {
  return `${ex}:${sym}`;
}

export function parseSym(id: string): SymbolRef {
  const i = id.indexOf(':');
  if (i < 0) return { ex: 'BINANCE', sym: id.toUpperCase() };
  const ex = id.slice(0, i).toUpperCase();
  return { ex: ex === 'OKX' ? 'OKX' : ex === 'ARCUS' ? 'ARCUS' : 'BINANCE', sym: id.slice(i + 1).toUpperCase() };
}

const QUOTES = ['USDT', 'FDUSD', 'USDC', 'TUSD', 'BUSD', 'USD', 'BTC', 'ETH', 'BNB', 'SOL', 'TRY', 'EUR', 'BRL', 'DAI'];

/** Split a raw exchange symbol into base/quote. Handles both BTCUSDT and BTC-USDT. */
export function splitPair(sym: string): { base: string; quote: string } {
  if (sym.includes('-')) {
    const [base, ...rest] = sym.split('-');
    return { base, quote: rest.join('-') };
  }
  for (const q of QUOTES) if (sym.endsWith(q) && sym.length > q.length) return { base: sym.slice(0, -q.length), quote: q };
  return { base: sym, quote: '' };
}

export function pairLabel(id: string): { base: string; quote: string; ex: ExchangeId } {
  const { ex, sym } = parseSym(id);
  return { ...splitPair(sym), ex };
}

export interface BarListener {
  (bar: Bar, closed: boolean): void;
}
export interface TickerListener {
  (t: Ticker): void;
}

export interface Exchange {
  readonly id: ExchangeId;
  readonly name: string;
  /** Interval values this exchange supports (subset of INTERVALS) */
  supports(interval: string): boolean;
  /** Optional fast phase: a recent window of bars before the full history is ready. */
  history(sym: string, interval: string, limit: number, endTime?: number, onQuick?: (bars: Bar[]) => void, onMore?: (bars: Bar[]) => void): Promise<Bar[]>;
  tickers(): Promise<Ticker[]>;
  /** Single current price via REST (port 443) — used as a live fallback when the WebSocket is blocked. */
  price(sym: string): Promise<number>;
  subscribeBars(sym: string, interval: string, cb: BarListener): () => void;
  subscribeTicker(sym: string, cb: TickerListener): () => void;
  /** connection state for the status badge */
  connected(): boolean;
  onStateChange: (() => void) | null;
}

export async function fetchJson<T>(hosts: string[], path: string, timeoutMs = 10000): Promise<T> {
  let lastErr: unknown;
  for (const host of hosts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(host + path, { signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as T;
      const i = hosts.indexOf(host);
      if (i > 0) hosts.unshift(...hosts.splice(i, 1));
      return j;
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

/** Shared reconnecting websocket with subscription replay. */
export class ReconnectingSocket {
  private ws: WebSocket | null = null;
  private hostIdx = 0;
  private failures = 0;
  private timer: number | null = null;
  private pingTimer: number | null = null;
  private queue: string[] = [];
  private subs = new Set<string>(); // JSON payloads to replay

  constructor(
    private hosts: string[],
    private opts: {
      onMessage: (data: string) => void;
      onOpen?: () => void;
      onStateChange?: () => void;
      ping?: () => string | null;
      pingMs?: number;
    },
  ) {}

  isOpen() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  failedHard() {
    return this.failures >= 5;
  }

  send(payload: string, remember = true) {
    if (remember) this.subs.add(payload);
    if (this.isOpen()) this.ws!.send(payload);
    else {
      this.queue.push(payload);
      this.connect();
    }
  }

  forget(payload: string, unsubPayload?: string) {
    this.subs.delete(payload);
    if (unsubPayload && this.isOpen()) this.ws!.send(unsubPayload);
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.hosts[this.hostIdx % this.hosts.length]);
    } catch {
      this.schedule();
      return;
    }
    this.ws = ws;
    const t = setTimeout(() => ws.readyState !== WebSocket.OPEN && ws.close(), 9000);
    ws.onopen = () => {
      clearTimeout(t);
      this.failures = 0;
      this.opts.onStateChange?.();
      this.opts.onOpen?.();
      for (const s of this.subs) ws.send(s);
      this.queue.forEach((q) => ws.send(q));
      this.queue = [];
      if (this.opts.ping) {
        this.pingTimer = window.setInterval(() => {
          const p = this.opts.ping!();
          if (p && this.isOpen()) this.ws!.send(p);
        }, this.opts.pingMs ?? 25000);
      }
    };
    ws.onmessage = (e) => this.opts.onMessage(e.data as string);
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      clearTimeout(t);
      if (this.pingTimer !== null) clearInterval(this.pingTimer);
      this.pingTimer = null;
      if (this.ws === ws) this.ws = null;
      this.failures++;
      this.hostIdx++;
      this.opts.onStateChange?.();
      this.schedule();
    };
  }

  close() {
    this.subs.clear();
    this.queue = [];
    this.ws?.close();
    this.ws = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule() {
    if (this.timer !== null || this.subs.size === 0) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.connect();
    }, Math.min(1000 * 2 ** Math.min(this.failures, 4), 20000));
  }
}
