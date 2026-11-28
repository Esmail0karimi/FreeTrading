import type { Bar } from '../types';

export type Series = (number | null)[];

export function sma(src: number[], len: number): Series {
  const out: Series = new Array(src.length).fill(null);
  let sum = 0;
  for (let i = 0; i < src.length; i++) {
    sum += src[i];
    if (i >= len) sum -= src[i - len];
    if (i >= len - 1) out[i] = sum / len;
  }
  return out;
}

export function ema(src: number[], len: number): Series {
  const out: Series = new Array(src.length).fill(null);
  const k = 2 / (len + 1);
  let prev: number | null = null;
  let seed = 0;
  for (let i = 0; i < src.length; i++) {
    if (prev === null) {
      seed += src[i];
      if (i === len - 1) {
        prev = seed / len;
        out[i] = prev;
      }
    } else {
      prev = src[i] * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

/** Wilder's smoothing (RMA) */
export function rma(src: number[], len: number): Series {
  const out: Series = new Array(src.length).fill(null);
  let prev: number | null = null;
  let seed = 0;
  for (let i = 0; i < src.length; i++) {
    if (prev === null) {
      seed += src[i];
      if (i === len - 1) {
        prev = seed / len;
        out[i] = prev;
      }
    } else {
      prev = (prev * (len - 1) + src[i]) / len;
      out[i] = prev;
    }
  }
  return out;
}

export function stdev(src: number[], len: number): Series {
  const out: Series = new Array(src.length).fill(null);
  for (let i = len - 1; i < src.length; i++) {
    let m = 0;
    for (let j = i - len + 1; j <= i; j++) m += src[j];
    m /= len;
    let v = 0;
    for (let j = i - len + 1; j <= i; j++) v += (src[j] - m) ** 2;
    out[i] = Math.sqrt(v / len);
  }
  return out;
}

export function rsi(src: number[], len: number): Series {
  const gains: number[] = [0];
  const losses: number[] = [0];
  for (let i = 1; i < src.length; i++) {
    const d = src[i] - src[i - 1];
    gains.push(Math.max(d, 0));
    losses.push(Math.max(-d, 0));
  }
  const g = rma(gains.slice(1), len);
  const l = rma(losses.slice(1), len);
  const out: Series = [null];
  for (let i = 0; i < g.length; i++) {
    const gv = g[i];
    const lv = l[i];
    if (gv === null || lv === null) out.push(null);
    else out.push(lv === 0 ? 100 : gv === 0 ? 0 : 100 - 100 / (1 + gv / lv));
  }
  return out;
}

export function macd(src: number[], fast: number, slow: number, signal: number) {
  const f = ema(src, fast);
  const s = ema(src, slow);
  const line: Series = src.map((_, i) => (f[i] !== null && s[i] !== null ? (f[i] as number) - (s[i] as number) : null));
  const start = line.findIndex((v) => v !== null);
  const sig: Series = new Array(src.length).fill(null);
  if (start >= 0) {
    const e = ema(line.slice(start) as number[], signal);
    e.forEach((v, i) => (sig[start + i] = v));
  }
  const hist: Series = line.map((v, i) => (v !== null && sig[i] !== null ? v - (sig[i] as number) : null));
  return { line, signal: sig, hist };
}

export function bollinger(src: number[], len: number, mult: number) {
  const mid = sma(src, len);
  const sd = stdev(src, len);
  const upper: Series = mid.map((m, i) => (m !== null && sd[i] !== null ? m + mult * (sd[i] as number) : null));
  const lower: Series = mid.map((m, i) => (m !== null && sd[i] !== null ? m - mult * (sd[i] as number) : null));
  return { mid, upper, lower };
}

export function vwap(bars: Bar[]): Series {
  const out: Series = [];
  let pv = 0;
  let vv = 0;
  let day = -1;
  for (const b of bars) {
    const d = Math.floor(b.time / 86_400_000);
    if (d !== day) {
      day = d;
      pv = 0;
      vv = 0;
    }
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * b.volume;
    vv += b.volume;
    out.push(vv ? pv / vv : tp);
  }
  return out;
}

export function stoch(bars: Bar[], kLen: number, kSmooth: number, dLen: number) {
  const raw: number[] = bars.map((_, i) => {
    if (i < kLen - 1) return NaN;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kLen + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].high);
      ll = Math.min(ll, bars[j].low);
    }
    return hh === ll ? 50 : ((bars[i].close - ll) / (hh - ll)) * 100;
  });
  const start = kLen - 1;
  const k: Series = new Array(bars.length).fill(null);
  const d: Series = new Array(bars.length).fill(null);
  if (bars.length > start) {
    const ks = sma(raw.slice(start), kSmooth);
    ks.forEach((v, i) => (k[start + i] = v));
    const ks2 = ks.filter((v) => v !== null) as number[];
    const off = start + ks.findIndex((v) => v !== null);
    sma(ks2, dLen).forEach((v, i) => (d[off + i] = v));
  }
  return { k, d };
}

export function atr(bars: Bar[], len: number): Series {
  const tr = bars.map((b, i) =>
    i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)),
  );
  return rma(tr, len);
}

