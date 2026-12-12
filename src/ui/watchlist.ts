import { pairLabel } from '../data/exchange';
import type { Ticker } from '../types';
import { icon } from './icons';
import { fmtPct, fmtPrice, h, openContextMenu, openMenu, toast, type MenuItem } from './dom';

/** Watchlist items: symbol ids ("EX:SYM") or section headers ("###Name"). */
export interface Watchlist {
  id: string;
  name: string;
  items: string[];
  collapsed?: string[];
  flags?: Record<string, string>;
  flagFilter?: string;
  /** starred lists show as compact pills under the panel head */
  starred?: boolean;
  /** flag-based list: auto-filled with symbols flagged this color across all lists */
  flagList?: string;
}

/** Symbols carrying the given flag color across all regular lists (deduped). */
export function listItems(list: Watchlist, all: Watchlist[]): string[] {
  if (!list.flagList) return list.items;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of all) {
    if (l.flagList) continue;
    for (const [sym, c] of Object.entries(l.flags ?? {})) {
      if (c === list.flagList && !seen.has(sym)) {
        seen.add(sym);
        out.push(sym);
      }
    }
  }
  return out;
}

export const FLAG_COLORS = [
  { id: 'red', name: 'Red', value: '#f23645' },
  { id: 'orange', name: 'Orange', value: '#ff9800' },
  { id: 'yellow', name: 'Yellow', value: '#f0b90b' },
  { id: 'green', name: 'Green', value: '#089981' },
  { id: 'blue', name: 'Blue', value: '#2962ff' },
  { id: 'purple', name: 'Purple', value: '#9c27b0' },
];

export const SECTION = '###';

export function isSection(item: string) {
  return item.startsWith(SECTION);
}

export interface WatchlistHost {
  lists(): Watchlist[];
  activeId(): string;
  setActive(id: string): void;
  currentSymbol(): string;
  ticker(id: string): Ticker | undefined;
  openSymbol(id: string): void;
  openAddSymbol(): void;
  changed(): void;
  /** Called on every (re)render with the live `.wl-list` body so the host never keeps a detached one. */
  rendered?(body: HTMLElement): void;
}

let drag: { from: number; kind: 'row' | 'pill'; list: Watchlist | null } | null = null;

