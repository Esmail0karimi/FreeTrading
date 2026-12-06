/* Order-book tab section: symbols that look like they are in an accumulation zone, a distribution zone, or squeezed into a tight box.
   Ported from arcus-alert qfex (zonespanel.tsx) — rendered with the DOM helper instead of React. */
import { FA_NAME } from '../data/agent';
import { closedRows } from '../data/engine';
import { getLang } from '../data/lang';
import { detectZone, ZoneHit, ZoneKind } from '../data/zones';
import type { QCandle } from '../data/qy';
import type { AgSym } from '../data/agentfeed';
import { h } from './dom';

const fmt = (v: number) => (v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(3) : v.toPrecision(4));
const jget = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const jset = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export function ZonesPanel(p: { syms: AgSym[]; fetchCandles: (symbol: string, tf: string, signal: AbortSignal) => Promise<QCandle[]>; onOpenChart?: (symbol: string, tf: string, setup: null) => boolean }): { el: HTMLElement; dispose: () => void } {
  let fa = getLang() === 'fa';
  const T = (en: string, f: string) => (fa ? f : en);
  let tf: '4h' | '1d' = jget('arcus.zn.tf', '4h');
  let kinds: Record<ZoneKind, boolean> = jget('arcus.zn.kinds', { acc: true, dist: true, box: true });
  let res: Record<string, { at: number; hits: ZoneHit[]; n: number; failed: number }> = jget('arcus.zn.res', {});
  let prog: { done: number; total: number } | null = null;
  let open = true;
  let ctl: AbortController | null = null;
  const symsRef = { current: p.syms };
  const fetchRef = { current: p.fetchCandles };
  const label = (k: ZoneKind) => (k === 'acc' ? T('Accumulation', 'انباشت') : k === 'dist' ? T('Distribution', 'توزیع') : T('Compression box', 'فشرده در باکس'));

  const el = h('section', { class: 'zn' });

  const scan = async () => {
    if (prog) return;
    const list = symsRef.current;
    if (!list.length) return;
    const c = (ctl = new AbortController());
    const hits: ZoneHit[] = [];
    let i = 0, done = 0, failed = 0;
    prog = { done: 0, total: list.length };
    render();
    const worker = async () => {
      while (!c.signal.aborted) {
        const k = i++;
        if (k >= list.length) return;
        const s = list[k];
        try {
          const rows = closedRows(await fetchRef.current(s.symbol, tf, c.signal), tf, Date.now());
          const z = rows.length ? detectZone(rows) : null;
          if (!rows.length) failed++;
          else if (z) hits.push({ ...z, symbol: s.symbol, base: s.base, ex: s.ex, market: s.market, tf, lastTime: rows[rows.length - 1].time });
        } catch (e: any) {
          if (e?.name === 'AbortError') return;
          failed++;
        }
        done++;
        if (done % 5 === 0 || done === list.length) { prog = { done, total: list.length }; render(); }
      }
    };
    await Promise.all(Array.from({ length: 8 }, () => worker()));
    prog = null;
    render();
    if (c.signal.aborted) return;
    hits.sort((a, b) => b.score - a.score);
    const next = { ...res, [tf]: { at: Date.now(), hits: hits.slice(0, 150), n: list.length, failed } };
    res = next;
    jset('arcus.zn.res', next);
    render();
  };

  const render = () => {
    el.setAttribute('dir', fa ? 'rtl' : 'ltr');
    const cur = res[tf];
    const shown = (cur?.hits || []).filter((x) => x.kinds.some((k) => kinds[k]));
    const cnt = (k: ZoneKind) => (cur?.hits || []).filter((x) => x.kinds.includes(k)).length;
    const head = h('header', { class: 'zn-h', role: 'button', tabindex: '0', onclick: () => { open = !open; render(); } },
        h('b', {}, '🧭 ' + T('Accumulation / Distribution / Compression', 'انباشت / توزیع / فشردگی')),
        h('span', {}, cur ? shown.length + ' ' + T('symbols', 'نماد') + ' · ' + new Date(cur.at).toLocaleTimeString() : T('not scanned', 'اسکن نشده')),
        h('i', {}, open ? '▴' : '▾'));
    const body = open ? h('div', { class: 'zn-b' },
        h('div', { class: 'zn-bar' },
          h('span', { class: 'sg-chips' }, ...(['4h', '1d'] as const).map((t) => h('button', { type: 'button', class: tf === t ? 'on' : '', onclick: () => { tf = t; jset('arcus.zn.tf', tf); render(); } }, t.toUpperCase()))),
          h('span', { class: 'sg-chips' }, ...(['acc', 'dist', 'box'] as ZoneKind[]).map((k) => h('button', { type: 'button', class: kinds[k] ? 'on' : '', onclick: () => { kinds = { ...kinds, [k]: !kinds[k] }; jset('arcus.zn.kinds', kinds); render(); } }, label(k), cur ? ' ' + cnt(k) : ''))),
          h('button', { type: 'button', class: 'sg-go', disabled: !!prog, onclick: () => { void scan(); } }, prog ? prog.done + '/' + prog.total : '🔍 ' + T('Scan', 'اسکن'))),
        !cur ? h('p', { class: 'sx-hint' }, T('Press Scan: it reads the last closed candles of every symbol on the exchanges switched on and lists the ones sitting in a sideways box after a decline (accumulation), after a rally (distribution), or squeezed tight (compression).', 'اسکن را بزن: کندل‌های بسته‌شده‌ی همه‌ی نمادهای صرافی‌های روشن را می‌خواند و آن‌هایی را فهرست می‌کند که بعد از ریزش در یک باکس خنثی‌اند (انباشت)، بعد از رشد در باکس‌اند (توزیع)، یا فشرده شده‌اند.')) : null,
        cur && !shown.length ? h('p', { class: 'sx-hint' }, T('Nothing matches right now.', 'فعلاً موردی نیست.')) : null,
        h('div', { class: 'zn-list' }, ...shown.map((x) =>
          h('div', { class: 'zn-row', role: 'button', tabindex: '0', title: T('Open chart', 'باز کردن چارت'), onclick: () => p.onOpenChart?.(x.symbol, x.tf, null) },
            h('b', {}, fa ? FA_NAME[x.base] || x.base : x.base),
            h('span', { class: 'zn-tags' }, ...x.kinds.map((k) => h('em', { class: k }, label(k)))),
            h('span', { class: 'zn-box', title: T('Price position inside the box', 'جای قیمت داخل باکس') }, h('i', { style: { left: Math.min(98, Math.max(0, x.pos * 100)) + '%' } })),
            h('small', {}, fmt(x.lo) + ' – ' + fmt(x.hi) + ' · ' + x.bars + ' ' + T('candles', 'کندل')),
            h('small', {}, (x.prior >= 0 ? '▲' : '▼') + ' ' + Math.abs(x.prior).toFixed(0) + '% ' + T('before', 'قبلش') + ' · ' + T('vol up/down', 'حجم صعودی/نزولی') + ' ' + x.tilt.toFixed(2) + ' · ' + T('squeeze', 'فشردگی') + ' ' + x.squeeze.toFixed(2)),
            h('span', { class: 'zn-sc' }, String(x.score))))),
        h('p', { class: 'sx-hint' }, T('Heuristic, from closed candles: a sideways box, what came before it, volume on up vs down candles, and ATR shrinking. It flags candidates to inspect — a box can break either way. Not advice.', 'ابتکاری و از کندل بسته‌شده: باکس خنثی، حرکت قبل از آن، حجم کندل‌های صعودی در برابر نزولی و کوچک‌شدن ATR. فقط کاندیدا نشان می‌دهد — باکس به هر دو سمت می‌تواند بشکند. توصیه نیست.') + (cur && cur.failed ? ' ' + T('Symbols without enough history', 'نمادهای بدون تاریخچه‌ی کافی') + ': ' + cur.failed + '.' : '')),
    ) : null;
    el.replaceChildren(...([head, body] as (Node | null)[]).filter((x): x is Node => x !== null));
  };

  const onLang = () => { fa = getLang() === 'fa'; render(); };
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
