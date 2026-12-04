import { pairLabel, type ExchangeId } from '../data/exchange';
import type { FeedTicker } from '../data/feed';
import { icon } from './icons';
import { exBadge, fmtPct, fmtPrice, h, openModal } from './dom';

export function openSymbolSearch(opts: {
  title: string;
  initial?: string;
  symbols: () => FeedTicker[];
  refresh: () => Promise<void>;
  isStarred: (id: string) => boolean;
  toggleStar: (id: string) => void;
  choose: (id: string) => void;
}) {
  const input = h('input', { class: 'search-input', placeholder: 'Search symbol, e.g. BTC, ETHUSDT, SOL-USDT', value: opts.initial ?? '', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
  let exFilter: 'ALL' | ExchangeId = 'ALL';
  let quoteFilter = 'All';
  const exRow = h('div', { class: 'search-filters' });
  const qRow = h('div', { class: 'search-filters' });
  const mkChips = (row: HTMLElement, values: string[], labels: Record<string, string>, get: () => string, set: (v: string) => void) => {
    row.innerHTML = '';
    for (const v of values) {
      row.append(h('button', { class: 'chip' + (get() === v ? ' active' : ''), onclick: () => {
        set(v);
        mkChips(row, values, labels, get, set);
        render();
      } }, labels[v] ?? v));
    }
  };
  mkChips(exRow, ['ALL', 'BINANCE', 'OKX', 'ARCUS'], { ALL: 'All sources', BINANCE: 'Binance', OKX: 'OKX', ARCUS: 'Arcus' }, () => exFilter, (v) => (exFilter = v as any));
  mkChips(qRow, ['All', 'USDT', 'USDC', 'FDUSD', 'USD', 'BTC', 'ETH', 'EUR'], {}, () => quoteFilter, (v) => (quoteFilter = v));

  const list = h('div', { class: 'search-list' });
  const body = h('div', { class: 'search-body' }, h('div', { class: 'search-box', html: icon('search') }, input), exRow, qRow, list);
  let sel = 0;
  let results: FeedTicker[] = [];

  const choose = (id: string) => {
    m.close();
    opts.choose(id);
  };

  const render = () => {
    const raw = input.value.trim().toUpperCase();
    const q = raw.replace(/[^A-Z0-9]/g, '');
    const src = opts.symbols();
    results = src.filter((t) => {
      if (exFilter !== 'ALL' && t.ex !== exFilter) return false;
      const { base, quote } = pairLabel(t.id);
      if (quoteFilter !== 'All' && quote !== quoteFilter) return false;
      if (!q) return true;
      return (base + quote).includes(q) || base === q;
    });
    const score = (t: FeedTicker) => {
      const { base, quote } = pairLabel(t.id);
      const flat = base + quote;
      let s = 0;
      if (base === q) s += 1000;
      if (flat === q) s += 2000;
      if (flat.startsWith(q)) s += 500;
      if (quote === 'USDT') s += 50;
      return s + Math.log10(1 + t.quoteVolume * (quote === 'USDT' || quote === 'USDC' ? 1 : t.last || 1));
    };
    results.sort((a, b) => score(b) - score(a));
    // interleave so the same pair shows Binance and OKX next to each other
    const grouped: FeedTicker[] = [];
    const seen = new Set<string>();
    for (const t of results) {
      const { base, quote } = pairLabel(t.id);
      const key = base + '/' + quote;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const u of results) {
        const lu = pairLabel(u.id);
        if (lu.base === base && lu.quote === quote) grouped.push(u);
      }
      if (grouped.length > 120) break;
    }
    results = grouped.slice(0, 120);
    sel = Math.min(sel, Math.max(0, results.length - 1));
    list.innerHTML = '';
    if (!results.length) list.append(h('div', { class: 'search-empty' }, src.length ? 'No symbols match your criteria' : 'Loading symbols…'));
    results.forEach((t, i) => {
      const { base, quote, ex } = pairLabel(t.id);
      const starred = opts.isStarred(t.id);
      list.append(h('div', {
        class: 'search-row' + (i === sel ? ' sel' : ''),
        onclick: () => choose(t.id),
        onmouseenter: () => {
          sel = i;
          list.querySelectorAll('.search-row').forEach((r, k) => r.classList.toggle('sel', k === sel));
        },
      },
        exBadge(ex),
        h('span', { class: 'sr-sym' }, h('b', {}, base), quote),
        h('span', { class: 'sr-desc' }, `${base} / ${quote}`),
        h('span', { class: 'sr-price' }, fmtPrice(t.last)),
        h('span', { class: 'sr-chg ' + (t.changePct >= 0 ? 'up' : 'down') }, fmtPct(t.changePct)),
        h('span', { class: 'sr-ex' }, ex === 'BINANCE' ? 'Binance' : ex === 'OKX' ? 'OKX' : 'Arcus'),
        h('button', { class: 'sr-add' + (starred ? ' on' : ''), title: starred ? 'In watchlist' : 'Add to watchlist', html: icon(starred ? 'starFill' : 'star'), onclick: (e: MouseEvent) => {
          e.stopPropagation();
          opts.toggleStar(t.id);
          render();
        } }),
      ));
    });
  };

  input.addEventListener('input', () => {
    sel = 0;
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') sel = Math.min(sel + 1, results.length - 1);
    else if (e.key === 'ArrowUp') sel = Math.max(sel - 1, 0);
    else if (e.key === 'Enter') {
      if (results[sel]) choose(results[sel].id);
      return;
    } else return;
    e.preventDefault();
    list.querySelectorAll('.search-row').forEach((r, k) => r.classList.toggle('sel', k === sel));
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  });

  const m = openModal(opts.title, body, { width: 760 });
  render();
  if (!opts.symbols().length) opts.refresh().then(render);
  setTimeout(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}