export function renderWatchlistPanel(rp: HTMLElement, host: WatchlistHost): HTMLElement {
  const list = host.lists().find((l) => l.id === host.activeId()) ?? host.lists()[0];
  const rerender = () => {
    // keep the scroll position: a full rebuild would otherwise jump the list back to the top
    const prev = rp.querySelector('.wl-list') as HTMLElement | null;
    const scroll = prev?.scrollTop ?? 0;
    rp.innerHTML = '';
    renderWatchlistPanel(rp, host).scrollTop = scroll;
  };
  const flagColor = list.flagList ? FLAG_COLORS.find((c) => c.id === list.flagList)?.value : undefined;
  const nameBtn = h('button', { class: 'wl-name', title: 'Switch watchlist', onclick: () => openListMenu(nameBtn, host, () => rerender()) },
    flagColor ? h('span', { class: 'flag-dot', style: { '--flag': flagColor } as any }) : null,
    h('span', {}, list.name), h('span', { class: 'wl-caret', html: icon('chevron') }));
  const head = h('div', { class: 'panel-head' },
    nameBtn,
    h('div', { class: 'panel-actions' },
      list.flagList ? null : h('button', { class: 'icon-btn', title: 'Add symbol', html: icon('plus'), onclick: () => host.openAddSymbol() }),
      list.flagList ? null : h('button', { class: 'icon-btn', title: 'Add section', html: icon('folder'), onclick: () => addSection(list, host, () => rerender()) }),
      list.flagList ? null : h('button', { class: 'icon-btn' + (list.flagFilter ? ' active' : ''), title: 'Filter by color flag', html: icon('palette'), onclick: (e: MouseEvent) => openMenu(e.currentTarget as HTMLElement, [
        { label: 'All colors', active: !list.flagFilter, onClick: () => { list.flagFilter = undefined; host.changed(); rerender(); } },
        { separator: true },
        ...FLAG_COLORS.map((c) => ({ label: c.name, icon: `<span class="flag-dot" style="--flag:${c.value}"></span>`, active: list.flagFilter === c.id, onClick: () => { list.flagFilter = c.id; host.changed(); rerender(); } })),
      ]) }),
      h('button', { class: 'icon-btn', title: 'Watchlist menu', html: '⋯', onclick: (e: MouseEvent) => openListMenu(e.currentTarget as HTMLElement, host, () => rerender()) }),
    ),
  );
  const cols = h('div', { class: 'wl-cols' }, h('span', {}, 'Symbol'), h('span', {}, 'Last'), h('span', {}, 'Day %'), h('span', {}));
  const body = h('div', { class: 'wl-list' });

  /* quick-access box of all starred lists: first letter for regular lists, color dot for flag lists */
  let starsRow: HTMLElement | null = null;
  const starred = host.lists().filter((l) => l.starred);
  if (starred.length) {
    starsRow = h('div', { class: 'wl-stars' });
    for (const s of starred) {
      const inner = s.flagList
        ? h('span', { class: 'flag-dot', style: { '--flag': FLAG_COLORS.find((c) => c.id === s.flagList)?.value ?? 'transparent' } as any })
        : h('span', {}, (s.name.trim().charAt(0) || '?').toUpperCase());
      const pill = h('button', { class: 'wl-star-pill' + (s.id === list.id ? ' active' : ''), title: `Switch to "${s.name}" · drag to reorder`, draggable: 'true', onclick: () => { host.setActive(s.id); rerender(); } }, inner);
      bindPillDrag(pill, s, host, rerender);
      starsRow.append(pill);
    }
  }

  /* flag-based lists are auto-filled and read-only */
  if (list.flagList) {
    const items = listItems(list, host.lists());
    if (!items.length) body.append(h('div', { class: 'search-empty' }, 'No symbols carry this flag yet. Flag symbols in your lists and they will appear here.'));
    for (const item of items) {
      const t = host.ticker(item);
      const { base, quote } = pairLabel(item);
      const row = h('div', { class: 'wl-row' + (item === host.currentSymbol() ? ' active' : ''), onclick: () => host.openSymbol(item) },
        h('span', { class: 'wl-sym' }, h('b', {}, base), h('small', {}, quote)),
        h('span', { class: 'wl-last' }, t ? fmtPrice(t.last) : '—'),
        h('span', { class: 'wl-chg ' + (t ? (t.changePct >= 0 ? 'up' : 'down') : '') }, t ? fmtPct(t.changePct) : ''),
        h('span', { class: 'wl-actions' }, h('span', { class: 'flag-dot', style: { '--flag': flagColor } as any })),
      );
      row.dataset.sym = item;
      body.append(row);
    }
    rp.append(head, ...(starsRow ? [starsRow] : []), cols, body);
    host.rendered?.(body);
    return body;
  }

  let sectionRows: HTMLElement | null = null;
  let sectionInner: HTMLElement | null = null;
  list.items.forEach((item, idx) => {
    if (isSection(item)) {
      const name = item.slice(SECTION.length);
      const collapsed = list.collapsed?.includes(item) ?? false;
      const row = h('div', { class: 'wl-section' + (collapsed ? ' collapsed' : ''), draggable: 'true' },
        h('span', { class: 'wl-sec-caret', html: icon('chevron') }),
        h('span', { class: 'wl-sec-name' }, name),
        h('span', { class: 'wl-sec-count' }, String(countInSection(list.items, idx))),
      );
      sectionRows = h('div', { class: 'wl-section-rows' + (collapsed ? ' collapsed' : '') });
      sectionInner = h('div', {});
      sectionRows.append(sectionInner);
      const sectionContainer = sectionRows;
      row.addEventListener('click', () => {
        list.collapsed ??= [];
        const isCollapsed = list.collapsed.includes(item);
        if (isCollapsed) list.collapsed = list.collapsed.filter((x) => x !== item);
        else list.collapsed.push(item);
        host.changed();
        row.classList.toggle('collapsed', !isCollapsed);
        sectionContainer.classList.toggle('collapsed', !isCollapsed);
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, [
          { label: 'Rename section', icon: icon('edit'), onClick: () => {
            const n = prompt('Section name', name);
            if (!n) return;
            list.items[idx] = SECTION + n;
            host.changed();
            rerender();
          } },
          { label: 'Remove section (keep symbols)', icon: icon('close'), onClick: () => {
            list.items.splice(idx, 1);
            host.changed();
            rerender();
          } },
          { label: 'Remove section and its symbols', danger: true, icon: icon('trash'), onClick: () => {
            const n = countInSection(list.items, idx);
            list.items.splice(idx, n + 1);
            host.changed();
            rerender();
          } },
        ]);
      });
      bindDrag(row, idx, list, host, rerender);
      body.append(row, sectionRows);
      return;
    }
    if (list.flagFilter && list.flags?.[item] !== list.flagFilter) return;
    const t = host.ticker(item);
    const { base, quote } = pairLabel(item);
    const row = h('div', { class: 'wl-row' + (item === host.currentSymbol() ? ' active' : ''), draggable: 'true', onclick: () => host.openSymbol(item) },
      h('span', { class: 'wl-sym' }, h('b', {}, base), h('small', {}, quote)),
      h('span', { class: 'wl-last' }, t ? fmtPrice(t.last) : '—'),
      h('span', { class: 'wl-chg ' + (t ? (t.changePct >= 0 ? 'up' : 'down') : '') }, t ? fmtPct(t.changePct) : ''),
      h('span', { class: 'wl-actions' },
        h('button', {
          class: 'wl-flag' + (list.flags?.[item] ? ' flagged' : ''),
          title: list.flags?.[item] ? `Flag: ${FLAG_COLORS.find((c) => c.id === list.flags?.[item])?.name ?? 'color'}` : 'Set color flag',
          html: `<span class="flag-dot" style="--flag:${FLAG_COLORS.find((c) => c.id === list.flags?.[item])?.value ?? 'transparent'}"></span>`,
          onclick: (e: MouseEvent) => {
            e.stopPropagation();
            openMenu(e.currentTarget as HTMLElement, [
              { label: 'Color flag', header: true },
              ...FLAG_COLORS.map((c) => ({ label: c.name, icon: `<span class="flag-dot" style="--flag:${c.value}"></span>`, active: list.flags?.[item] === c.id, onClick: () => {
                list.flags ??= {};
                list.flags[item] = c.id;
                host.changed();
                rerender();
              } })),
              { separator: true },
              { label: 'Clear flag', onClick: () => { if (list.flags) delete list.flags[item]; host.changed(); rerender(); } },
            ]);
          },
        }),
        h('button', { class: 'wl-x', title: 'Remove', html: '&times;', onclick: (e: MouseEvent) => {
          e.stopPropagation();
          list.items.splice(idx, 1);
          host.changed();
          rerender();
        } }),
      ),
    );
    row.dataset.sym = item;
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const sections = list.items.filter(isSection);
      const others = host.lists().filter((l) => l.id !== list.id);
      openContextMenu(e.clientX, e.clientY, [
        { label: 'Open chart', onClick: () => host.openSymbol(item) },
        ...(sections.length ? [{ label: 'Move to section', submenu: sections.map((s) => ({ label: s.slice(SECTION.length), onClick: () => {
          list.items.splice(idx, 1);
          const si = list.items.indexOf(s);
          list.items.splice(si + 1, 0, item);
          host.changed();
          rerender();
        } })) } as MenuItem] : []),
        ...(others.length ? [{ label: 'Copy to watchlist', submenu: others.map((o) => ({ label: o.name, onClick: () => {
          if (!o.items.includes(item)) o.items.push(item);
          host.changed();
          toast(`Added to "${o.name}"`);
        } })) } as MenuItem] : []),
        { separator: true },
        { label: 'Remove from watchlist', danger: true, icon: icon('trash'), onClick: () => {
          list.items.splice(idx, 1);
          host.changed();
          rerender();
        } },
      ]);
    });
    bindDrag(row, idx, list, host, rerender);
    (sectionInner ?? body).append(row);
  });
  if (!list.items.length) body.append(h('div', { class: 'search-empty' }, 'This watchlist is empty. Click + to add symbols.'));
  rp.append(head, ...(starsRow ? [starsRow] : []), cols, body);
  host.rendered?.(body);
  return body;
}

