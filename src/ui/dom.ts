import type { Ticker } from '../types';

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

export function openModal(
  title: string,
  body: HTMLElement,
  opts: { width?: number; onClose?: () => void; footer?: HTMLElement; cls?: string } = {},
) {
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
    { class: 'modal ' + (opts.cls ?? ''), style: { width: (opts.width ?? 560) + 'px' } },
    h('div', { class: 'modal-head' }, h('span', { class: 'modal-title' }, title), h('button', { class: 'icon-btn modal-x', title: 'Close', onclick: close, html: '&times;' })),
    h('div', { class: 'modal-body' }, body),
    opts.footer ?? null,
  );
  overlay.append(box);
  overlay.addEventListener('mousedown', (e) => e.target === overlay && close());
  document.body.append(overlay);
  return { close, box };
}

/* ------------------------------------------------------------------ menus */

export interface MenuItem {
  label?: string;
  icon?: string;
  active?: boolean;
  header?: boolean;
  separator?: boolean;
  hint?: string;
  danger?: boolean;
  submenu?: MenuItem[];
  keepOpen?: boolean;
  onClick?: () => void;
}

let openMenus: HTMLElement[] = [];

export function closeMenu() {
  openMenus.forEach((m) => m.remove());
  openMenus = [];
}

function buildMenu(items: MenuItem[], cls: string): HTMLElement {
  const menu = h('div', { class: 'menu ' + cls });
  for (const it of items) {
    if (it.separator) {
      menu.append(h('div', { class: 'menu-sep' }));
      continue;
    }
    if (it.header) {
      menu.append(h('div', { class: 'menu-header' }, it.label ?? ''));
      continue;
    }
    const row = h(
      'div',
      { class: 'menu-item' + (it.active ? ' active' : '') + (it.danger ? ' danger' : '') + (it.submenu ? ' has-sub' : '') },
      it.icon ? h('span', { class: 'menu-icon', html: it.icon }) : null,
      h('span', { class: 'menu-label' }, it.label ?? ''),
      it.submenu ? h('span', { class: 'menu-arrow', html: '›' }) : it.hint ? h('span', { class: 'menu-hint' }, it.hint) : null,
    );
    if (it.submenu) {
      let sub: HTMLElement | null = null;
      row.addEventListener('mouseenter', () => {
        if (sub) return;
        sub = buildMenu(it.submenu!, cls);
        document.body.append(sub);
        openMenus.push(sub);
        const r = row.getBoundingClientRect();
        const sr = sub.getBoundingClientRect();
        sub.style.left = Math.min(r.right - 2, window.innerWidth - sr.width - 4) + 'px';
        sub.style.top = Math.min(r.top - 6, window.innerHeight - sr.height - 4) + 'px';
      });
      row.addEventListener('mouseleave', (e) => {
        const to = (e as MouseEvent).relatedTarget as Node | null;
        if (sub && to && sub.contains(to)) return;
        sub?.remove();
        openMenus = openMenus.filter((m) => m !== sub);
        sub = null;
      });
    } else {
      row.addEventListener('click', () => {
        if (!it.keepOpen) closeMenu();
        it.onClick?.();
      });
    }
    menu.append(row);
  }
  return menu;
}

function placeMenu(menu: HTMLElement, x: number, y: number) {
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
}

function armDismiss() {
  setTimeout(() => {
    const off = (e: MouseEvent) => {
      if (openMenus.some((m) => m.contains(e.target as Node))) return;
      closeMenu();
      document.removeEventListener('mousedown', off, true);
    };
    document.addEventListener('mousedown', off, true);
  });
}

export function openMenu(anchor: HTMLElement, items: MenuItem[], cls = '') {
  closeMenu();
  const menu = buildMenu(items, cls);
  document.body.append(menu);
  openMenus.push(menu);
  const r = anchor.getBoundingClientRect();
  const mr = menu.getBoundingClientRect();
  let left = r.left;
  let top = r.bottom + 4;
  if (top + mr.height > window.innerHeight - 4) top = Math.max(4, r.top - mr.height - 4);
  if (anchor.closest('.left-toolbar')) {
    left = r.right + 4;
    top = Math.min(r.top, window.innerHeight - mr.height - 4);
  }
  placeMenu(menu, left, top);
  armDismiss();
  return menu;
}

export function openContextMenu(x: number, y: number, items: MenuItem[], cls = '') {
  closeMenu();
  const menu = buildMenu(items, cls);
  document.body.append(menu);
  openMenus.push(menu);
  placeMenu(menu, x, y);
  armDismiss();
  return menu;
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
  const d = a >= 10 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8;
  return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtPct(p: number): string {
  return (p >= 0 ? '+' : '') + p.toFixed(2) + '%';
}

export function symbolBadge(base: string): HTMLElement {
  let hash = 0;
  for (const c of base) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return h('span', { class: 'sym-badge', style: { background: `hsl(${Math.abs(hash) % 360} 55% 45%)` } }, base.slice(0, 1));
}

export function exBadge(ex: string): HTMLElement {
  return h('span', { class: 'ex-badge ex-' + ex.toLowerCase() }, ex === 'BINANCE' ? 'BIN' : ex === 'OKX' ? 'OKX' : 'ARC');
}

export type TickerMap = Map<string, Ticker>;

/* ------------------------------------------------------------------ form controls */

export function colorRow(label: string, value: string, onChange: (v: string) => void, extra?: HTMLElement): HTMLElement {
  const inp = h('input', { type: 'color', value, oninput: () => onChange(inp.value) }) as HTMLInputElement;
  return h('label', { class: 'form-row' }, h('span', {}, label), h('span', { class: 'form-ctrls' }, extra ?? null, inp));
}

export function numberRow(label: string, value: number, onChange: (v: number) => void, opts: { min?: number; max?: number; step?: number } = {}): HTMLElement {
  const inp = h('input', {
    type: 'number', value: String(value), min: opts.min, max: opts.max, step: opts.step ?? 1,
    oninput: () => {
      const v = parseFloat(inp.value);
      if (!isNaN(v)) onChange(v);
    },
  }) as HTMLInputElement;
  return h('label', { class: 'form-row' }, h('span', {}, label), inp);
}

export function selectRow(label: string, value: string, options: string[], onChange: (v: string) => void, labels?: Record<string, string>): HTMLElement {
  const sel = h('select', { onchange: () => onChange(sel.value) }, ...options.map((o) => h('option', { value: o }, labels?.[o] ?? o))) as HTMLSelectElement;
  sel.value = value;
  return h('label', { class: 'form-row' }, h('span', {}, label), sel);
}

export function checkRow(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const inp = h('input', { type: 'checkbox', onchange: () => onChange(inp.checked) }) as HTMLInputElement;
  inp.checked = value;
  return h('label', { class: 'form-row check' }, inp, h('span', {}, label));
}
