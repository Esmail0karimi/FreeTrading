import type { Bar } from '../types';

export type Series = (number | null)[];

/* ------------------------------------------------------------------ math */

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

export function wma(src: number[], len: number): Series {
  const out: Series = new Array(src.length).fill(null);
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < src.length; i++) {
    let s = 0;
    for (let j = 0; j < len; j++) s += src[i - j] * (len - j);
    out[i] = s / denom;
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
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < src.length; i++) {
    const d = src[i] - src[i - 1];
    gains.push(Math.max(d, 0));
    losses.push(Math.max(-d, 0));
  }
  const g = rma(gains, len);
  const l = rma(losses, len);
  const out: Series = [null];
  for (let i = 0; i < g.length; i++) {
    const gv = g[i];
    const lv = l[i];
    if (gv === null || lv === null) out.push(null);
    else out.push(lv === 0 ? 100 : gv === 0 ? 0 : 100 - 100 / (1 + gv / lv));
  }
  return out.slice(0, src.length);
}

export function macd(src: number[], fast: number, slow: number, signal: number) {
  const f = ema(src, fast);
  const s = ema(src, slow);
  const line: Series = src.map((_, i) => (f[i] !== null && s[i] !== null ? (f[i] as number) - (s[i] as number) : null));
  const start = line.findIndex((v) => v !== null);
  const sig: Series = new Array(src.length).fill(null);
  if (start >= 0) ema(line.slice(start) as number[], signal).forEach((v, i) => (sig[start + i] = v));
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
  const k: Series = new Array(bars.length).fill(null);
  const d: Series = new Array(bars.length).fill(null);
  const start = kLen - 1;
  if (bars.length <= start) return { k, d };
  const raw: number[] = [];
  for (let i = start; i < bars.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kLen + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].high);
      ll = Math.min(ll, bars[j].low);
    }
    raw.push(hh === ll ? 50 : ((bars[i].close - ll) / (hh - ll)) * 100);
  }
  const ks = sma(raw, kSmooth);
  ks.forEach((v, i) => (k[start + i] = v));
  const off = ks.findIndex((v) => v !== null);
  if (off >= 0) sma(ks.slice(off) as number[], dLen).forEach((v, i) => (d[start + off + i] = v));
  return { k, d };
}

export function atr(bars: Bar[], len: number): Series {
  const tr = bars.map((b, i) =>
    i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)),
  );
  return rma(tr, len);
}

export function cci(bars: Bar[], len: number): Series {
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const m = sma(tp, len);
  return tp.map((v, i) => {
    if (m[i] === null) return null;
    let md = 0;
    for (let j = i - len + 1; j <= i; j++) md += Math.abs(tp[j] - (m[i] as number));
    md /= len;
    return md === 0 ? 0 : (v - (m[i] as number)) / (0.015 * md);
  });
}

export function williamsR(bars: Bar[], len: number): Series {
  return bars.map((b, i) => {
    if (i < len - 1) return null;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - len + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].high);
      ll = Math.min(ll, bars[j].low);
    }
    return hh === ll ? -50 : ((hh - b.close) / (hh - ll)) * -100;
  });
}

export function obv(bars: Bar[]): Series {
  let v = 0;
  return bars.map((b, i) => {
    if (i > 0) v += b.close > bars[i - 1].close ? b.volume : b.close < bars[i - 1].close ? -b.volume : 0;
    return v;
  });
}

export function donchian(bars: Bar[], len: number) {
  const upper: Series = [];
  const lower: Series = [];
  const basis: Series = [];
  bars.forEach((_, i) => {
    if (i < len - 1) {
      upper.push(null);
      lower.push(null);
      basis.push(null);
      return;
    }
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - len + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].high);
      ll = Math.min(ll, bars[j].low);
    }
    upper.push(hh);
    lower.push(ll);
    basis.push((hh + ll) / 2);
  });
  return { upper, lower, basis };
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

/* ------------------------------------------------------------------ sources */

export type Source = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4';
export const SOURCES: Source[] = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'];

export function sourceOf(bars: Bar[], s: string | number | undefined): number[] {
  switch (s) {
    case 'open': return bars.map((b) => b.open);
    case 'high': return bars.map((b) => b.high);
    case 'low': return bars.map((b) => b.low);
    case 'hl2': return bars.map((b) => (b.high + b.low) / 2);
    case 'hlc3': return bars.map((b) => (b.high + b.low + b.close) / 3);
    case 'ohlc4': return bars.map((b) => (b.open + b.high + b.low + b.close) / 4);
    default: return bars.map((b) => b.close);
  }
}

