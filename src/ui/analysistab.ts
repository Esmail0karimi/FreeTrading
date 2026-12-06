/* Analysis tab — five sections built from five skills (Momentum Burst · Market Pro · Correlation · Analysis Pro · Analysis).
   Everything is computed in the browser from Yahoo daily candles. Research / education only — not advice.
   Ported from arcus-alert qfex (analysistab.tsx) — rendered with the DOM helper instead of React. */
import { getLang } from '../data/lang';
import { AutoSrc, autoScan } from '../data/autoscan';
import type { Sig2 } from '../data/engine';
import { Bar, Burst, Daily, Fund, Gate, Pro, alignReturns, burst, cluster, corr, daily, expectedSession, fundRows, loadCtx, mean, pairStats, pool, pro, realized, rolling, sma, tech, ySym } from '../data/analysislib';
import { h } from './dom';

type Sec = 'burst' | 'market' | 'corr' | 'pro' | 'an';
type TT = (a: string, b: string) => string;
const STARTER = 'NVDA AAPL MSFT AMZN GOOGL META TSLA AMD AVGO NFLX CRM ORCL PLTR SMCI COIN MU QCOM ADBE UBER SHOP';
const jget = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
const jset = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
const parseList = (s: string) => Array.from(new Set(s.toUpperCase().split(/[\s,;]+/).map((x) => x.trim()).filter((x) => /^[A-Z0-9.\-^=]{1,15}$/.test(x))));
const px = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? 'n/a' : v >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 1 }) : v >= 1 ? v.toFixed(2) : v.toPrecision(4));
const pc = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? 'n/a' : (v >= 0 ? '+' : '') + v.toFixed(d) + '%');
const n2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? 'n/a' : v.toFixed(d));
const big = (v: number) => (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(Math.round(v)));

const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag: string, attrs: Record<string, string | number> = {}, ...kids: (Node | string | null)[]): SVGElement => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const c of kids) if (c !== null && c !== undefined) el.append(c);
  return el;
};