function countInSection(items: string[], secIdx: number): number {
  let n = 0;
  for (let i = secIdx + 1; i < items.length && !isSection(items[i]); i++) n++;
  return n;
}

function bindDrag(row: HTMLElement, idx: number, list: Watchlist, host: WatchlistHost, rerender: () => void) {
  row.addEventListener('dragstart', (e) => {
    drag = { from: idx, kind: 'row', list };
    row.classList.add('dragging');
    e.dataTransfer?.setData('text/plain', String(idx));
  });
  row.addEventListener('dragend', () => {
    drag = null;
    row.classList.remove('dragging');
  });
  row.addEventListener('dragover', (e) => {
    if (!drag || drag.kind !== 'row') return;
    e.preventDefault();
    const r = row.getBoundingClientRect();
    row.classList.toggle('drop-before', e.clientY < r.top + r.height / 2);
    row.classList.toggle('drop-after', e.clientY >= r.top + r.height / 2);
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after'));
  row.addEventListener('drop', (e) => {
    e.preventDefault();
    row.classList.remove('drop-before', 'drop-after');
    if (!drag || drag.kind !== 'row') return;
    const r = row.getBoundingClientRect();
    const after = e.clientY >= r.top + r.height / 2;
    const from = drag.from;
    const items = list.items;
    // dragging a section moves the whole section (header + its symbols)
    const members = isSection(items[from]) ? countInSection(items, from) : 0;
    const len = members + 1;
    // dropping a section on itself or its own members is a no-op
    if (idx >= from && idx < from + len) { drag = null; return; }
    const to = (idx < from ? idx : idx - len) + (after ? 1 : 0);
    const block = items.splice(from, len);
    items.splice(to, 0, ...block);
    drag = null;
    host.changed();
    rerender();
  });
}

/** Drag a starred-list pill to reorder the starred lists (and the list menu that follows them). */
function bindPillDrag(pill: HTMLElement, list: Watchlist, host: WatchlistHost, rerender: () => void) {
  pill.addEventListener('dragstart', (e) => {
    drag = { from: 0, kind: 'pill', list };
    pill.classList.add('dragging');
    e.dataTransfer?.setData('text/plain', 'pill');
  });
  pill.addEventListener('dragend', () => {
    drag = null;
    pill.classList.remove('dragging', 'drop-before', 'drop-after');
  });
  pill.addEventListener('dragover', (e) => {
    if (!drag || drag.kind !== 'pill') return;
    e.preventDefault();
    const r = pill.getBoundingClientRect();
    pill.classList.toggle('drop-before', e.clientX < r.left + r.width / 2);
    pill.classList.toggle('drop-after', e.clientX >= r.left + r.width / 2);
  });
  pill.addEventListener('dragleave', () => pill.classList.remove('drop-before', 'drop-after'));
  pill.addEventListener('drop', (e) => {
    e.preventDefault();
    pill.classList.remove('drop-before', 'drop-after');
    if (!drag || drag.kind !== 'pill' || !drag.list) return;
    const r = pill.getBoundingClientRect();
    const after = e.clientX >= r.left + r.width / 2;
    const all = host.lists();
    const fromIdx = all.indexOf(drag.list);
    const toIdx = all.indexOf(list);
    if (fromIdx < 0 || fromIdx === toIdx) { drag = null; return; }
    let to = toIdx + (after ? 1 : 0);
    const [moved] = all.splice(fromIdx, 1);
    if (fromIdx < to) to--;
    all.splice(to, 0, moved);
    drag = null;
    host.changed();
    rerender();
  });
}

function addSection(list: Watchlist, host: WatchlistHost, rerender: () => void) {
  const n = prompt('Section name', 'New section');
  if (!n) return;
  list.items.push(SECTION + n);
  host.changed();
  rerender();
}

function openListMenu(anchor: HTMLElement, host: WatchlistHost, rerender: () => void) {
  const lists = host.lists();
  const cur = lists.find((l) => l.id === host.activeId())!;
  const countOf = (l: Watchlist) => (l.flagList ? 'auto' : l.items.filter((x) => !isSection(x)).length);
  const items: MenuItem[] = [
    { label: 'Watchlists', header: true },
    ...lists.map((l) => ({ label: `${l.name}  (${countOf(l)})${l.starred ? '  ★' : ''}`, active: l.id === cur.id, onClick: () => {
      host.setActive(l.id);
      rerender();
    } })),
    { separator: true },
    { label: 'Create new list…', icon: icon('plus'), onClick: () => {
      const n = prompt('Watchlist name', 'My list');
      if (!n) return;
      const nl: Watchlist = { id: Math.random().toString(36).slice(2, 10), name: n, items: [] };
      lists.push(nl);
      host.setActive(nl.id);
      host.changed();
      rerender();
    } },
    { label: 'Create flag list…', icon: icon('palette'), submenu: [
      ...FLAG_COLORS.map((c) => ({ label: c.name, icon: `<span class="flag-dot" style="--flag:${c.value}"></span>`, onClick: () => {
        const nl: Watchlist = { id: Math.random().toString(36).slice(2, 10), name: `${c.name} flags`, items: [], flagList: c.id };
        lists.push(nl);
        host.setActive(nl.id);
        host.changed();
        rerender();
      } })),
    ] },
    { label: cur.starred ? 'Unstar list' : 'Star list', icon: icon(cur.starred ? 'starFill' : 'star'), onClick: () => {
      cur.starred = !cur.starred;
      host.changed();
      rerender();
    } },
    { label: 'Add section…', icon: icon('folder'), onClick: () => addSection(cur, host, rerender) },
    { label: 'Rename list…', icon: icon('edit'), onClick: () => {
      const n = prompt('Watchlist name', cur.name);
      if (!n) return;
      cur.name = n;
      host.changed();
      rerender();
    } },
    { label: 'Make a copy', icon: icon('copy'), onClick: () => {
      const nl: Watchlist = { id: Math.random().toString(36).slice(2, 10), name: cur.name + ' (copy)', items: [...cur.items] };
      lists.push(nl);
      host.setActive(nl.id);
      host.changed();
      rerender();
    } },
    { label: 'Sort by symbol', onClick: () => sortList(cur, (a, b) => a.localeCompare(b), host, rerender) },
    { label: 'Sort by change %', onClick: () => sortList(cur, (a, b) => (host.ticker(b)?.changePct ?? 0) - (host.ticker(a)?.changePct ?? 0), host, rerender) },
    { label: 'Clear list', icon: icon('trash'), onClick: () => {
      if (!confirm(`Remove all symbols from "${cur.name}"?`)) return;
      cur.items = [];
      host.changed();
      rerender();
    } },
  ];
  if (cur.flagList) {
    // flag lists are auto-filled and read-only: keep only the actions that make sense
    const find = (label: string) => items.find((it) => it.label === label)!;
    const keep: MenuItem[] = [
      { label: 'Watchlists', header: true },
      ...lists.map((l) => ({ label: `${l.name}  (${countOf(l)})${l.starred ? '  ★' : ''}`, active: l.id === cur.id, onClick: () => { host.setActive(l.id); rerender(); } })),
      { separator: true },
      find('Create new list…'),
      find('Create flag list…'),
      find(cur.starred ? 'Unstar list' : 'Star list'),
      find('Rename list…'),
    ];
    if (lists.length > 1) keep.push({ label: 'Delete list', danger: true, icon: icon('trash'), onClick: () => {
      if (!confirm(`Delete watchlist "${cur.name}"?`)) return;
      const i = lists.indexOf(cur);
      lists.splice(i, 1);
      host.setActive(lists[0].id);
      host.changed();
      rerender();
    } });
    items.splice(0, items.length, ...keep);
  } else if (lists.length > 1) {
    items.push({ label: 'Delete list', danger: true, icon: icon('trash'), onClick: () => {
      if (!confirm(`Delete watchlist "${cur.name}"?`)) return;
      const i = lists.indexOf(cur);
      lists.splice(i, 1);
      host.setActive(lists[0].id);
      host.changed();
      rerender();
    } });
  }
  openMenu(anchor, items);
}

/** sort symbols within each section, keeping section order */
function sortList(list: Watchlist, cmp: (a: string, b: string) => number, host: WatchlistHost, rerender: () => void) {
  const out: string[] = [];
  let buf: string[] = [];
  const flush = () => {
    out.push(...buf.sort(cmp));
    buf = [];
  };
  for (const it of list.items) {
    if (isSection(it)) {
      flush();
      out.push(it);
    } else buf.push(it);
  }
  flush();
  list.items = out;
  host.changed();
  rerender();
}

export function updateWatchRow(list: HTMLElement | undefined, t: Ticker & { id: string }) {
  const row = list?.querySelector(`[data-sym="${CSS.escape(t.id)}"]`);
  if (!row) return;
  const last = row.querySelector('.wl-last') as HTMLElement;
  const prev = parseFloat(last.textContent!.replace(/,/g, ''));
  last.textContent = fmtPrice(t.last);
  if (!isNaN(prev) && prev !== t.last) {
    last.classList.remove('flash-up', 'flash-down');
    void last.offsetWidth;
    last.classList.add(t.last > prev ? 'flash-up' : 'flash-down');
  }
  const chg = row.querySelector('.wl-chg') as HTMLElement;
  chg.textContent = fmtPct(t.changePct);
  chg.className = 'wl-chg ' + (t.changePct >= 0 ? 'up' : 'down');
}