export function heikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = i === 0 ? (b.open + b.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    out.push({ time: b.time, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close), volume: b.volume });
  }
  return out;
}

/* ------------------------------------------------------------------ indicator registry */

export interface PlotDef {
  name: string;
  color: string;
  kind: 'line' | 'histogram' | 'band';
  width?: number;
}

export interface IndicatorDef {
  id: string;
  name: string;
  short: string;
  overlay: boolean;
  params: { key: string; label: string; def: number; min?: number; max?: number; step?: number }[];
  plots: PlotDef[];
  levels?: { value: number; color: string }[];
  range?: [number, number];
  compute(bars: Bar[], p: Record<string, number>): Series[];
}

const closeOf = (bars: Bar[]) => bars.map((b) => b.close);

export const INDICATORS: IndicatorDef[] = [
  {
    id: 'sma', name: 'Moving Average', short: 'MA', overlay: true,
    params: [{ key: 'length', label: 'Length', def: 20, min: 1, max: 500 }],
    plots: [{ name: 'MA', color: '#2962ff', kind: 'line' }],
    compute: (b, p) => [sma(closeOf(b), p.length)],
  },
  {
    id: 'ema', name: 'Moving Average Exponential', short: 'EMA', overlay: true,
    params: [{ key: 'length', label: 'Length', def: 50, min: 1, max: 500 }],
    plots: [{ name: 'EMA', color: '#ff9800', kind: 'line' }],
    compute: (b, p) => [ema(closeOf(b), p.length)],
  },
  {
    id: 'bb', name: 'Bollinger Bands', short: 'BB', overlay: true,
    params: [
      { key: 'length', label: 'Length', def: 20, min: 1, max: 500 },
      { key: 'mult', label: 'StdDev', def: 2, min: 0.1, max: 10, step: 0.1 },
    ],
    plots: [
      { name: 'Basis', color: '#f23645', kind: 'line' },
      { name: 'Upper', color: '#2962ff', kind: 'band' },
      { name: 'Lower', color: '#2962ff', kind: 'band' },
    ],
    compute: (b, p) => {
      const r = bollinger(closeOf(b), p.length, p.mult);
      return [r.mid, r.upper, r.lower];
    },
  },
  {
    id: 'vwap', name: 'VWAP', short: 'VWAP', overlay: true, params: [],
    plots: [{ name: 'VWAP', color: '#9c27b0', kind: 'line', width: 1.5 }],
    compute: (b) => [vwap(b)],
  },
  {
    id: 'rsi', name: 'Relative Strength Index', short: 'RSI', overlay: false,
    params: [{ key: 'length', label: 'Length', def: 14, min: 1, max: 200 }],
    plots: [{ name: 'RSI', color: '#7e57c2', kind: 'line' }],
    levels: [{ value: 70, color: '#787b86' }, { value: 30, color: '#787b86' }],
    range: [0, 100],
    compute: (b, p) => [rsi(closeOf(b), p.length)],
  },
  {
    id: 'macd', name: 'MACD', short: 'MACD', overlay: false,
    params: [
      { key: 'fast', label: 'Fast', def: 12, min: 1, max: 200 },
      { key: 'slow', label: 'Slow', def: 26, min: 1, max: 200 },
      { key: 'signal', label: 'Signal', def: 9, min: 1, max: 200 },
    ],
    plots: [
      { name: 'Histogram', color: '#26a69a', kind: 'histogram' },
      { name: 'MACD', color: '#2962ff', kind: 'line' },
      { name: 'Signal', color: '#ff6d00', kind: 'line' },
    ],
    levels: [{ value: 0, color: '#787b86' }],
    compute: (b, p) => {
      const r = macd(closeOf(b), p.fast, p.slow, p.signal);
      return [r.hist, r.line, r.signal];
    },
  },
  {
    id: 'stoch', name: 'Stochastic', short: 'Stoch', overlay: false,
    params: [
      { key: 'k', label: '%K Length', def: 14, min: 1, max: 200 },
      { key: 'smooth', label: '%K Smoothing', def: 1, min: 1, max: 50 },
      { key: 'd', label: '%D Smoothing', def: 3, min: 1, max: 50 },
    ],
    plots: [
      { name: '%K', color: '#2962ff', kind: 'line' },
      { name: '%D', color: '#ff6d00', kind: 'line' },
    ],
    levels: [{ value: 80, color: '#787b86' }, { value: 20, color: '#787b86' }],
    range: [0, 100],
    compute: (b, p) => {
      const r = stoch(b, p.k, p.smooth, p.d);
      return [r.k, r.d];
    },
  },
  {
    id: 'atr', name: 'Average True Range', short: 'ATR', overlay: false,
    params: [{ key: 'length', label: 'Length', def: 14, min: 1, max: 200 }],
    plots: [{ name: 'ATR', color: '#b71c1c', kind: 'line' }],
    compute: (b, p) => [atr(b, p.length)],
  },
];

export function indicatorDef(id: string): IndicatorDef | undefined {
  return INDICATORS.find((d) => d.id === id);
}