/* ------------------------------------------------------------------ registry */

export type PlotType = 'line' | 'step' | 'area' | 'histogram' | 'columns' | 'circles' | 'cross';
export type LineStyle = 'solid' | 'dashed' | 'dotted';
export type ParamValue = number | string;

export interface PlotDef {
  name: string;
  color: string;
  /** negative color for histograms */
  color2?: string;
  kind: 'line' | 'histogram';
  width?: number;
  type?: PlotType;
}

export interface ParamDef {
  key: string;
  label: string;
  def: ParamValue;
  type?: 'number' | 'source';
  min?: number;
  max?: number;
  step?: number;
}

export interface LevelDef {
  value: number;
  color: string;
  name?: string;
}

export interface FillDef {
  /** fill between two plots (indexes) or two levels (indexes) */
  between: 'plots' | 'levels';
  a: number;
  b: number;
  color: string;
  opacity: number;
}

export interface IndicatorDef {
  id: string;
  name: string;
  short: string;
  overlay: boolean;
  params: ParamDef[];
  plots: PlotDef[];
  levels?: LevelDef[];
  fill?: FillDef;
  compute(bars: Bar[], p: Record<string, ParamValue>): Series[];
}

const n = (v: ParamValue) => (typeof v === 'number' ? v : parseFloat(v) || 0);
const src = (def: ParamValue = 'close'): ParamDef => ({ key: 'source', label: 'Source', def, type: 'source' });
const len = (def: number, label = 'Length'): ParamDef => ({ key: 'length', label, def, min: 1, max: 1000 });

