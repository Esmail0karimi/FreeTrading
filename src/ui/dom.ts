import type { Ticker } from '../types';

/** Lightweight DOM helpers */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, any> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/* ------------------------------------------------------------------ modal */

export function openModal(title: string, body: HTMLElement, opts: { width?: number; onClose?: () => void; footer?: HTMLElement } = {}) {
  const overlay = h('div', { class: 'modal-overlay' });
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);
  const box = h(
    'div',
    { class: 'modal', style: { width: (opts.width ?? 560) + 'px' } },
    h('div', { class: 'modal-head' }, h('span', { class: 'modal-title' }, title), h('button', { class: 'icon-btn modal-x', title: 'Close', onclick: close, html: '&times;' })),
    h('div', { class: 'modal-body' }, body),
    opts.footer ?? null,
  );
  overlay.append(box);
  overlay.addEventListener('mousedown', (e) => e.target === overlay && close());
  document.body.append(overlay);
  return { close, box };
}

/* ------------------------------------------------------------------ dropdown menu */

export interface MenuItem {
  label: string;
  value?: string;
  icon?: string;
  active?: boolean;
  header?: boolean;
  hint?: string;
  onClick?: () => void;
}

let openMenuEl: HTMLElement | null = null;

export function closeMenu() {
  openMenuEl?.remove();
  openMenuEl = null;
}

export function openMenu(anchor: HTMLElement, items: MenuItem[], cls = '') {
  closeMenu();
  const menu = h('div', { class: 'menu ' + cls });
  for (const it of items) {
    if (it.header) {
      menu.append(h('div', { class: 'menu-header' }, it.label));
      continue;
    }
    const row = h(
      'div',
      {
        class: 'menu-item' + (it.active ? ' active' : ''),
        onclick: () => {
          closeMenu();
          it.onClick?.();
        },
      },
      it.icon ? h('span', { class: 'menu-icon', html: it.icon }) : null,
      h('span', { class: 'menu-label' }, it.label),
      it.hint ? h('span', { class: 'menu-hint' }, it.hint) : null,
    );
    menu.append(row);
  }
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const mr = menu.getBoundingClientRect();
  let left = r.left;
  let top = r.bottom + 4;
  if (left + mr.width > window.innerWidth - 4) left = window.innerWidth - mr.width - 4;
  if (top + mr.height > window.innerHeight - 4) top = Math.max(4, r.top - mr.height - 4);
  if (anchor.closest('.left-toolbar')) {
    left = r.right + 4;
    top = Math.min(r.top, window.innerHeight - mr.height - 4);
  }
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  openMenuEl = menu;
  setTimeout(() => {
    const off = (e: MouseEvent) => {
      if (openMenuEl && !openMenuEl.contains(e.target as Node)) {
        closeMenu();
        document.removeEventListener('mousedown', off, true);
      }
    };
    document.addEventListener('mousedown', off, true);
  });
}

/* ------------------------------------------------------------------ toast */

export function toast(msg: string, ms = 2500) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

/* ------------------------------------------------------------------ formatting */

export function fmtPrice(p: number): string {
  const a = Math.abs(p);
  const d = a >= 1000 ? 2 : a >= 10 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8;
  return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtPct(p: number): string {
  return (p >= 0 ? '+' : '') + p.toFixed(2) + '%';
}

export function splitSymbol(s: string): { base: string; quote: string } {
  for (const q of ['USDT', 'FDUSD', 'USDC', 'BTC', 'ETH', 'BNB', 'TRY', 'EUR']) {
    if (s.endsWith(q) && s.length > q.length) return { base: s.slice(0, -q.length), quote: q };
  }
  return { base: s, quote: '' };
}

export function symbolBadge(sym: string): HTMLElement {
  const { base } = splitSymbol(sym);
  let hash = 0;
  for (const c of base) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  const hue = Math.abs(hash) % 360;
  return h('span', { class: 'sym-badge', style: { background: `hsl(${hue} 55% 45%)` } }, base.slice(0, 1));
}

export type TickerMap = Map<string, Ticker>;
