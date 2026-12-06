/* News tab: this week's market-moving events, colour-coded by importance, with who they affect.
   Ported from arcus-alert qfex (news.tsx) — rendered with the DOM helper instead of React. */
import { NewsEv, NewsResult, cachedNews, fetchNews } from '../data/newsdata';
import { openReport, rateFa } from './report';
import { dloc, faText, getLang, setLang } from '../data/lang';
import { h } from './dom';

const COL: Record<string, string> = { High: '#f23645', Medium: '#ff9800', Low: '#f2c94c', Holiday: '#6f86a3' };
const IMP_FA: Record<string, string> = { High: 'زیاد', Medium: 'متوسط', Low: 'کم', Holiday: 'تعطیل' };
const SCOPE_ICON: Record<string, string> = { all: '🌍', currency: '💱', symbol: '📈' };

const rateSafe = (r: any) => {
  try {
    return rateFa(r);
  } catch {
    return r?.hintText ?? '';
  }
};
const rel = (t: number, now: number, fa: boolean) => {
  const m = Math.round((t - now) / 60000),
    a = Math.abs(m);
  const s = fa
    ? a >= 1440 ? Math.floor(a / 1440) + ' روز و ' + Math.floor((a % 1440) / 60) + ' ساعت' : a >= 60 ? Math.floor(a / 60) + ' ساعت و ' + (a % 60) + ' دقیقه' : a + ' دقیقه'
    : a >= 1440 ? Math.floor(a / 1440) + 'd ' + Math.floor((a % 1440) / 60) + 'h' : a >= 60 ? Math.floor(a / 60) + 'h ' + (a % 60) + 'm' : a + 'm';
  return fa ? (m >= 0 ? s + ' دیگر' : s + ' پیش') : m >= 0 ? 'in ' + s : s + ' ago';
};

const inSub = (e: NewsEv, sub: 'stocks' | 'forex') => (sub === 'stocks' ? e.kind === 'earnings' : e.kind !== 'earnings');
const okImp = (e: NewsEv, imp: string) => (imp === 'All' ? true : imp === 'High' ? e.impact === 'High' : imp === 'High+Medium' ? e.impact === 'High' || e.impact === 'Medium' : true);