/* ---------- chart (candles / line + MA + volume) ---------- */
function PriceChart(bars: Bar[], all: Bar[], kind: 'candle' | 'line'): SVGSVGElement {
  const W = 900, H = 430, PH = 320, n = bars.length, off = all.length - n;
  const xw = (W - 56) / n, X = (i: number) => 6 + i * xw + xw / 2;
  const ma = (w: number) => sma(all.map((b) => b.c), w).slice(off);
  const lines: [number, string, number[]][] = [[20, '#ff9800', ma(20)], [50, '#b388ff', ma(50)], [200, '#90a4ae', ma(200)]];
  const vals = bars.flatMap((b) => [b.h, b.l]).concat(lines.flatMap(([, , a]) => a.filter(Number.isFinite)));
  const hi = Math.max(...vals), lo = Math.min(...vals), Y = (v: number) => 8 + ((hi - v) / (hi - lo || 1)) * (PH - 16);
  const vmax = Math.max(...bars.map((b) => b.v), 1), VY = (v: number) => H - 6 - (v / vmax) * 84;
  const svg = sv('svg', { class: 'ax-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'price chart' }) as SVGSVGElement;
  [0, 0.25, 0.5, 0.75, 1].forEach((f) => {
    const g = lo + (hi - lo) * f;
    svg.append(sv('g', {},
      sv('line', { x1: 0, x2: W - 50, y1: Y(g), y2: Y(g), stroke: 'rgba(255,255,255,.07)' }),
      sv('text', { x: W - 46, y: Y(g) + 4, fontSize: 11, fill: '#8aa0bb' }, px(g))));
  });
  if (kind === 'line') {
    svg.append(sv('polyline', { fill: 'none', stroke: '#4aa3ff', strokeWidth: 1.8, points: bars.map((b, i) => `${X(i)},${Y(b.c)}`).join(' ') }));
  } else {
    bars.forEach((b, i) => {
      const up = b.c >= b.o, col = up ? '#26a69a' : '#ef5350', bw = Math.max(1, xw * 0.65);
      svg.append(sv('g', {},
        sv('line', { x1: X(i), x2: X(i), y1: Y(b.h), y2: Y(b.l), stroke: col }),
        sv('rect', { x: X(i) - bw / 2, y: Math.min(Y(b.o), Y(b.c)), width: bw, height: Math.max(1, Math.abs(Y(b.o) - Y(b.c))), fill: col })));
    });
  }
  lines.forEach(([w, col, a]) => {
    const pts = a.map((v, i) => (Number.isFinite(v) ? `${X(i)},${Y(v)}` : '')).filter(Boolean);
    if (pts.length > 1) svg.append(sv('polyline', { fill: 'none', stroke: col, strokeWidth: 1.2, points: pts.join(' ') }));
  });
  bars.forEach((b, i) => svg.append(sv('rect', { x: X(i) - Math.max(0.5, xw * 0.35), y: VY(b.v), width: Math.max(1, xw * 0.7), height: H - 6 - VY(b.v), fill: b.c >= b.o ? 'rgba(38,166,154,.55)' : 'rgba(239,83,80,.55)' })));
  const step = Math.max(1, Math.floor(n / 6));
  bars.forEach((b, i) => {
    if (i % step === 0) svg.append(sv('text', { x: X(i), y: PH + 12, fontSize: 10, fill: '#8aa0bb', textAnchor: 'middle' }, b.d.slice(5)));
  });
  const legend = sv('g', { fontSize: 11 });
  lines.forEach(([w, col], i) => legend.append(sv('text', { x: 8 + i * 62, y: 14, fill: col }, 'MA' + w)));
  svg.append(legend);
  return svg;
}

/* ---------- 4. Analysis Pro card ---------- */
type Hold = { t: string; q: number; c: number };
const leanCls = (l: string) => (l === 'FAVORABLE' ? 'up' : l === 'CAUTIOUS' ? 'dn' : '');
function ProCard(r: Pro, T: TT): HTMLElement {
  const parts = h('div', { class: 'sx-parts' });
  Object.entries(r.comps).forEach(([k, v]) => {
    parts.append(h('div', { title: v.detail },
      h('span', {}, k),
      h('i', {}, h('u', { style: { width: ((v.score + 1) / 2) * 100 + '%', background: v.score >= 0.25 ? '#3ddc97' : v.score <= -0.25 ? '#ff5c5c' : '#8896a8' } })),
      h('b', {}, (v.score >= 0 ? '+' : '') + v.score.toFixed(2))));
  });
  const ul = h('ul', { class: 'ax-ul' });
  Object.entries(r.comps).forEach(([k, v]) => ul.append(h('li', {}, h('b', {}, k), ': ' + v.detail)));
  const el = h('div', { class: 'ax-pro' },
    h('header', {},
      h('b', {}, r.ticker), ' ', h('small', {}, r.name ?? ''), ' ',
      h('span', { class: 'ax-lean ' + leanCls(r.lean) }, r.lean), ' ',
      h('em', {}, T('confidence', 'اطمینان') + ' ' + r.confidence + '%'),
      h('em', {}, T('score', 'امتیاز') + ' ' + (r.score >= 0 ? '+' : '') + r.score.toFixed(2)),
      h('em', {}, px(r.price) + ' · ' + r.asof)),
    parts,
    ul,
    ...r.caveats.map((c) => h('p', { class: 'sx-miss' }, '⚠ ' + c)));
  return el;
}

/* ---------- 1. Momentum Burst ---------- */
function BurstSec(T: TT, uni: string[]): { el: HTMLElement; dispose: () => void } {
  let syms = jget('arcus.an.b.syms', '');
  let gate: Gate = jget('arcus.an.b.gate', 'unknown');
  let minVol: number = jget('arcus.an.b.vol', 100000);
  let busy: { d: number; n: number } | null = null;
  let err = '';
  let res: { cutoff: string; list: Burst[]; regime: string; n: number; stale: number } | null = null;
  let ctl: AbortController | null = null;
  const el = h('section', { class: 'ax-sec' });

  const run = async () => {
    const custom = parseList(syms);
    const list = (custom.length ? custom : uni).slice(0, 300);
    if (!list.length) { err = T('Enter at least one ticker.', 'حداقل یک نماد وارد کن.'); render(); return; }
    err = '';
    ctl?.abort();
    const c = (ctl = new AbortController());
    busy = { d: 0, n: list.length };
    render();
    try {
      let cutoff = expectedSession(), regime = '';
      try {
        const spy = (await daily('SPY', '6mo', c.signal)).bars, qqq = (await daily('QQQ', '6mo', c.signal)).bars;
        if (spy[spy.length - 1].d < cutoff) cutoff = spy[spy.length - 1].d; // holiday / provider not yet published
        const a50 = (b: Bar[]) => b[b.length - 1].c > mean(b.slice(-50).map((x) => x.c));
        regime = `SPY ${a50(spy) ? '▲' : '▼'} 50DMA · QQQ ${a50(qqq) ? '▲' : '▼'} 50DMA`;
      } catch {}
      let failed = 0;
      const out = await pool(list, 6, async (s) => {
        try {
          return burst(s, (await daily(s, '6mo', c.signal)).bars, cutoff, gate, minVol);
        } catch {
          failed++;
          return { symbol: s, state: 'REJECTED', rating: '-', score: 0, triggers: [], gain: 0, dollar: 0, volRatio: 0, loc: 0, baseRatio: 0, entry: 0, stop: 0, risk: 0, comp: {}, rejects: ['no_data'], tags: [], date: '', age: 0, price: 0 } as Burst;
        }
      }, (d) => { busy = { d, n: list.length }; render(); }, c.signal);
      if (c.signal.aborted) return;
      res = { cutoff, list: out.filter(Boolean), regime, n: list.length, stale: out.filter((x) => x?.rejects.includes('stale_price_data')).length };
      if (failed === list.length) err = T('No data came back (Yahoo unreachable from this network?).', 'هیچ داده‌ای نیامد (Yahoo از این شبکه در دسترس نیست؟).');
    } catch (e: any) {
      if (e?.name !== 'AbortError') err = e?.message || 'failed';
    } finally {
      busy = null;
    }
    render();
  };

  const render = () => {
    const groups: [Burst['state'], string, string][] = [
      ['ACTIONABLE_DAY1', 'A / A- — chart-review first', 'A / A- — اول چارت را بررسی کن'],
      ['MANUAL_REVIEW', "Manual review (market gate not 'allow')", "بررسی دستی (فیلتر بازار 'allow' نیست)"],
      ['WATCHLIST', 'B — watchlist', 'B — واچ‌لیست'],
      ['WATCH_ONLY', 'C/D — watch only', 'C/D — فقط مشاهده'],
    ];
    const ta = h('textarea', { class: 'ax-ta', rows: 2, spellcheck: 'false', placeholder: T(`Empty = all ${uni.length} symbols of your switched-on exchanges. Or type tickers: NVDA SMCI PLTR …`, `خالی = همه‌ی ${uni.length} نماد صرافی‌های روشن. یا نمادها را بنویس: NVDA SMCI PLTR …`) }) as HTMLTextAreaElement;
    ta.value = syms;
    ta.addEventListener('input', () => { syms = ta.value; jset('arcus.an.b.syms', syms); });
    const gateSel = h('select', {},
      h('option', { value: 'unknown' }, T('unknown (cap at manual review)', 'نامشخص (سقف: بررسی دستی)')),
      h('option', { value: 'allow' }, T('allow (market regime OK)', 'allow (رژیم بازار خوب است)')),
      h('option', { value: 'block' }, T('block', 'بلاک'))) as HTMLSelectElement;
    gateSel.value = gate;
    gateSel.addEventListener('change', () => { gate = gateSel.value as Gate; jset('arcus.an.b.gate', gate); });
    const volInp = h('input', { type: 'number', min: 0, step: 50000, value: String(minVol) }) as HTMLInputElement;
    volInp.addEventListener('input', () => { minVol = Math.max(0, Number(volInp.value) || 0); jset('arcus.an.b.vol', minVol); });
    const kids: (Node | null)[] = [
      h('p', { class: 'sx-hint' }, T('Stockbee-style Momentum Burst: 4% breakout, dollar breakout or range expansion on the last COMPLETED daily bar, scored 0–100 (trigger, volume, base contraction, close location, risk to the trigger-day low). Candidate generation only — never an order.', 'مومنتوم بِرست به سبک Stockbee: بریک‌اوت ۴٪، بریک‌اوت دلاری یا گسترش دامنه روی آخرین کندل روزانه‌ی بسته‌شده؛ امتیاز ۰–۱۰۰ (ماشه، حجم، فشردگی پایه، محل کلوز، ریسک تا کف کندل ماشه). فقط تولید کاندید — هرگز دستور خرید نیست.')),
      ta,
      h('div', { class: 'ax-row' },
        h('label', {}, T('Market gate', 'فیلتر بازار'), ' ', gateSel),
        h('label', {}, T('Min volume', 'حداقل حجم'), ' ', volInp),
        h('button', { type: 'button', class: 'sg-go', disabled: !!busy, onclick: () => { void run(); } }, busy ? busy.d + '/' + busy.n + '…' : '🔍 ' + T('Screen', 'اسکرین')),
        h('button', { type: 'button', class: 'ax-ghost', onclick: () => { syms = ''; jset('arcus.an.b.syms', syms); render(); } }, T('Use my exchanges', 'نمادهای صرافی‌های من'))),
      h('p', { class: 'sx-hint' }, T("Never set the gate to 'allow' without checking the market regime yourself (SPY/QQQ trend). Empty list = every symbol of your switched-on exchanges (max 300 per scan).", 'بدون بررسی رژیم بازار (روند SPY/QQQ) گیت را روی allow نگذار. لیست خالی = همه‌ی نمادهای صرافی‌های روشن (حداکثر ۳۰۰ در هر اسکن).')),
      err ? h('p', { class: 'ax-err' }, '⚠ ' + err) : null,
    ];
    if (res) {
      const sess: (Node | string)[] = [T('Session', 'جلسه') + ': ', h('b', {}, res.cutoff), ' · ', String(res.n), ' ', T('symbols', 'نماد'), ' · ', res.regime || T('market regime unavailable', 'رژیم بازار در دسترس نیست')];
      if (res.stale > 0) sess.push(h('span', { class: 'ax-warn' }, '· ⏸ ' + res.stale + ' ' + T('stale (market closed / not published)', 'کهنه (بازار بسته / منتشر نشده)')));
      kids.push(h('p', { class: 'sx-hint' }, ...sess));
      for (const [st, en, f] of groups) {
        const g = res.list.filter((x) => x.state === st).sort((a, b) => b.score - a.score);
        if (!g.length) continue;
        kids.push(
          h('div', {},
            h('h4', { class: 'ax-h' }, T(en, f), ' ', h('small', {}, '(' + g.length + ')')),
            h('div', { class: 'ax-scroll' },
              h('table', { class: 'ax-t' },
                h('thead', {}, h('tr', {}, h('th', {}, T('Symbol', 'نماد')), h('th', {}, T('Grade', 'درجه')), h('th', {}, T('Score', 'امتیاز')), h('th', {}, T('Trigger', 'ماشه')), h('th', {}, T('Gain', 'رشد')), h('th', {}, 'Vol×'), h('th', {}, T('Close loc', 'محل کلوز')), h('th', {}, T('Entry ref', 'ورود (مرجع)')), h('th', {}, T('Stop ref', 'حد ضرر (مرجع)')), h('th', {}, T('Risk', 'ریسک')))),
                h('tbody', {}, ...g.map((x) => h('tr', {},
                  h('td', {}, h('b', {}, x.symbol)), h('td', {}, x.rating), h('td', {}, String(x.score)), h('td', {}, x.triggers.join(', ')),
                  h('td', { class: 'up' }, pc(x.gain, 1)), h('td', {}, n2(x.volRatio, 1)), h('td', {}, n2(x.loc, 0) + '%'), h('td', {}, px(x.entry)), h('td', {}, px(x.stop)), h('td', {}, n2(x.risk, 1) + '%'))))))));
      }
      if (!res.list.some((x) => x.state !== 'REJECTED')) kids.push(h('p', { class: 'sg-empty' }, T('No candidates on this session.', 'در این جلسه کاندیدی پیدا نشد.')));
      kids.push(
        h('details', { class: 'ax-det' },
          h('summary', {}, T('Rejected / no trigger', 'ردشده / بدون ماشه') + ' (' + res.list.filter((x) => x.state === 'REJECTED').length + ')'),
          h('p', { class: 'ax-small' }, res.list.filter((x) => x.state === 'REJECTED').map((x) => x.symbol + ': ' + x.rejects.join('/')).join(' · '))),
        h('p', { class: 'sx-hint' }, T('Entry reference = trigger-day high (act only on a break above it next session, after chart validation); stop reference = trigger-day low. Many momentum-burst traders review after ~3–5 sessions — a template, not advice.', 'مرجع ورود = سقف کندل ماشه (فقط با شکستش در جلسه‌ی بعد و بعد از بررسی چارت)؛ مرجع حد ضرر = کف کندل ماشه. بسیاری از معامله‌گران بِرست بعد از حدود ۳–۵ جلسه بازبینی می‌کنند — یک الگو است، نه توصیه.')),
      );
    }
    el.replaceChildren(...kids.filter((x): x is Node => x !== null));
  };

  const onLang = () => render();
  window.addEventListener('arcus:lang', onLang);
  render();
  return {
    el,
    dispose: () => {
      ctl?.abort();
      window.removeEventListener('arcus:lang', onLang);
      el.remove();
    },
  };
}

/* ---------- 2. Market Pro ---------- */
const PER: Record<string, number> = { '1mo': 21, '3mo': 63, '6mo': 126, '1y': 252, '2y': 504 };
function MarketSec(T: TT): { el: HTMLElement; dispose: () => void } {
  let sym = jget('arcus.an.m.sym', 'NVDA');
  let inp = sym;
  let per: string = jget('arcus.an.m.per', '6mo');
  let kind: 'candle' | 'line' = jget('arcus.an.m.kind', 'candle');
  let d: Daily | null = null;
  let err = '';
  let busy = false;
  const el = h('section', { class: 'ax-sec' });

  const load = async (s: string) => {
    busy = true;
    err = '';
    render();
    try {
      d = await daily(s, '2y');
      sym = ySym(s);
      jset('arcus.an.m.sym', sym);
    } catch (e: any) {
      err = e?.message || 'failed';
      d = null;
    } finally {
      busy = false;
    }
    render();
  };

  const render = () => {
    const b = d?.bars || [], last = b[b.length - 1], prev = b[b.length - 2];
    const y = b.slice(-252), hi = y.length ? Math.max(...y.map((x) => x.h)) : 0, lo = y.length ? Math.min(...y.map((x) => x.l)) : 0;
    const t10 = b.slice(-10), tlo = t10.length ? Math.min(...t10.map((x) => x.c)) : 0, thi = t10.length ? Math.max(...t10.map((x) => x.c)) : 1;
    const inpEl = h('input', { class: 'ax-in', value: inp, placeholder: 'AAPL · BTC-USD · 005930.KS', 'aria-label': 'ticker' }) as HTMLInputElement;
    inpEl.addEventListener('input', () => { inpEl.value = inpEl.value.toUpperCase(); inp = inpEl.value; });
    inpEl.addEventListener('keydown', (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') void load(inpEl.value); });
    const perSel = h('select', {}, ...Object.keys(PER).map((k) => h('option', { value: k }, k))) as HTMLSelectElement;
    perSel.value = per;
    perSel.addEventListener('change', () => { per = perSel.value; jset('arcus.an.m.per', per); render(); });
    const kids: (Node | null)[] = [
      h('div', { class: 'ax-row' },
        inpEl,
        h('button', { type: 'button', class: 'sg-go', disabled: busy, onclick: () => { void load(inpEl.value); } }, busy ? '…' : T('Load', 'بارگذاری')),
        perSel,
        h('span', { class: 'sg-chips' },
          h('button', { type: 'button', class: kind === 'candle' ? 'on' : '', onclick: () => { kind = 'candle'; jset('arcus.an.m.kind', kind); render(); } }, T('Candles', 'کندل')),
          h('button', { type: 'button', class: kind === 'line' ? 'on' : '', onclick: () => { kind = 'line'; jset('arcus.an.m.kind', kind); render(); } }, T('Line', 'خطی')))),
      err ? h('p', { class: 'ax-err' }, '⚠ ' + err) : null,
    ];
    if (d && last && prev) {
      kids.push(
        h('div', { class: 'ax-cards' },
          h('div', { class: 'ax-card' }, h('span', {}, d.meta.name || sym), h('b', {}, px(last.c) + ' ', h('small', {}, d.meta.currency || '')), h('em', { class: last.c >= prev.c ? 'up' : 'dn' }, pc((last.c / prev.c - 1) * 100, 2))),
          h('div', { class: 'ax-card' }, h('span', {}, T('Day range', 'محدوده‌ی روز')), h('b', {}, px(last.l) + ' – ' + px(last.h))),
          h('div', { class: 'ax-card' }, h('span', {}, T('52-week range', 'محدوده‌ی ۵۲ هفته')), h('b', {}, px(lo) + ' – ' + px(hi)), h('em', {}, n2(((last.c - lo) / (hi - lo || 1)) * 100, 0) + '% ' + T('of range', 'از محدوده'))),
          h('div', { class: 'ax-card' }, h('span', {}, T('Volume', 'حجم')), h('b', {}, big(last.v)), h('em', {}, last.d))),
        PriceChart(b.slice(-PER[per]), b, kind),
        h('h4', { class: 'ax-h' }, T('Last 10 sessions', '۱۰ جلسه‌ی اخیر')),
        h('div', { class: 'ax-scroll' },
          h('table', { class: 'ax-t' },
            h('thead', {}, h('tr', {}, h('th', {}, T('Date', 'تاریخ')), h('th', {}, T('Close', 'کلوز')), h('th', {}, T('Chg', 'تغییر')), h('th', {}, T('Volume', 'حجم')), h('th', {}))),
            h('tbody', {}, ...t10.map((x, i) => {
              const pr = b[b.length - 10 + i - 1], ch = pr ? (x.c / pr.c - 1) * 100 : NaN;
              return h('tr', {}, h('td', {}, x.d), h('td', {}, px(x.c)), h('td', { class: ch >= 0 ? 'up' : 'dn' }, pc(ch, 2)), h('td', {}, big(x.v)),
                h('td', {}, h('i', { class: 'ax-bar', style: { width: (8 + ((x.c - tlo) / (thi - tlo || 1)) * 120) + 'px' } })));
            })))),
        h('p', { class: 'sx-hint' }, T('Fundamentals (P/E, ROE, margins) and the earnings calendar are not available here: Yahoo\'s quote/fundamentals API needs a login token the browser can\'t get. Use the Analysis section to type them in by hand.', 'بنیادی‌ها (P/E، ROE، حاشیه سود) و تقویم سود فصلی اینجا در دسترس نیست: API بنیادی Yahoo توکن ورود می‌خواهد که مرورگر نمی‌تواند بگیرد. در بخش «آنالیز» می‌توانی دستی واردشان کنی.')),
      );
    }
    el.replaceChildren(...kids.filter((x): x is Node => x !== null));
  };

  const onLang = () => render();
  window.addEventListener('arcus:lang', onLang);
  render();
  void load(sym);
  return {
    el,
    dispose: () => {
      window.removeEventListener('arcus:lang', onLang);
      el.remove();
    },
  };
}

/* ---------- 3. Correlation ---------- */
type CM = 'discover' | 'pair' | 'cluster' | 'realized';
const heat = (c: number) => (Number.isFinite(c) ? (c >= 0 ? `rgba(61,220,151,${0.12 + 0.7 * c})` : `rgba(255,92,92,${0.12 + 0.7 * -c})`) : 'transparent');
function CorrSec(T: TT, uni: string[]): { el: HTMLElement; dispose: () => void } {
  let mode: CM = jget('arcus.an.c.mode', 'discover');
  let a = jget('arcus.an.c.a', 'NVDA');
  let b2 = jget('arcus.an.c.b', 'AMD');
  let list = jget('arcus.an.c.list', '');
  let range = jget('arcus.an.c.range', '1y');
  let busy = false;
  let err = '';
  let out: any = null;
  const el = h('section', { class: 'ax-sec' });
  const text = () => list || uni.slice(0, 30).join(' ');

  const run = async () => {
    err = '';
    out = null;
    busy = true;
    render();
    try {
      const A = ySym(a), B = ySym(b2);
      const need = mode === 'discover' ? [A, ...parseList(text()).filter((x) => x !== A)].slice(0, 40) : mode === 'cluster' ? parseList(text()).slice(0, 40) : [A, B];
      if (need.length < 2) throw new Error(T('Need at least two tickers.', 'حداقل دو نماد لازم است.'));
      const rng = mode === 'realized' && range === '1y' ? '2y' : range;
      const data: Record<string, Bar[]> = {}, names: Record<string, string> = {};
      await pool(need, 6, async (s) => {
        try {
          const d = await daily(s, rng);
          data[s] = d.bars;
          names[s] = d.meta.name || '';
        } catch {}
      });
      if (!data[A] && mode !== 'cluster') throw new Error(T('No data for ', 'داده‌ای نیست برای ') + A);
      const al = alignReturns(data);
      const R = al.ret, ok = Object.keys(R);
      if (ok.length < 2) throw new Error(T('Not enough overlapping data.', 'داده‌ی مشترک کافی نیست.'));
      const closesOf = (s: string) => (al.dates.length ? data[s].filter((x) => al.dates.includes(x.d)).map((x) => x.c) : []);
      if (mode === 'discover') {
        const rows = ok.filter((s) => s !== A).map((s) => ({ s, c: corr(R[A], R[s]), name: names[s] })).filter((x) => Number.isFinite(x.c)).sort((x, y) => Math.abs(y.c) - Math.abs(x.c));
        out = { mode, rows, n: R[A].length, dropped: al.dropped, A };
      } else if (mode === 'pair') {
        out = { mode, st: pairStats(R[A], R[B], closesOf(A), closesOf(B)), A, B, dropped: al.dropped };
      } else if (mode === 'realized') {
        out = { mode, rz: realized(R[A], R[B]), A, B, n: R[A].length, dropped: al.dropped };
      } else {
        out = { mode, cl: cluster(ok, R), ok, n: R[ok[0]].length, dropped: al.dropped };
      }
    } catch (e: any) {
      err = e?.message || 'failed';
    } finally {
      busy = false;
    }
    render();
  };

  const render = () => {
    const modes: [CM, string, string][] = [['discover', 'Discover', 'پیدا کردن هم‌حرکت‌ها'], ['pair', 'Pair', 'جفت'], ['cluster', 'Cluster', 'خوشه‌بندی'], ['realized', 'Rolling / regimes', 'غلتان / رژیم‌ها']];
    const aInp = h('input', { class: 'ax-in', value: a, placeholder: 'A', 'aria-label': 'ticker A' }) as HTMLInputElement;
    aInp.addEventListener('input', () => { aInp.value = aInp.value.toUpperCase(); a = aInp.value; jset('arcus.an.c.a', a); });
    const bInp = h('input', { class: 'ax-in', value: b2, placeholder: 'B', 'aria-label': 'ticker B' }) as HTMLInputElement;
    bInp.addEventListener('input', () => { bInp.value = bInp.value.toUpperCase(); b2 = bInp.value; jset('arcus.an.c.b', b2); });
    const rangeSel = h('select', {}, ...['6mo', '1y', '2y', '5y'].map((k) => h('option', { value: k }, k))) as HTMLSelectElement;
    rangeSel.value = range;
    rangeSel.addEventListener('change', () => { range = rangeSel.value; jset('arcus.an.c.range', range); });
    const ta = h('textarea', { class: 'ax-ta', rows: 2, spellcheck: 'false' }) as HTMLTextAreaElement;
    ta.value = text();
    ta.addEventListener('input', () => { list = ta.value; jset('arcus.an.c.list', list); });
    const kids: (Node | null)[] = [
      h('div', { class: 'sg-chips ax-modes' }, ...modes.map(([id, en, f]) => h('button', { type: 'button', class: mode === id ? 'on' : '', onclick: () => { mode = id; jset('arcus.an.c.mode', mode); out = null; render(); } }, T(en, f)))),
      h('p', { class: 'sx-hint' },
        mode === 'discover' ? T('One ticker vs a list of candidates: who moves with it (and who moves against it). Daily log returns, Pearson.', 'یک نماد در برابر لیستی از کاندیدها: چه کسی با آن هم‌حرکت است (و چه کسی خلاف آن). بازده لگاریتمی روزانه، پیرسون.') :
        mode === 'pair' ? T('Two tickers: correlation, beta, R², rolling-60d stability and the current price-spread z-score.', 'دو نماد: همبستگی، بتا، R²، پایداری غلتان ۶۰ روزه و z-score فعلی اسپرد قیمت.') :
        mode === 'cluster' ? T('A group: strongest / weakest pairs and clusters (average-linkage, correlation ≥ 0.6).', 'یک گروه: قوی‌ترین / ضعیف‌ترین جفت‌ها و خوشه‌ها (میانگین‌پیوند، همبستگی ≥ ۰٫۶).') :
        T('How correlation changes over time (20/60/120d) and in up / down / high-vol / sell-off regimes.', 'تغییر همبستگی در زمان (۲۰/۶۰/۱۲۰ روز) و در رژیم‌های صعودی / نزولی / نوسان بالا / ریزش.')),
      h('div', { class: 'ax-row' },
        mode !== 'cluster' ? aInp : null,
        mode === 'pair' || mode === 'realized' ? bInp : null,
        rangeSel,
        h('button', { type: 'button', class: 'sg-go', disabled: busy, onclick: () => { void run(); } }, busy ? '…' : '▶ ' + T('Run', 'اجرا'))),
      mode === 'discover' || mode === 'cluster' ? ta : null,
      err ? h('p', { class: 'ax-err' }, '⚠ ' + err) : null,
      out?.dropped?.length > 0 ? h('p', { class: 'ax-small' }, T('Dropped (no/short data)', 'حذف‌شده (داده‌ی ناکافی)') + ': ' + out.dropped.join(', ')) : null,
    ];
    if (out?.mode === 'discover') {
      kids.push(
        h('p', { class: 'ax-small' }, String(out.n), ' ', T('trading days', 'روز معاملاتی')),
        h('div', { class: 'ax-scroll' }, h('table', { class: 'ax-t' },
          h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, T('Ticker', 'نماد')), h('th', {}, T('Company', 'شرکت')), h('th', {}, T('Correlation', 'همبستگی')))),
          h('tbody', {}, ...out.rows.slice(0, 15).map((r: any, i: number) => h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, h('b', {}, r.s)), h('td', {}, r.name), h('td', { style: { background: heat(r.c) } }, n2(r.c))))))),
        out.rows.filter((r: any) => r.c < 0.2).length > 0 ? h('p', { class: 'ax-small' }, T('Lowest / negative (hedge or diversifier candidates)', 'کمترین / منفی (کاندید پوشش ریسک یا تنوع)') + ': ' + out.rows.slice().sort((x: any, y: any) => x.c - y.c).slice(0, 5).map((r: any) => r.s + ' ' + n2(r.c)).join(' · ')) : null,
      );
    } else if (out?.mode === 'pair') {
      const cards: [string, string, string][] = [['Correlation', 'همبستگی', n2(out.st.corr, 3)], ['Beta (B per A)', 'بتا (B به A)', n2(out.st.beta, 3)], ['R²', 'R²', n2(out.st.r2, 3)], ['Rolling 60d mean', 'میانگین غلتان ۶۰ر', n2(out.st.r60mean, 2)], ['Rolling range', 'بازه‌ی غلتان', n2(out.st.r60min, 2) + ' … ' + n2(out.st.r60max, 2)], ['Rolling std', 'انحراف غلتان', n2(out.st.r60std, 2)], ['Spread z now', 'z اسپرد فعلی', n2(out.st.spreadZ, 2)], ['Observations', 'تعداد مشاهده', String(out.st.n)]];
      let wide = out.st.corr > 0.8 ? T('Strong co-movement.', 'هم‌حرکتی قوی.') : out.st.corr > 0.5 ? T('Moderate: shared drivers plus independent factors.', 'متوسط: عوامل مشترک + عوامل مستقل.') : T('Weak relationship.', 'رابطه‌ی ضعیف.');
      if (Math.abs(out.st.spreadZ) > 2) wide += ' ' + T('Spread is unusually stretched (|z| > 2).', 'اسپرد غیرعادی کشیده شده (|z| > ۲).');
      if (out.st.r60std > 0.15) wide += ' ' + T('Unstable over time (high rolling std).', 'در طول زمان ناپایدار (انحراف غلتان بالا).');
      kids.push(
        h('div', { class: 'ax-cards' }, ...cards.map(([en, f, v]) => h('div', { class: 'ax-card' }, h('span', {}, T(en, f)), h('b', {}, v)))),
        h('p', { class: 'ax-small ax-wide' }, wide),
      );
    } else if (out?.mode === 'realized') {
      kids.push(
        h('div', { class: 'ax-scroll' }, h('table', { class: 'ax-t' },
          h('thead', {}, h('tr', {}, h('th', {}, T('Window', 'پنجره')), h('th', {}, T('Now', 'الان')), h('th', {}, T('Mean', 'میانگین')), h('th', {}, 'Min'), h('th', {}, 'Max'), h('th', {}, 'Std'))),
          h('tbody', {}, ...out.rz.wins.map((w: any) => h('tr', {}, h('td', {}, w.w + 'd'), h('td', { style: { background: heat(w.now) } }, n2(w.now)), h('td', {}, n2(w.mean)), h('td', {}, n2(w.min)), h('td', {}, n2(w.max)), h('td', {}, n2(w.std))))))),
        h('div', { class: 'ax-scroll' }, h('table', { class: 'ax-t' },
          h('thead', {}, h('tr', {}, h('th', {}, T('Regime (on A\'s moves)', 'رژیم (روی حرکات A)')), h('th', {}, T('Correlation', 'همبستگی')), h('th', {}, T('Days', 'روز')))),
          h('tbody', {}, ...out.rz.regimes.map((r: any) => h('tr', {}, h('td', {}, r.name), h('td', { style: { background: heat(r.corr) } }, n2(r.corr)), h('td', {}, String(r.days))))))),
        h('p', { class: 'ax-small' }, String(out.n), ' ', T('trading days', 'روز معاملاتی'), ' · ', T('If correlation rises in sell-offs, diversification helps less exactly when you need it.', 'اگر همبستگی در ریزش‌ها بالا برود، تنوع درست وقتی لازم است کمتر کمک می‌کند.')),
      );
    } else if (out?.mode === 'cluster') {
      kids.push(h('p', { class: 'ax-small' }, String(out.n), ' ', T('trading days', 'روز معاملاتی')));
      if (out.ok.length <= 14) {
        kids.push(
          h('div', { class: 'ax-scroll' }, h('table', { class: 'ax-t ax-hm' },
            h('thead', {}, h('tr', {}, h('th', {}), ...out.cl.order.map((s: string) => h('th', {}, s)))),
            h('tbody', {}, ...out.cl.order.map((r: string) => h('tr', {}, h('th', {}, r), ...out.cl.order.map((c: string) => h('td', { style: { background: heat(out.cl.m[r][c]) } }, n2(out.cl.m[r][c])))))))));
      }
      kids.push(
        h('h4', { class: 'ax-h' }, T('Clusters', 'خوشه‌ها')),
        h('ul', { class: 'ax-ul' }, ...out.cl.groups.map((g: any, i: number) => h('li', {}, h('b', {}, g.members.join(', ')), g.members.length > 1 ? ' — ' + T('avg corr', 'میانگین همبستگی') + ' ' + n2(g.avg) : ' — ' + T('outlier (diversifier)', 'تک‌افتاده (تنوع‌بخش)')))),
        h('p', { class: 'ax-small' }, T('Strongest', 'قوی‌ترین') + ': ' + out.cl.top.map((x: any) => x.a + '/' + x.b + ' ' + n2(x.c)).join(' · ')),
        h('p', { class: 'ax-small' }, T('Weakest', 'ضعیف‌ترین') + ': ' + out.cl.bottom.map((x: any) => x.a + '/' + x.b + ' ' + n2(x.c)).join(' · ')),
      );
    }
    kids.push(
      h('p', { class: 'sx-hint' }, T('Correlation is not causation, and it shifts between market regimes. Short windows are noisy; long ones can hide regime change. There is no screener in the browser, so the candidate list is yours (default: your stocks / a starter list).', 'همبستگی علیت نیست و بین رژیم‌های بازار تغییر می‌کند. پنجره‌ی کوتاه نویزی است و بلند می‌تواند تغییر رژیم را پنهان کند. در مرورگر اسکرینر نداریم، پس لیست کاندیدها با خودت است (پیش‌فرض: سهام تو / لیست اولیه).')),
    );
    el.replaceChildren(...kids.filter((x): x is Node => x !== null));
  };

  const onLang = () => render();
  window.addEventListener('arcus:lang', onLang);
  render();
  return {
    el,
    dispose: () => {
      window.removeEventListener('arcus:lang', onLang);
      el.remove();
    },
  };
}

