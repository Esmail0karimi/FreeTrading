/* Candle type + Yahoo Finance helpers (ported from arcus-alert qfex).
   Yahoo does not allow browser (CORS) requests from every site: try it directly first, then through public relays. */
export type QCandle = { time: number; open: number; high: number; low: number; close: number; volume: number };

export const SPAN: Record<string, number> = {
  '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '1d': 86400, '1w': 604800,
};
const num = (v: any) => Number(v);
const cleanCandles = (rows: QCandle[]) =>
  rows
    .filter((c) => c.time > 0 && [c.open, c.high, c.low, c.close].every(Number.isFinite))
    .sort((a, b) => a.time - b.time)
    .filter((c, i, a) => !i || c.time > a[i - 1].time);
const aggregate = (rows: QCandle[], step: number) => {
  const out: QCandle[] = [];
  for (const c of rows) {
    const t = Math.floor(c.time / step) * step,
      l = out[out.length - 1];
    if (l && l.time === t) {
      l.high = Math.max(l.high, c.high);
      l.low = Math.min(l.low, c.low);
      l.close = c.close;
      l.volume += c.volume;
    } else out.push({ ...c, time: t });
  }
  return out;
};

const YF_MAP: Record<string, string> = {
  XAU: 'GC=F', GOLD: 'GC=F', XAG: 'SI=F', SILVER: 'SI=F', XPT: 'PL=F', XPD: 'PA=F', XCU: 'HG=F', COPPER: 'HG=F',
  WTI: 'CL=F', CL: 'CL=F', USOIL: 'CL=F', OIL: 'CL=F', BRENT: 'BZ=F', UKOIL: 'BZ=F', NG: 'NG=F', GAS: 'NG=F',
  SPX: '^GSPC', SP500: '^GSPC', US500: '^GSPC', NDX: '^NDX', NAS100: '^NDX', US100: '^NDX', DJI: '^DJI', US30: '^DJI', RUT: '^RUT',
  DAX: '^GDAXI', GER40: '^GDAXI', FTSE: '^FTSE', UK100: '^FTSE', NIKKEI: '^N225', JP225: '^N225', HSI: '^HSI', VIX: '^VIX', DXY: 'DX-Y.NYB',
  EUR: 'EURUSD=X', GBP: 'GBPUSD=X', AUD: 'AUDUSD=X', NZD: 'NZDUSD=X', JPY: 'JPY=X', CHF: 'CHF=X', CAD: 'CAD=X', CNH: 'CNH=X', CNY: 'CNY=X', TRY: 'TRY=X', MXN: 'MXN=X', KRW: 'KRW=X', INR: 'INR=X',
};
export const yfSym = (b: string) => YF_MAP[b] || (/^[A-Z0-9]+$/.test(b) && b.length === 6 && /USD$|^USD/.test(b) ? b + '=X' : b.replace(/\./g, '-'));

export const YF_WRAP: ((u: string) => string)[] = [
  (u) => u,
  (u) => 'https://corsproxy.io/?url=' + encodeURIComponent(u),
  (u) => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  (u) => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u),
  (u) => 'https://corsproxy.org/?' + encodeURIComponent(u),
  (u) => 'https://thingproxy.freeboard.io/fetch/' + u,
  (u) => 'https://yacdn.org/proxy/' + u,
];
let yfMode = 0;
export async function yfGet(url: string, signal?: AbortSignal): Promise<any> {
  let last: any = new Error('Yahoo unreachable');
  for (let k = 0; k < YF_WRAP.length; k++) {
    const m = (yfMode + k) % YF_WRAP.length;
    const ctl = new AbortController();
    const timer = window.setTimeout(() => ctl.abort(), 7000);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      const r = await fetch(YF_WRAP[m](url), { signal: ctl.signal });
      if (r.status === 404 && m === 0) throw Object.assign(new Error('Yahoo: unknown symbol'), { stop: true });
      if (!r.ok) throw new Error('Yahoo HTTP ' + r.status);
      const j = await r.json();
      yfMode = m;
      return j;
    } catch (e: any) {
      if (signal?.aborted || e?.stop) throw e;
      last = e;
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw last;
}

async function yahooCandles(base: string, tf: string, signal: AbortSignal | undefined): Promise<QCandle[]> {
  const plan: Record<string, [string, string, number]> = {
    '1m': ['1m', '7d', 1], '3m': ['1m', '7d', 3], '5m': ['5m', '60d', 1], '15m': ['15m', '60d', 1], '30m': ['30m', '60d', 1],
    '1h': ['60m', '730d', 1], '2h': ['60m', '730d', 2], '4h': ['60m', '730d', 4], '1d': ['1d', '5y', 1], '1w': ['1wk', '10y', 1],
  };
  const p = plan[tf];
  if (!p) throw new Error('timeframe');
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yfSym(base)) + '?interval=' + p[0] + '&range=' + p[1] + '&includePrePost=false';
  const j = await yfGet(url, signal);
  const r = j?.chart?.result?.[0];
  const ts: number[] = r?.timestamp || [],
    q = r?.indicators?.quote?.[0] || {};
  const rows: QCandle[] = [];
  ts.forEach((t, i) => {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if ([o, h, l, c].every((v) => typeof v === 'number' && Number.isFinite(v))) rows.push({ time: t, open: o, high: h, low: l, close: c, volume: num(q.volume?.[i] || 0) });
  });
  return cleanCandles(p[2] > 1 ? aggregate(rows, SPAN[tf]) : rows);
}