export function News(p: { trackedBases: Set<string>; onOpen: (base: string) => void }): { el: HTMLElement; dispose: () => void } {
  let fa = getLang() === 'fa';
  const T = (en: string, f: string) => (fa ? f : en);
  const X = (s: string) => (fa ? faText(s) : s);
  let res: NewsResult | null = cachedNews();
  let busy = false;
  let now = Date.now();
  let imp: string = localStorage.getItem('arcus.news.imp') || 'High+Medium';
  let sub: 'stocks' | 'forex' = (localStorage.getItem('arcus.news.sub') === 'stocks' ? 'stocks' : 'forex') as 'stocks' | 'forex';
  let cur: string = 'all';
  const setSub = (v: 'stocks' | 'forex') => {
    sub = v;
    try { localStorage.setItem('arcus.news.sub', v); } catch {}
  };
  const setImpact = (v: string) => {
    imp = v;
    try { localStorage.setItem('arcus.news.imp', v); } catch {}
  };

  const load = (force = false) => {
    busy = true;
    render();
    fetchNews(p.trackedBases, undefined, (r) => {
      res = !res || r.list.some((e) => e.source !== 'Fed calendar (built-in)') ? r : { ...res, status: r.status };
      render();
    }, force)
      .then((r) => { res = r; })
      .catch(() => {})
      .finally(() => { busy = false; render(); });
  };

  const shown = () => (res?.list || []).filter((e) => inSub(e, sub) && okImp(e, imp) && (sub === 'stocks' || cur === 'all' || e.currency === cur || (cur === 'USD' && e.scope === 'all')));
  const dirOf = (e: NewsEv) => {
    const a = parseFloat(String(e.actual ?? '').replace(/[^0-9.\-]/g, '')),
      f = parseFloat(String(e.forecast ?? '').replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(a) && Number.isFinite(f) ? (a > f ? 'up' : a < f ? 'dn' : 'eq') : '';
  };

  const el = h('div', { class: 'news-tab' });

  const render = () => {
    el.className = 'news-tab' + (fa ? ' fa' : '');
    el.setAttribute('dir', fa ? 'rtl' : 'ltr');
    const list = res?.list || [];
    const counts = { stocks: list.filter((e) => e.kind === 'earnings').length, forex: list.filter((e) => e.kind !== 'earnings').length };
    const next = list.find((e) => e.kind !== 'earnings' && e.t > now && e.impact === 'High');
    const st = list.filter((e) => e.kind === 'earnings');
    const nextStock = st.find((e) => e.t > now) || st[st.length - 1];
    const shownList = shown();
    const m = new Map<string, NewsEv[]>();
    const ordered = [...shownList].sort((x, y) => {
      const px = x.t < now ? 1 : 0, py = y.t < now ? 1 : 0;
      if (px !== py) return px - py;
      return px ? y.t - x.t : x.t - y.t;
    });
    for (const e of ordered) {
      const k = new Date(e.t).toLocaleDateString(dloc(fa), { weekday: 'long', month: 'short', day: 'numeric' });
      (m.get(k) || m.set(k, []).get(k)!).push(e);
    }
    const byDay = [...m.entries()];
    const todayKey = new Date(now).toLocaleDateString(dloc(fa), { weekday: 'long', month: 'short', day: 'numeric' });
    const CURS = ['all', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'CNY'];
    const out: (Node | null)[] = [];
    out.push(
      h('div', { class: 'heading' },
        h('div', {}, h('small', {}, T('CALENDAR', 'تقویم')), h('h1', {}, T('News', 'اخبار'))),
        h('div', { class: 'news-head-btns' },
          h('button', { class: 'secondary', title: 'English / فارسی', onclick: () => setLang(fa ? 'en' : 'fa') }, fa ? 'EN' : 'فا'),
          h('button', { class: 'secondary', disabled: busy, onclick: () => load(true) }, busy ? T('Loading…', 'در حال بارگذاری…') : T('⟳ Refresh', '⟳ به‌روزرسانی')))),
      h('div', { class: 'news-subtabs' },
        h('button', { class: sub === 'forex' ? 'on' : '', onclick: () => { setSub('forex'); render(); } }, '💱 ', T('Currencies & economy', 'ارزها و اقتصاد'), ' ', h('small', {}, 'ForexFactory'), ' ', h('i', {}, String(counts.forex))),
        h('button', { class: sub === 'stocks' ? 'on' : '', onclick: () => { setSub('stocks'); render(); } }, '📈 ', T('Stocks', 'سهام'), ' ', h('small', {}, T('earnings', 'گزارش سود')), ' ', h('i', {}, String(counts.stocks)))),
    );
    if (sub === 'forex' && next) {
      out.push(h('div', { class: 'news-next', style: { borderColor: COL.High } },
        h('b', { style: { color: COL.High } }, T('Next big event', 'رویداد مهم بعدی')), ' · ', X(next.title), ' ', h('em', {}, rel(next.t, now, fa)), ' · ', h('span', {}, X(next.scopeText))));
    }
    if (sub === 'forex' && res?.rates) {
      out.push(h('div', { class: 'news-rates' },
        h('b', {}, T('Fed rate path (rough)', 'مسیر نرخ بهره فدرال (تقریبی)')), ' · ',
        String((fa ? rateSafe(res.rates) : res.rates.hintText) ?? '').replace(fa ? / برآورد تقریبی است.*$/ : / Rough estimate, not CME FedWatch.*$/, ''), ' ',
        h('a', { href: 'https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html', target: '_blank', rel: 'noreferrer' }, 'CME FedWatch ↗')));
    }
    if (sub === 'stocks' && nextStock) {
      const ns = nextStock;
      out.push(h('div', { class: 'news-next stock', style: { borderColor: COL[ns.impact] } },
        h('b', { style: { color: COL[ns.impact] } }, ns.t > now ? T('Next stock event', 'رویداد بعدی سهام') : T('Latest stock event', 'آخرین رویداد سهام')), ' · ', X(ns.title), ' ', h('em', {}, rel(ns.t, now, fa)),
        ns.symbol ? h('button', { onclick: () => openReport({ symbol: ns.symbol! }) }, T('Report table', 'جدول گزارش')) : null));
    }
    out.push(
      h('div', { class: 'news-filters' },
        h('div', { class: 'news-chips' }, h('span', {}, T('Importance', 'اهمیت')),
          ...([['High', T('High', 'زیاد')], ['High+Medium', T('High + Medium', 'زیاد + متوسط')], ['All', T('All', 'همه')]] as [string, string][]).map(([v, l]) =>
            h('button', { class: imp === v ? 'on' : '', onclick: () => { setImpact(v); render(); } }, l))),
        sub === 'forex' ? h('div', { class: 'news-chips' }, h('span', {}, T('Currency', 'ارز')),
          ...CURS.map((c) => h('button', { class: cur === c ? 'on' : '', onclick: () => { cur = c; render(); } }, c === 'all' ? T('All', 'همه') : c))) : null,
        h('div', { class: 'news-legend' },
          ...['High', 'Medium', 'Low'].map((k) => h('span', {}, h('i', { style: { background: COL[k] } }), ' ', X(k))))),
    );
    if (!res && busy) out.push(h('div', { class: 'empty' }, T('Loading the calendar…', 'در حال بارگذاری تقویم…')));
    if (res && !shownList.length) out.push(h('div', { class: 'empty' }, sub === 'stocks' && !p.trackedBases.size ? T('No stocks in your lists yet.', 'هنوز سهمی در لیست‌های شما نیست.') : T('No events match these filters. Try “All” importance.', 'رویدادی با این فیلترها پیدا نشد. اهمیت «همه» را امتحان کنید.')));
    out.push(
      h('div', { class: 'news-table' },
        ...byDay.map(([day, evs]) =>
          h('section', { class: 'news-day' + (day === todayKey ? ' today' : '') },
            h('h3', {}, day, day === todayKey ? h('em', {}, T('today', 'امروز')) : null),
            h('div', { class: 'nt-head' },
              h('span', {}),
              h('span', {}, sub === 'stocks' ? T('Symbol', 'نماد') : T('Currency', 'ارز')),
              h('span', {}, T('Time', 'ساعت')),
              h('span', {}, sub === 'stocks' ? T('Report', 'گزارش') : T('Event', 'رویداد')),
              h('span', {}, T('Actual', 'واقعی')),
              h('span', {}, T('Forecast', 'پیش‌بینی')),
              h('span', {}, T('Previous', 'قبلی'))),
            ...evs.map((e, i) => {
              const past = e.t < now;
              const c = COL[e.impact];
              const d = dirOf(e);
              return h('div', {
                class: 'nt-row' + (past ? ' past' : '') + (i % 2 ? ' alt' : ''),
                onclick: () => (e.kind === 'earnings' && e.symbol ? openReport({ symbol: e.symbol }) : openReport({ evId: e.id })),
              },
                h('span', { class: 'nt-dot', title: fa ? IMP_FA[e.impact] : e.impact, style: { background: c, boxShadow: '0 0 0 3px ' + c + '26' } }),
                h('span', { class: 'nt-cur' }, e.kind === 'earnings' ? e.symbol : e.scope === 'all' && e.currency === 'USD' ? 'USD' : e.currency || '—'),
                h('span', { class: 'nt-time' },
                  new Date(e.t).toLocaleTimeString(dloc(fa), { hour: '2-digit', minute: '2-digit' }),
                  h('small', {}, rel(e.t, now, fa))),
                h('span', { class: 'nt-title' },
                  X(e.title),
                  e.notes?.length ? h('small', { class: 'nt-note' }, '📝 ' + e.notes[0]) : null),
                h('span', { class: 'nt-num act ' + d }, e.actual ? (d === 'up' ? '▲ ' : d === 'dn' ? '▼ ' : '') + e.actual : past && e.kind === 'macro' && e.impact !== 'Holiday' ? '…' : ''),
                h('span', { class: 'nt-num' }, e.forecast || ''),
                h('span', { class: 'nt-num dim' }, e.previous || ''));
            }))),
    ));
    if (res) {
      out.push(
        h('details', { class: 'news-status' },
          h('summary', {}, T('Sources', 'منبع‌ها') + ': ' + res.status.filter((s) => s.ok && !s.pending).length + '/' + res.status.length + ' ' + T('working', 'فعال') + ' · ' + T('updated', 'به‌روز شده') + ' ' + new Date(res.at).toLocaleTimeString(dloc(fa))),
          h('div', {},
            ...res.status.map((s) => h('span', { class: s.pending ? '' : s.ok ? 'ok' : 'bad' },
              (s.pending ? '◌' : s.ok ? '●' : '○') + ' ' + s.name + (s.note ? ' · ' + s.note : ''))))),
      );
    }
    out.push(
      h('p', { class: 'news-foot news-src' }, T('More sources:', 'منابع بیشتر:') + ' ',
        ...([['FRED calendar', 'https://fred.stlouisfed.org/releases/calendar'], ['SEC EDGAR', 'https://www.sec.gov/edgar/search/'], ['Investing.com', 'https://www.investing.com/economic-calendar/'], ['CME FedWatch', 'https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html'], ['StockAnalysis', 'https://stockanalysis.com/stocks/screener/'], ['Macrotrends', 'https://macrotrends.net/']] as [string, string][]).map(([n, u]) =>
          h('a', { href: u, target: '_blank', rel: 'noreferrer' }, n + ' ↗ '))),
      h('p', { class: 'news-foot' }, T('Click any row for its report window. Importance colours are our own rules of thumb, not trading advice.', 'روی هر ردیف کلیک کنید تا پنجره گزارش باز شود. رنگ اهمیت قاعدهٔ سرانگشتی خود ماست، نه توصیه معاملاتی.')),
    );
    el.replaceChildren(...out.filter((x): x is Node => x !== null));
  };

  const tick = window.setInterval(() => { now = Date.now(); render(); }, 30000);
  const onLang = () => { fa = getLang() === 'fa'; render(); };
  window.addEventListener('arcus:lang', onLang);
  if (!res || Date.now() - res.at > 3 * 60e3 || !res.hosted) load();
  render();
  return {
    el,
    dispose: () => {
      window.clearInterval(tick);
      window.removeEventListener('arcus:lang', onLang);
      el.remove();
    },
  };
}