/* ---------- 4. Analysis Pro (+ portfolio) ---------- */
function ProSec(T: TT): { el: HTMLElement; dispose: () => void } {
  let inp = jget('arcus.an.p.syms', 'NVDA AAPL BTC-USD');
  let busy = false;
  let err = '';
  let rs: Pro[] = [];
  let hold: Hold[] = jget('arcus.an.p.pf', []);
  let nt = '', nq = '', nc = '';
  let per = jget('arcus.an.p.per', 'monthly');
  let pf: any = null;
  const el = h('section', { class: 'ax-sec' });

  const analyze = async (syms: string[]) => {
    const ctx = await loadCtx();
    const out: Pro[] = [], errs: string[] = [];
    await pool(syms, 4, async (s) => {
      try {
        out.push(pro(s, await daily(s, '1y'), ctx));
      } catch (e: any) {
        errs.push(s + ': ' + (e?.message || 'failed'));
      }
    });
    return { out: syms.map((s) => out.find((x) => x.ticker === ySym(s))).filter(Boolean) as Pro[], errs };
  };
  const run = async () => {
    const l = parseList(inp).slice(0, 12);
    if (!l.length) return;
    busy = true;
    err = '';
    render();
    try {
      const r = await analyze(l);
      rs = r.out;
      if (r.errs.length) err = r.errs.join(' · ');
    } catch (e: any) {
      err = T('Market context failed to load: ', 'بارگذاری زمینه‌ی بازار ناموفق بود: ') + (e?.message || '');
    } finally {
      busy = false;
    }
    render();
  };
  const addHold = () => {
    const t = ySym(nt), q = Number(nq), c = Number(nc);
    if (!/^[A-Z0-9.\-^=]{1,15}$/.test(t) || !(q > 0) || !(c >= 0)) { err = T('Ticker, quantity > 0 and cost ≥ 0 are required.', 'نماد، تعداد > ۰ و قیمت خرید ≥ ۰ لازم است.'); render(); return; }
    const cur = hold.find((h) => h.t === t);
    hold = cur ? hold.map((h) => (h.t === t ? { t, q: h.q + q, c: (h.q * h.c + q * c) / (h.q + q) } : h)) : hold.concat({ t, q, c });
    jset('arcus.an.p.pf', hold);
    nt = ''; nq = ''; nc = ''; err = '';
    render();
  };
  const runPf = async () => {
    if (!hold.length) return;
    busy = true;
    err = '';
    render();
    try {
      const bars = ({ daily: 1, weekly: 5, monthly: 21, quarterly: 63, yearly: 252 } as Record<string, number>)[per] || 21;
      const ctx = await loadCtx();
      const rows: any[] = [];
      await pool(hold, 4, async (h) => {
        try {
          const d = await daily(h.t, '2y'), c = d.bars.map((x) => x.c), price = c[c.length - 1];
          rows.push({ h, price, value: h.q * price, pnl: h.q * (price - h.c), then: c.length > bars ? h.q * c[c.length - 1 - bars] : null, an: pro(h.t, d, ctx) });
        } catch {
          rows.push({ h, err: true });
        }
      });
      const ok = rows.filter((r) => !r.err), tv = ok.reduce((a, r) => a + r.value, 0), tc = hold.reduce((a, h) => a + h.q * h.c, 0);
      const thenT = ok.filter((r) => r.then != null).reduce((a, r) => a + r.then, 0), nowT = ok.filter((r) => r.then != null).reduce((a, r) => a + r.value, 0);
      pf = { rows: hold.map((h) => rows.find((r) => r.h === h)), tv, tc, per: thenT ? (nowT / thenT - 1) * 100 : null, warn: ok.filter((r) => tv && r.value / tv > 0.3).map((r) => r.h.t + ' ' + (r.value / tv * 100).toFixed(0) + '%'), lean: { FAVORABLE: ok.filter((r) => r.an.lean === 'FAVORABLE').length, NEUTRAL: ok.filter((r) => r.an.lean === 'NEUTRAL').length, CAUTIOUS: ok.filter((r) => r.an.lean === 'CAUTIOUS').length } };
    } catch (e: any) {
      err = e?.message || 'failed';
    } finally {
      busy = false;
    }
    render();
  };

  const render = () => {
    const inpEl = h('input', { class: 'ax-in wide', value: inp, 'aria-label': 'tickers' }) as HTMLInputElement;
    inpEl.addEventListener('input', () => { inpEl.value = inpEl.value.toUpperCase(); inp = inpEl.value; jset('arcus.an.p.syms', inp); });
    inpEl.addEventListener('keydown', (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') void run(); });
    const ntInp = h('input', { class: 'ax-in', placeholder: T('Ticker', 'نماد'), value: nt }) as HTMLInputElement;
    ntInp.addEventListener('input', () => { ntInp.value = ntInp.value.toUpperCase(); nt = ntInp.value; });
    const nqInp = h('input', { class: 'ax-in', type: 'number', placeholder: T('Quantity', 'تعداد'), value: nq }) as HTMLInputElement;
    nqInp.addEventListener('input', () => { nq = nqInp.value; });
    const ncInp = h('input', { class: 'ax-in', type: 'number', placeholder: T('Cost / unit', 'قیمت خرید هر واحد'), value: nc }) as HTMLInputElement;
    ncInp.addEventListener('input', () => { nc = ncInp.value; });
    const perSel = h('select', {}, ...['daily', 'weekly', 'monthly', 'quarterly', 'yearly'].map((k) => h('option', { value: k }, k))) as HTMLSelectElement;
    perSel.value = per;
    perSel.addEventListener('change', () => { per = perSel.value; jset('arcus.an.p.per', per); });
    const kids: (Node | null)[] = [
      h('p', { class: 'sx-hint' }, T('Multi-factor lean (FAVORABLE / NEUTRAL / CAUTIOUS) for US stocks and top crypto (use -USD, e.g. BTC-USD). In the browser only the price-based factors can be computed — momentum, market context (VIX, SPY/QQQ), VIX term structure, BTC correlation — so the confidence is scaled down and the missing factors are listed. A lean describes how the data looks; it is not a buy/sell call.', 'تمایل چندعاملی (مطلوب / خنثی / محتاطانه) برای سهام آمریکا و کریپتوهای برتر (با -USD مثل BTC-USD). در مرورگر فقط عامل‌های قیمتی قابل محاسبه‌اند — مومنتوم، زمینه‌ی بازار (VIX، SPY/QQQ)، ساختار زمانی VIX، همبستگی با BTC — پس اطمینان کم می‌شود و عامل‌های ناموجود فهرست می‌شوند. تمایل یعنی داده چطور به نظر می‌رسد؛ سیگنال خرید/فروش نیست.')),
      h('div', { class: 'ax-row' }, inpEl, h('button', { type: 'button', class: 'sg-go', disabled: busy, onclick: () => { void run(); } }, busy ? '…' : '▶ ' + T('Analyze', 'آنالیز'))),
      err ? h('p', { class: 'ax-err' }, '⚠ ' + err) : null,
      ...rs.map((r) => ProCard(r, T)),
      h('h4', { class: 'ax-h' }, '💼 ' + T('Portfolio (saved in this browser only)', 'پرتفوی (فقط در همین مرورگر ذخیره می‌شود)')),
      h('div', { class: 'ax-row' }, ntInp, nqInp, ncInp, h('button', { type: 'button', class: 'ax-ghost', onclick: addHold }, '＋ ' + T('Add', 'افزودن'))),
    ];
    if (hold.length > 0) {
      kids.push(
        h('div', { class: 'ax-chips2' }, ...hold.map((hh) => h('span', {}, hh.t + ' ' + hh.q + ' @ ' + px(hh.c), ' ', h('button', { type: 'button', 'aria-label': 'remove', onclick: () => { hold = hold.filter((x) => x.t !== hh.t); jset('arcus.an.p.pf', hold); render(); } }, '✕')))),
        h('div', { class: 'ax-row' }, perSel, h('button', { type: 'button', class: 'sg-go', disabled: busy, onclick: () => { void runPf(); } }, busy ? '…' : T('Value & analyze portfolio', 'ارزش‌گذاری و آنالیز پرتفوی'))),
      );
    }
    if (pf) {
      kids.push(
        h('div', { class: 'ax-cards' },
          h('div', { class: 'ax-card' }, h('span', {}, T('Cost', 'هزینه')), h('b', {}, px(pf.tc))),
          h('div', { class: 'ax-card' }, h('span', {}, T('Value', 'ارزش')), h('b', {}, px(pf.tv))),
          h('div', { class: 'ax-card' }, h('span', {}, 'P&L'), h('b', { class: pf.tv >= pf.tc ? 'up' : 'dn' }, pc((pf.tv / pf.tc - 1) * 100, 1))),
          h('div', { class: 'ax-card' }, h('span', {}, per), h('b', {}, pc(pf.per, 1)))),
        pf.warn.length > 0 ? h('p', { class: 'sx-miss' }, '⚠ ' + T('Concentration > 30%', 'تمرکز > ۳۰٪') + ': ' + pf.warn.join(', ')) : null,
        h('p', { class: 'ax-small' }, T('Lean', 'تمایل') + ': ' + pf.lean.FAVORABLE + ' ' + T('favorable', 'مطلوب') + ' · ' + pf.lean.NEUTRAL + ' ' + T('neutral', 'خنثی') + ' · ' + pf.lean.CAUTIOUS + ' ' + T('cautious', 'محتاطانه') + ' · ' + T('Mixed currencies are not converted.', 'ارزهای مختلف تبدیل نمی‌شوند.')),
        h('div', { class: 'ax-scroll' }, h('table', { class: 'ax-t' },
          h('thead', {}, h('tr', {}, h('th', {}, T('Ticker', 'نماد')), h('th', {}, T('Qty', 'تعداد')), h('th', {}, T('Cost', 'خرید')), h('th', {}, T('Price', 'قیمت')), h('th', {}, T('Value', 'ارزش')), h('th', {}, 'P&L'), h('th', {}, T('Lean', 'تمایل')))),
          h('tbody', {}, ...pf.rows.map((r: any) => r.err
            ? h('tr', {}, h('td', {}, r.h.t), h('td', { colspan: 6 }, T('no data', 'داده نیست')))
            : h('tr', {}, h('td', {}, h('b', {}, r.h.t)), h('td', {}, String(r.h.q)), h('td', {}, px(r.h.c)), h('td', {}, px(r.price)), h('td', {}, px(r.value)), h('td', { class: r.pnl >= 0 ? 'up' : 'dn' }, px(r.pnl)), h('td', { class: leanCls(r.an.lean) }, r.an.lean + ' ' + r.an.confidence + '%')))))),
      );
    }
    el.replaceChildren(...kids.filter((x): x is Node => x !== null));
  };

  const onLang = () => render();
  window.addEventListener('arcus:lang', onLang);
  render();
  return {
    el,
    dispose: () => {
      window.removeEventListener('arcus:lang', onLang);
      el.remove();
    },
  };
}

/* ---------- 5. Analysis (technical review + manual fundamentals) ---------- */
function AnSec(T: TT): { el: HTMLElement; dispose: () => void } {
  let sym = jget('arcus.an.a.sym', 'AAPL');
  let inp = sym;
  let fund: Record<string, Fund> = jget('arcus.an.a.fund', {});
  let d: Daily | null = null;
  let err = '';
  let busy = false;
  let focusFk: string | null = null;
  const el = h('section', { class: 'ax-sec' });

  const run = async () => {
    busy = true;
    err = '';
    render();
    try {
      const x = await daily(inp, '2y');
      d = x;
      sym = ySym(inp);
      jset('arcus.an.a.sym', sym);
    } catch (e: any) {
      err = e?.message || 'failed';
      d = null;
    } finally {
      busy = false;
    }
    render();
  };

  const render = () => {
    const t = d && d.bars.length > 30 ? tech(d.bars) : null;
    const key = ySym(inp);
    const f = fund[key] || {};
    const setF = (k: keyof Fund, v: string) => {
      fund = { ...fund, [key]: { ...f, [k]: v === '' ? undefined : Number(v) } };
      jset('arcus.an.a.fund', fund);
      focusFk = k;
      render();
    };
    const rows = fundRows(f);
    const F = (k: keyof Fund, en: string, fa: string, ph: string) => {
      const i = h('input', { type: 'number', step: 'any', placeholder: ph, value: f[k] != null ? String(f[k]) : '', 'data-fk': k }) as HTMLInputElement;
      i.addEventListener('input', () => setF(k, i.value));
      return h('label', { class: 'ax-fl' }, T(en, fa), ' ', i);
    };
    const inpEl = h('input', { class: 'ax-in', value: inp, placeholder: 'AAPL · 0700.HK · 600519.SS', 'aria-label': 'ticker' }) as HTMLInputElement;
    inpEl.addEventListener('input', () => { inpEl.value = inpEl.value.toUpperCase(); inp = inpEl.value; });
    inpEl.addEventListener('keydown', (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') void run(); });
    const kids: (Node | null)[] = [
      h('p', { class: 'sx-hint' }, T('Structured report: trend, momentum, support / resistance, patterns, risk, bull / bear case. Technicals are computed from Yahoo daily candles. Fundamentals can\'t be fetched in the browser — type the numbers you have (they\'re saved per ticker) and they\'re assessed against rule-of-thumb benchmarks.', 'گزارش ساختارمند: روند، مومنتوم، حمایت/مقاومت، الگوها، ریسک، سناریوی صعودی/نزولی. تکنیکال از کندل‌های روزانه‌ی Yahoo محاسبه می‌شود. بنیادی‌ها در مرورگر قابل دریافت نیست — اعدادی که داری را وارد کن (برای هر نماد ذخیره می‌شود) و با معیارهای سرانگشتی سنجیده می‌شوند.')),
      h('div', { class: 'ax-row' }, inpEl, h('button', { type: 'button', class: 'sg-go', disabled: busy, onclick: () => { void run(); } }, busy ? '…' : '▶ ' + T('Analyze', 'آنالیز'))),
      err ? h('p', { class: 'ax-err' }, '⚠ ' + err) : null,
    ];
    if (d && t) {
      kids.push(
        h('article', { class: 'ax-rep' },
          h('h3', {}, d.meta.name || key, ' ', h('small', {}, '(' + key + (d.meta.exchange ? ' · ' + d.meta.exchange : '') + ')')),
          h('p', { class: 'ax-small' }, T('Data as of', 'داده تا') + ' ' + t.asof + ' · ' + T('analysis date', 'تاریخ آنالیز') + ' ' + new Date().toISOString().slice(0, 10)),
          h('div', { class: 'ax-cards' },
            h('div', { class: 'ax-card' }, h('span', {}, T('Overall (technical)', 'کلی (تکنیکال)')), h('b', { class: t.assessment === 'Favorable' ? 'up' : t.assessment === 'Cautious' ? 'dn' : '' }, t.assessment)),
            h('div', { class: 'ax-card' }, h('span', {}, T('Risk level', 'سطح ریسک')), h('b', {}, t.risk)),
            h('div', { class: 'ax-card' }, h('span', {}, T('Price', 'قیمت')), h('b', {}, px(t.price) + ' ' + (d.meta.currency || ''))),
            h('div', { class: 'ax-card' }, h('span', {}, '1m / 3m / 1y'), h('b', {}, pc(t.r1m == null ? null : t.r1m * 100, 0) + ' / ' + pc(t.r3m == null ? null : t.r3m * 100, 0) + ' / ' + pc(t.r1y == null ? null : t.r1y * 100, 0)))),
          h('h4', { class: 'ax-h' }, T('Technical analysis', 'تحلیل تکنیکال')),
          h('ul', { class: 'ax-ul' },
            h('li', {}, h('b', {}, T('Trend', 'روند') + ':'), ' ', t.trend, t.cross ? ' — ' + t.cross : ''),
            h('li', {}, h('b', {}, '50DMA / 200DMA:'), ' ', px(t.sma50) + ' / ' + px(t.sma200)),
            h('li', {}, h('b', {}, 'RSI(14):'), ' ', n2(t.rsi, 0), t.rsi != null && (t.rsi > 70 ? ' (' + T('overbought', 'اشباع خرید') + ')' : t.rsi < 30 ? ' (' + T('oversold', 'اشباع فروش') + ')' : '')),
            h('li', {}, h('b', {}, 'MACD:'), ' ', n2(t.macd.line, 2) + ' / ' + T('signal', 'سیگنال') + ' ' + n2(t.macd.sig, 2) + ' / ' + T('hist', 'هیستوگرام') + ' ' + n2(t.macd.hist, 2) + (t.macd.hist > 0 && t.macd.prevHist <= 0 ? ' — ' + T('bullish cross just now', 'تقاطع صعودی همین الان') : t.macd.hist < 0 && t.macd.prevHist >= 0 ? ' — ' + T('bearish cross just now', 'تقاطع نزولی همین الان') : '')),
            h('li', {}, h('b', {}, T('52-week range', 'محدوده ۵۲ هفته') + ':'), ' ', px(t.lo52) + ' – ' + px(t.hi52) + ' (' + n2(t.pos * 100, 0) + '%)'),
            h('li', {}, h('b', {}, T('Support', 'حمایت') + ':'), ' ', t.sup.length ? t.sup.map((l) => px(l.price) + ' (' + l.touches + '×)').join(' · ') : '—'),
            h('li', {}, h('b', {}, T('Resistance', 'مقاومت') + ':'), ' ', t.res.length ? t.res.map((l) => px(l.price) + ' (' + l.touches + '×)').join(' · ') : '—'),
            h('li', {}, h('b', {}, T('Patterns', 'الگوها') + ':'), ' ', t.patterns.join(' · '))),
          h('h4', { class: 'ax-h' }, T('Fundamentals (manual input)', 'بنیادی (ورودی دستی)')),
          h('div', { class: 'ax-fg' }, F('pe', 'P/E', 'P/E', 'e.g. 24'), F('indPe', 'Industry P/E', 'P/E صنعت', 'e.g. 22'), F('pb', 'P/B', 'P/B', 'e.g. 3.1'), F('roe', 'ROE %', 'ROE ٪', 'e.g. 18'), F('growth', 'Revenue growth %', 'رشد درآمد ٪', 'e.g. 9'), F('margin', 'Net margin %', 'حاشیه سود خالص ٪', 'e.g. 14'), F('de', 'Debt/Equity', 'بدهی/حقوق صاحبان', 'e.g. 0.8')),
          rows.length > 0
            ? h('div', { class: 'ax-scroll' }, h('table', { class: 'ax-t' },
                h('thead', {}, h('tr', {}, h('th', {}, T('Metric', 'شاخص')), h('th', {}, T('Value', 'مقدار')), h('th', {}, T('Assessment', 'ارزیابی')))),
                h('tbody', {}, ...rows.map((r) => h('tr', {}, h('td', {}, r.k), h('td', {}, r.v), h('td', { class: r.tone === 'g' ? 'up' : r.tone === 'r' ? 'dn' : '' }, r.a))))))
            : h('p', { class: 'ax-small' }, T('No fundamentals entered — the report above is technical only.', 'بنیادی وارد نشده — گزارش بالا فقط تکنیکال است.')),
          h('p', { class: 'ax-small' }, T('Benchmarks vary by industry; compare with the company\'s own history and peers.', 'معیارها بین صنایع فرق می‌کند؛ با تاریخچه‌ی خود شرکت و رقبا مقایسه کن.')),
          h('h4', { class: 'ax-h' }, T('Risk factors', 'عوامل ریسک')),
          h('ul', { class: 'ax-ul' }, ...t.risks.map((r) => h('li', {}, r))),
          h('div', { class: 'ax-two' },
            h('div', {}, h('h4', { class: 'ax-h up' }, T('Bull case', 'سناریوی صعودی')), h('ul', { class: 'ax-ul' }, ...t.bull.map((r) => h('li', {}, r)))),
            h('div', {}, h('h4', { class: 'ax-h dn' }, T('Bear case', 'سناریوی نزولی')), h('ul', { class: 'ax-ul' }, ...t.bear.map((r) => h('li', {}, r))))),
          h('p', { class: 'ax-small' }, T('\'Overall\' describes how the technical numbers look — it is not a buy/sell instruction and has no price target.', '«کلی» توصیف ظاهر اعداد تکنیکال است — دستور خرید/فروش نیست و هدف قیمتی ندارد.')),
        ),
      );
    }
    el.replaceChildren(...kids.filter((x): x is Node => x !== null));
    if (focusFk) {
      const i = el.querySelector<HTMLInputElement>('[data-fk="' + focusFk + '"]');
      if (i) {
        i.focus();
        const n = i.value.length;
        i.setSelectionRange(n, n);
      }
      focusFk = null;
    }
  };

  const onLang = () => render();
  window.addEventListener('arcus:lang', onLang);
  render();
  return {
    el,
    dispose: () => {
      window.removeEventListener('arcus:lang', onLang);
      el.remove();
    },
  };
}

export type AnalysisTabProps = {
  syms: { symbol: string; base: string; ex: string; market: string }[];
  onExtra?: (x: { ready: Sig2[]; watch: Sig2[] }) => void;
};

export function AnalysisTab(p: AnalysisTabProps): { el: HTMLElement; dispose: () => void } {
  let fa = getLang() === 'fa';
  const T: TT = (a: string, b: string) => (fa ? b : a);
  let sec: Sec = jget('arcus.an.sec', 'burst');
  // universe = the symbols of the exchanges that are switched on in the app: stocks and crypto.
  // When the app has no stock exchange at all (crypto-only), fall back to the starter stock list.
  let scope: 'stocks' | 'all' = jget('arcus.an.scope', 'stocks');
  const exs = Array.from(new Set(p.syms.map((x) => x.ex)));
  const calcUni = () => {
    const pick = p.syms.filter((x) => x.market === 'Stocks' || (scope === 'all' && x.market === 'Crypto'));
    const out = Array.from(new Set(pick.map((x) => (x.market === 'Crypto' ? x.base + '-USD' : x.base))));
    if (out.length) return out;
    return p.syms.some((x) => x.market === 'Stocks') ? [] : parseList(STARTER);
  };
  let uni: string[] = calcUni();
  const uniRef = { current: uni };
  const setScope = (v: 'stocks' | 'all') => {
    scope = v;
    jset('arcus.an.scope', scope);
    uni = calcUni();
    uniRef.current = uni;
    render();
  };
  const setSec = (v: Sec) => {
    sec = v;
    jset('arcus.an.sec', sec);
    switchSec();
    render();
  };
  const tabs: [Sec, string, string][] = [
    ['burst', '🚀 Momentum Burst', '🚀 مومنتوم بِرست'],
    ['market', '📈 Market Pro', '📈 بازار (Pro)'],
    ['corr', '🔗 Correlation', '🔗 همبستگی'],
    ['pro', '🧮 Analysis Pro', '🧮 آنالیز Pro'],
    ['an', '🔬 Analysis', '🔬 آنالیز'],
  ];
  // ---- auto-scan -> Agent (Momentum Burst / Analysis Pro). Runs while the app is open, even when this tab is hidden. ----
  let autoOn: boolean = jget('arcus.an.auto.on', false);
  let autoSrc: AutoSrc[] = jget('arcus.an.auto.src', ['burst', 'pro']);
  let autoSt: { at: number; n: number; r: number; w: number; failed: number; allow: boolean } | null = jget('arcus.an.auto.st', null);
  let autoBusy: { d: number; n: number } | null = null;
  let autoErr = '';
  const onExtraRef = { current: p.onExtra };
  onExtraRef.current = p.onExtra;
  let busyRef = false;
  let autoFirst: number | null = null;
  let autoTimer: number | null = null;
  const runAuto = async () => {
    if (busyRef) return;
    const custom = parseList(jget<string>('arcus.an.b.syms', ''));
    const list = (custom.length ? custom : uniRef.current).slice(0, 300);
    if (!list.length || !autoSrc.length) return;
    busyRef = true;
    autoErr = '';
    autoBusy = { d: 0, n: list.length };
    render();
    try {
      const r = await autoScan(list, autoSrc, (d, n) => { autoBusy = { d, n }; render(); });
      if (r.failed === list.length) throw new Error('no data');
      onExtraRef.current?.({ ready: r.ready, watch: r.watch });
      const st = { at: Date.now(), n: r.n, r: r.ready.length, w: r.watch.length, failed: r.failed, allow: r.allow };
      autoSt = st;
      jset('arcus.an.auto.st', st);
    } catch (e: any) {
      autoErr = (e?.message || 'failed') + ' — ' + T('data sources unreachable; will retry', 'منابع داده در دسترس نیست؛ دوباره تلاش می‌شود');
    } finally {
      busyRef = false;
      autoBusy = null;
    }
    render();
  };
  const runRef = { current: runAuto };
  const stopAuto = () => {
    if (autoFirst != null) window.clearTimeout(autoFirst);
    if (autoTimer != null) window.clearInterval(autoTimer);
    autoFirst = null;
    autoTimer = null;
  };
  const startAuto = () => {
    stopAuto();
    if (!autoOn) return;
    autoFirst = window.setTimeout(() => runRef.current(), 1500);
    autoTimer = window.setInterval(() => runRef.current(), 30 * 60 * 1000);
  };
  const toggleSrc = (s: AutoSrc) => {
    autoSrc = autoSrc.includes(s) ? autoSrc.filter((x) => x !== s) : [...autoSrc, s];
    jset('arcus.an.auto.src', autoSrc);
    startAuto();
    render();
  };

  const el = h('div', { class: 'ax' });
  const secHost = h('div', {});
  let curSec: { el: HTMLElement; dispose: () => void } | null = null;
  const switchSec = () => {
    curSec?.dispose();
    curSec = null;
    const inst = sec === 'burst' ? BurstSec(T, uni) : sec === 'market' ? MarketSec(T) : sec === 'corr' ? CorrSec(T, uni) : sec === 'pro' ? ProSec(T) : AnSec(T);
    curSec = inst;
    secHost.replaceChildren(inst.el);
  };

  const render = () => {
    const kids: (Node | null)[] = [
      h('div', { class: 'ax-auto' },
        h('button', { type: 'button', role: 'switch', 'aria-checked': String(autoOn), class: 'sg-sw' + (autoOn ? ' on' : ''), title: T('Auto-scan → Agent', 'اسکن خودکار ← ایجنت'), onclick: () => { autoOn = !autoOn; jset('arcus.an.auto.on', autoOn); startAuto(); render(); } }, h('i', {})),
        h('b', {}, T('Auto-scan → Agent', 'اسکن خودکار ← ایجنت')),
        (() => {
          const i = h('input', { type: 'checkbox' }) as HTMLInputElement;
          i.checked = autoSrc.includes('burst');
          i.addEventListener('change', () => toggleSrc('burst'));
          return h('label', {}, i, ' Momentum Burst');
        })(),
        (() => {
          const i = h('input', { type: 'checkbox' }) as HTMLInputElement;
          i.checked = autoSrc.includes('pro');
          i.addEventListener('change', () => toggleSrc('pro'));
          return h('label', {}, i, ' Analysis Pro');
        })(),
        h('button', { type: 'button', class: 'ax-ghost', disabled: !!autoBusy, onclick: () => { void runAuto(); } }, autoBusy ? autoBusy.d + '/' + autoBusy.n + '…' : '🔍 ' + T('Scan now', 'اسکن همین حالا')),
        autoSt ? h('span', { class: 'ax-small' }, T('Last', 'آخرین') + ' ' + new Date(autoSt.at).toLocaleTimeString() + ' · ' + autoSt.n + ' ' + T('symbols', 'نماد') + ' · 👁 ' + autoSt.w + ' · ✅ ' + autoSt.r + (autoSt.failed ? ' · ⚠ ' + autoSt.failed : '') + ' · ' + T('market gate', 'فیلتر بازار') + ' ' + (autoSt.allow ? T('open', 'باز') : T('closed', 'بسته'))) : null),
      autoOn ? h('p', { class: 'ax-small' }, T('Scans the symbols of your switched-on exchanges (or the Momentum Burst list if you typed one). Daily candles, long-only, every 30 min while the app is open. WATCH first; READY only after a CLOSED daily candle confirms and SPY/QQQ are above their 50DMA. Signals appear in the Agent tab tagged with the section name, with the same sound + notification alarms.', 'نمادهای صرافی‌های روشن را اسکن می‌کند (یا لیست Momentum Burst اگر خودت نوشته‌ای). کندل روزانه، فقط خرید، هر ۳۰ دقیقه تا وقتی برنامه باز است. اول واچ‌لیست؛ آماده فقط بعد از تأیید کندل روزانه‌ی بسته‌شده و وقتی SPY/QQQ بالای ۵۰DMA باشند. سیگنال‌ها در تب Agent با برچسب نام بخش می‌آیند، با همان هشدار صدا + اعلان.')) : null,
      autoErr ? h('p', { class: 'ax-err' }, '⚠ ' + autoErr) : null,
      h('p', { class: 'ax-small' }, T('Universe', 'دامنه') + ': ', exs.length ? exs.join(' + ') : T('no exchange switched on', 'هیچ صرافی‌ای روشن نیست'), ' · ' + uni.length + ' ', T('symbols', 'نماد'), ' · ',
        h('span', { class: 'sg-chips' },
          h('button', { type: 'button', class: scope === 'stocks' ? 'on' : '', onclick: () => setScope('stocks') }, T('Stocks', 'سهام')),
          h('button', { type: 'button', class: scope === 'all' ? 'on' : '', onclick: () => setScope('all') }, T('Stocks + crypto', 'سهام + کریپتو'))),
        ' ', T('— only the exchanges you switched on in Market are used.', '— فقط صرافی‌هایی که در بازار روشن کرده‌ای استفاده می‌شود.')),
      h('div', { class: 'sg-tabs ax-tabs', role: 'tablist' },
        ...tabs.map(([id, en, f]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(sec === id), class: sec === id ? 'on' : '', onclick: () => setSec(id) }, fa ? f : en))),
      secHost,
      h('p', { class: 'ax-disc' }, T('Research / education only — not financial advice. Yahoo data can be delayed or incomplete; past behaviour does not predict the future.', 'فقط برای پژوهش و آموزش — توصیه‌ی مالی نیست. داده‌ی Yahoo ممکن است تأخیر یا نقص داشته باشد؛ رفتار گذشته آینده را تضمین نمی‌کند.')),
    ];
    el.replaceChildren(...kids.filter((x): x is Node => x !== null));
  };

  const onLang = () => { fa = getLang() === 'fa'; render(); };
  window.addEventListener('arcus:lang', onLang);
  switchSec();
  render();
  startAuto();
  return {
    el,
    dispose: () => {
      stopAuto();
      curSec?.dispose();
      window.removeEventListener('arcus:lang', onLang);
      el.remove();
    },
  };
}