export const INDICATORS: IndicatorDef[] = [
  {
    id: 'sma', name: 'Moving Average', short: 'MA', overlay: true,
    params: [len(20), src()],
    plots: [{ name: 'MA', color: '#2962ff', kind: 'line' }],
    compute: (b, p) => [sma(sourceOf(b, p.source), n(p.length))],
  },
  {
    id: 'ema', name: 'Moving Average Exponential', short: 'EMA', overlay: true,
    params: [len(50), src()],
    plots: [{ name: 'EMA', color: '#ff9800', kind: 'line' }],
    compute: (b, p) => [ema(sourceOf(b, p.source), n(p.length))],
  },
  {
    id: 'wma', name: 'Moving Average Weighted', short: 'WMA', overlay: true,
    params: [len(20), src()],
    plots: [{ name: 'WMA', color: '#e91e63', kind: 'line' }],
    compute: (b, p) => [wma(sourceOf(b, p.source), n(p.length))],
  },
  {
    id: 'bb', name: 'Bollinger Bands', short: 'BB', overlay: true,
    params: [len(20), src(), { key: 'mult', label: 'StdDev', def: 2, min: 0.1, max: 10, step: 0.1 }],
    plots: [
      { name: 'Basis', color: '#f23645', kind: 'line' },
      { name: 'Upper', color: '#2962ff', kind: 'line' },
      { name: 'Lower', color: '#2962ff', kind: 'line' },
    ],
    fill: { between: 'plots', a: 1, b: 2, color: '#2962ff', opacity: 0.06 },
    compute: (b, p) => {
      const r = bollinger(sourceOf(b, p.source), n(p.length), n(p.mult));
      return [r.mid, r.upper, r.lower];
    },
  },
  {
    id: 'donchian', name: 'Donchian Channels', short: 'DC', overlay: true,
    params: [len(20)],
    plots: [
      { name: 'Upper', color: '#2962ff', kind: 'line' },
      { name: 'Lower', color: '#2962ff', kind: 'line' },
      { name: 'Basis', color: '#ff6d00', kind: 'line' },
    ],
    fill: { between: 'plots', a: 0, b: 1, color: '#2962ff', opacity: 0.05 },
    compute: (b, p) => {
      const r = donchian(b, n(p.length));
      return [r.upper, r.lower, r.basis];
    },
  },
  {
    id: 'vwap', name: 'VWAP', short: 'VWAP', overlay: true, params: [],
    plots: [{ name: 'VWAP', color: '#9c27b0', kind: 'line', width: 1.5 }],
    compute: (b) => [vwap(b)],
  },
  {
    id: 'rsi', name: 'Relative Strength Index', short: 'RSI', overlay: false,
    params: [len(14), src()],
    plots: [{ name: 'RSI', color: '#7e57c2', kind: 'line' }],
    levels: [{ value: 70, color: '#787b86', name: 'Upper' }, { value: 50, color: '#787b86', name: 'Middle' }, { value: 30, color: '#787b86', name: 'Lower' }],
    fill: { between: 'levels', a: 0, b: 2, color: '#7e57c2', opacity: 0.08 },
    compute: (b, p) => [rsi(sourceOf(b, p.source), n(p.length))],
  },
  {
    id: 'macd', name: 'MACD', short: 'MACD', overlay: false,
    params: [
      { key: 'fast', label: 'Fast length', def: 12, min: 1, max: 500 },
      { key: 'slow', label: 'Slow length', def: 26, min: 1, max: 500 },
      src(),
      { key: 'signal', label: 'Signal smoothing', def: 9, min: 1, max: 200 },
    ],
    plots: [
      { name: 'Histogram', color: '#26a69a', color2: '#ff5252', kind: 'histogram' },
      { name: 'MACD', color: '#2962ff', kind: 'line' },
      { name: 'Signal', color: '#ff6d00', kind: 'line' },
    ],
    levels: [{ value: 0, color: '#787b86', name: 'Zero' }],
    compute: (b, p) => {
      const r = macd(sourceOf(b, p.source), n(p.fast), n(p.slow), n(p.signal));
      return [r.hist, r.line, r.signal];
    },
  },
  {
    id: 'stoch', name: 'Stochastic', short: 'Stoch', overlay: false,
    params: [
      { key: 'k', label: '%K Length', def: 14, min: 1, max: 500 },
      { key: 'smooth', label: '%K Smoothing', def: 1, min: 1, max: 50 },
      { key: 'd', label: '%D Smoothing', def: 3, min: 1, max: 50 },
    ],
    plots: [
      { name: '%K', color: '#2962ff', kind: 'line' },
      { name: '%D', color: '#ff6d00', kind: 'line' },
    ],
    levels: [{ value: 80, color: '#787b86', name: 'Upper' }, { value: 50, color: '#787b86', name: 'Middle' }, { value: 20, color: '#787b86', name: 'Lower' }],
    fill: { between: 'levels', a: 0, b: 2, color: '#2196f3', opacity: 0.08 },
    compute: (b, p) => {
      const r = stoch(b, n(p.k), n(p.smooth), n(p.d));
      return [r.k, r.d];
    },
  },
  {
    id: 'cci', name: 'Commodity Channel Index', short: 'CCI', overlay: false,
    params: [len(20)],
    plots: [{ name: 'CCI', color: '#2196f3', kind: 'line' }],
    levels: [{ value: 100, color: '#787b86', name: 'Upper' }, { value: 0, color: '#787b86', name: 'Middle' }, { value: -100, color: '#787b86', name: 'Lower' }],
    fill: { between: 'levels', a: 0, b: 2, color: '#2196f3', opacity: 0.08 },
    compute: (b, p) => [cci(b, n(p.length))],
  },
  {
    id: 'willr', name: 'Williams %R', short: '%R', overlay: false,
    params: [len(14)],
    plots: [{ name: '%R', color: '#7e57c2', kind: 'line' }],
    levels: [{ value: -20, color: '#787b86', name: 'Upper' }, { value: -50, color: '#787b86', name: 'Middle' }, { value: -80, color: '#787b86', name: 'Lower' }],
    fill: { between: 'levels', a: 0, b: 2, color: '#7e57c2', opacity: 0.08 },
    compute: (b, p) => [williamsR(b, n(p.length))],
  },
  {
    id: 'atr', name: 'Average True Range', short: 'ATR', overlay: false,
    params: [len(14)],
    plots: [{ name: 'ATR', color: '#b71c1c', kind: 'line' }],
    compute: (b, p) => [atr(b, n(p.length))],
  },
  {
    id: 'obv', name: 'On Balance Volume', short: 'OBV', overlay: false, params: [],
    plots: [{ name: 'OBV', color: '#2962ff', kind: 'line' }],
    compute: (b) => [obv(b)],
  },
];

export function indicatorDef(id: string): IndicatorDef | undefined {
  return INDICATORS.find((d) => d.id === id);
}
