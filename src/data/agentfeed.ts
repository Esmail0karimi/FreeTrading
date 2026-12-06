/* Candle source + symbol universe for the Agent scanner, adapted to FreeTrading's exchanges (BINANCE / OKX / ARCUS). */
import type { Bar } from '../types';
import type { MarketFeed } from './feed';
import { pairLabel } from './exchange';
import { externalCandles, type QCandle } from './qy';

export type AgSym = { symbol: string; base: string; ex: string; market: string };

const EX_LABEL: Record<string, string> = { BINANCE: 'Binance', OKX: 'OKX', ARCUS: 'Arcus' };

/** Major coins that are always part of the scanner universe (BINANCE / USDT, the deepest free liquidity). */
export const MAJORS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'TRX', 'DOT', 'LTC', 'TON', 'SUI', 'NEAR', 'APT', 'ARB', 'OP', 'INJ', 'TIA', 'ATOM', 'FIL', 'UNI', 'XLM', 'PEPE', 'WIF', 'ENA', 'JUP', 'SEI', 'HYPE'];

/** Watchlist items + the major list, de-duplicated by base (the exchange the user has is preferred). */
export function buildUniverse(watchlistIds: string[]): AgSym[] {
  const seen = new Map<string, AgSym>();
  const push = (id: string) => {
    const { base, ex } = pairLabel(id);
    if (!/^[A-Z0-9]{2,12}$/.test(base) || seen.has(base)) return;
    seen.set(base, { symbol: id, base, ex: EX_LABEL[ex] || ex, market: 'Crypto' });
  };
  watchlistIds.forEach(push);
  MAJORS.forEach((b) => {
    if (!seen.has(b)) seen.set(b, { symbol: 'BINANCE:' + b + 'USDT', base: b, ex: 'Binance', market: 'Crypto' });
  });
  return Array.from(seen.values());
}

const TF_LIMIT: Record<string, number> = { '1d': 400, '4h': 400, '1h': 400, '15m': 400, '5m': 400, '1m': 400 };

const toQC = (bars: Bar[]): QCandle[] =>
  bars
    .map((b) => ({ time: Math.floor(b.time / 1000), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }))
    .filter((c) => c.time > 0 && [c.open, c.high, c.low, c.close].every(Number.isFinite))
    .sort((a, b) => a.time - b.time)
    .filter((c, i, arr) => !i || c.time > arr[i - 1].time);

/** Candles for the symbol's own exchange; when that exchange has no data, fall back to the public sources (Yahoo / Binance / Bybit / OKX / Coinbase / Gate). */
export async function agentCandles(feed: MarketFeed, symbol: string, tf: string, signal: AbortSignal): Promise<QCandle[]> {
  const rows = await feed.history(symbol, tf, TF_LIMIT[tf] ?? 400);
  if (rows.length > 1) return toQC(rows);
  if (signal.aborted) throw new DOMException('aborted', 'AbortError');
  const { base } = pairLabel(symbol);
  const ext = await externalCandles(base, tf, signal, false);
  if (ext.rows.length > 1) return ext.rows;
  throw new Error('no candles');
}
