export interface Bar {
  /** bar open time, unix ms */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type ChartType = 'candles' | 'hollow' | 'bars' | 'line' | 'area' | 'heikin';

export interface Ticker {
  symbol: string;
  last: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
  volume: number;
  quoteVolume: number;
}

export const INTERVALS: { value: string; label: string; group: string }[] = [
  { value: '1m', label: '1m', group: 'Minutes' },
  { value: '3m', label: '3m', group: 'Minutes' },
  { value: '5m', label: '5m', group: 'Minutes' },
  { value: '15m', label: '15m', group: 'Minutes' },
  { value: '30m', label: '30m', group: 'Minutes' },
  { value: '1h', label: '1h', group: 'Hours' },
  { value: '2h', label: '2h', group: 'Hours' },
  { value: '4h', label: '4h', group: 'Hours' },
  { value: '6h', label: '6h', group: 'Hours' },
  { value: '12h', label: '12h', group: 'Hours' },
  { value: '1d', label: '1D', group: 'Days' },
  { value: '1w', label: '1W', group: 'Days' },
  { value: '1M', label: '1M', group: 'Days' },
];

export function intervalLabel(v: string): string {
  return INTERVALS.find((i) => i.value === v)?.label ?? v;
}

export function intervalMs(v: string): number {
  const n = parseInt(v, 10) || 1;
  const u = v.replace(/^\d+/, '');
  switch (u) {
    case 'm':
      return n * 60_000;
    case 'h':
      return n * 3_600_000;
    case 'd':
      return n * 86_400_000;
    case 'w':
      return n * 604_800_000;
    case 'M':
      return n * 30 * 86_400_000;
    default:
      return 60_000;
  }
}
