import type { Bar, Ticker } from '../types';
import { BinanceExchange } from './binance';
import { OkxExchange } from './okx';
import { ArcusExchange } from './arcus';
import { parseSym, symId, fetchJson, type BarListener, type Exchange, type ExchangeId, type TickerListener } from './exchange';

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

export type { ExchangeId };

export interface FeedTicker extends Ticker {
  /** canonical id "EX:SYMBOL" */
  id: string;
  ex: ExchangeId;
}

/* ------------------------------------------------------------------ feed */

/**
 * Live-only market feed. When the network is down it returns no data — the UI keeps
 * the last good data and shows a reconnecting state. It never produces fake data,
 * so alerts can never be triggered by prices that were not really traded.
 */
export class MarketFeed {
  onStateChange: () => void = () => {};

  private exchanges: Record<ExchangeId, Exchange> = {
    BINANCE: new BinanceExchange(),
    OKX: new OkxExchange(),
    ARCUS: new ArcusExchange(),
  };

  constructor() {
    for (const ex of Object.values(this.exchanges)) ex.onStateChange = () => this.onStateChange();
  }

  exchange(id: ExchangeId): Exchange {
    return this.exchanges[id];
  }

  exchangeList(): Exchange[] {
    return [this.exchanges.BINANCE, this.exchanges.OKX, this.exchanges.ARCUS];
  }

  supports(id: string, interval: string): boolean {
    return this.exchanges[parseSym(id).ex].supports(interval);
  }

  /* ---------- history ---------- */

  async history(id: string, interval: string, limit = 1000, endTime?: number, onQuick?: (bars: Bar[]) => void, onMore?: (bars: Bar[]) => void): Promise<Bar[]> {
    const { ex, sym } = parseSym(id);
    try {
      return await this.exchanges[ex].history(sym, interval, limit, endTime, onQuick, onMore);
    } catch (e) {
      console.warn(`${ex} history failed`, e);
      return [];
    }
  }

  async tickers(): Promise<FeedTicker[]> {
    const results = await Promise.allSettled(this.exchangeList().map((ex) => ex.tickers().then((ts) => ({ ex: ex.id, ts }))));
    const out: FeedTicker[] = [];
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const t of r.value.ts) out.push({ ...t, ex: r.value.ex, id: symId(r.value.ex, t.symbol) });
    }
    return out;
  }

  /** Current price for a symbol via REST (port 443). Falls back to arcus.xyz when the exchange is unreachable. */
  async price(id: string): Promise<number> {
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
    const { ex, sym } = parseSym(id);
    return this.exchanges[ex].subscribeBars(sym, interval, cb);
  }

  subscribeTicker(id: string, cb: TickerListener): () => void {
    const { ex, sym } = parseSym(id);
    return this.exchanges[ex].subscribeTicker(sym, cb);
  }
}