type Src = { name: string; fn: (base: string, tf: string, signal?: AbortSignal) => Promise<QCandle[]> };
const jget = async (url: string, signal?: AbortSignal) => {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
};
const BYBIT_IV: Record<string, string> = { '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '2h': '120', '4h': '240', '1d': 'D', '1w': 'W' };
const OKX_IV: Record<string, string> = { '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1H', '2h': '2H', '4h': '4H', '1d': '1D', '1w': '1W' };
const CB_IV: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 };
const SOURCES: Src[] = [
  {
    name: 'Binance spot',
    fn: async (base, tf, signal) => {
      if (!SPAN[tf]) throw new Error('timeframe');
      const rows = await jget('https://data-api.binance.vision/api/v3/klines?symbol=' + base + 'USDT&interval=' + tf + '&limit=1000', signal);
      return cleanCandles((Array.isArray(rows) ? rows : []).map((k: any) => ({ time: Math.floor(num(k[0]) / 1000), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), volume: num(k[5]) })));
    },
  },
  {
    name: 'Bybit',
    fn: async (base, tf, signal) => {
      if (!BYBIT_IV[tf]) throw new Error('timeframe');
      const j = await jget('https://api.bybit.com/v5/market/kline?category=linear&symbol=' + base + 'USDT&interval=' + BYBIT_IV[tf] + '&limit=1000', signal);
      return cleanCandles((j?.result?.list || []).map((k: any) => ({ time: Math.floor(num(k[0]) / 1000), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), volume: num(k[5]) })));
    },
  },
  {
    name: 'OKX',
    fn: async (base, tf, signal) => {
      if (!OKX_IV[tf]) throw new Error('timeframe');
      const j = await jget('https://www.okx.com/api/v5/market/candles?instId=' + base + '-USDT-SWAP&bar=' + OKX_IV[tf] + '&limit=300', signal);
      return cleanCandles((j?.data || []).map((k: any) => ({ time: Math.floor(num(k[0]) / 1000), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), volume: num(k[5]) })));
    },
  },
  {
    name: 'Coinbase',
    fn: async (base, tf, signal) => {
      if (!CB_IV[tf]) throw new Error('timeframe');
      const k = await jget('https://api.exchange.coinbase.com/products/' + base + '-USD/candles?granularity=' + CB_IV[tf], signal);
      return cleanCandles((Array.isArray(k) ? k : []).map((c: any) => ({ time: num(c[0]), low: num(c[1]), high: num(c[2]), open: num(c[3]), close: num(c[4]), volume: num(c[5]) })));
    },
  },
  {
    name: 'Gate',
    fn: async (base, tf, signal) => {
      const iv = ({ '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '7d' } as Record<string, string>)[tf];
      if (!iv) throw new Error('timeframe');
      const rows = await jget('https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=' + base + '_USDT&interval=' + iv + '&limit=1000', signal);
      return cleanCandles((Array.isArray(rows) ? rows : []).map((c: any) => ({ time: num(c.t), open: num(c.o), high: num(c.h), low: num(c.l), close: num(c.c), volume: num(c.v) })));
    },
  },
  { name: 'Yahoo', fn: (base, tf, signal) => yahooCandles(base, tf, signal) },
];
const baseVariants = (b: string) => {
  const s = /^K[A-Z]{3,}$/.test(b) ? b.slice(1) : b;
  return Array.from(new Set([b, s, '1000' + s]));
};
const deadUntil: Record<string, number> = {};
const netFails: Record<string, number> = {};
/** Ask every public exchange at the same time (priority order decides the winner), so one slow or blocked host cannot stall the rest. */
export async function externalCandles(base: string, tf: string, signal?: AbortSignal, tradfi = false): Promise<{ rows: QCandle[]; source: string }> {
  const run = async (src: Src): Promise<{ rows: QCandle[]; source: string } | null> => {
    if ((deadUntil[src.name] || 0) > Date.now()) return null;
    for (const v of baseVariants(base)) {
      const ctl = new AbortController();
      const timer = window.setTimeout(() => ctl.abort(), 8000);
      const onAbort = () => ctl.abort();
      signal?.addEventListener('abort', onAbort);
      try {
        const rows = await src.fn(v, tf, ctl.signal);
        netFails[src.name] = 0;
        if (rows.length > 1) return { rows, source: src.name + ' ' + v };
      } catch (e: any) {
        if (signal?.aborted) return null;
        if (e instanceof TypeError || e?.name === 'AbortError') {
          netFails[src.name] = (netFails[src.name] || 0) + 1;
          if (netFails[src.name] >= 3) deadUntil[src.name] = Date.now() + 60 * 1000;
          return null;
        }
      } finally {
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }
    return null;
  };
  // stocks / indices / FX / commodities: Yahoo first
  const order = tradfi ? [SOURCES[SOURCES.length - 1], ...SOURCES.slice(0, -1)] : SOURCES;
  const jobs = order.map((src) => run(src));
  for (const j of jobs) {
    const r = await j;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (r) return r;
  }
  return { rows: [], source: '' };
}
