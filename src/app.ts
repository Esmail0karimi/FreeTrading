import { Chart, DARK_THEME, LIGHT_THEME, type ChartState } from './engine/chart';
import { INDICATORS, indicatorDef } from './engine/indicators';
import { TOOL_NAMES, type ToolId } from './engine/drawings';
import { MarketFeed } from './data/feed';
import { INTERVALS, intervalLabel, intervalMs, type ChartType, type Ticker } from './types';
import { icon } from './ui/icons';
import { closeMenu, fmtPct, fmtPrice, h, openMenu, openModal, splitSymbol, symbolBadge, toast, type MenuItem } from './ui/dom';

/* ------------------------------------------------------------------ persisted state */

interface AppState {
  symbol: string;
  interval: string;
  chartType: ChartType;
  theme: 'dark' | 'light';
  watchlist: string[];
  favorites: string[];
  showVolume: boolean;
  logScale: boolean;
  rightPanel: boolean;
  charts: Record<string, ChartState>; // per symbol
  layouts: Record<string, { symbol: string; interval: string; chartType: ChartType; state: ChartState }>;
  alerts: Alert[];
}

interface Alert {
  id: string;
  symbol: string;
  price: number;
  cond: 'above' | 'below';
  active: boolean;
  created: number;
}

const DEFAULT_WATCH = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT', 'TONUSDT', 'LTCUSDT', 'DOTUSDT'];
const STORE_KEY = 'ft.state';

function loadState(): AppState {
  const def: AppState = {
    symbol: 'BTCUSDT', interval: '1h', chartType: 'candles', theme: 'dark', watchlist: DEFAULT_WATCH,
    favorites: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'], showVolume: true, logScale: false, rightPanel: true,
    charts: {}, layouts: {}, alerts: [],
  };
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    const st = { ...def, ...s };
    const q = new URLSearchParams(location.search);
    if (q.get('symbol')) st.symbol = q.get('symbol')!.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (q.get('interval') && INTERVALS.some((i) => i.value === q.get('interval'))) st.interval = q.get('interval')!;
    return st;
  } catch {
    return def;
  }
}

/* ------------------------------------------------------------------ app */

export class App {
  private st = loadState();
  private feed = new MarketFeed();
  private chart!: Chart;
  private tickers = new Map<string, Ticker>();
  private allSymbols: Ticker[] = [];
  private unsubBars: (() => void) | null = null;
  private unsubTickers: (() => void)[] = [];
  private loadSeq = 0;
  private saveTimer: number | null = null;

  // dom refs
  private el = {} as Record<string, HTMLElement>;
  private toolButtons = new Map<string, HTMLElement>();

  constructor(private root: HTMLElement) {
    this.buildShell();
    this.chart = new Chart(this.el.chart);
    this.chart.onChange = () => this.persistChart();
    this.chart.onToolReset = () => this.setActiveTool('cursor');
    this.chart.onIndicatorAction = (uid, act) => this.indicatorAction(uid, act);
    this.chart.onSelectionChange = (d) => this.renderDrawingBar(d);
    this.chart.onNeedHistory = (t) => this.loadOlder(t);
    this.feed.onModeChange = (m) => {
      this.renderFeedBadge();
      if (m === 'demo') toast('Live data unreachable – switched to offline demo data');
      this.loadSymbol(false);
      this.subscribeWatchlist();
    };
    this.applyTheme();
    this.chart.setVolumeVisible(this.st.showVolume);
    this.chart.setLogScale(this.st.logScale);
    this.chart.setChartType(this.st.chartType);
    this.bindHotkeys();
    this.loadSymbol(true);
    this.refreshTickers();
    this.subscribeWatchlist();
    setInterval(() => this.refreshTickers(), 60_000);
  }

  /* ================================================================ shell */

  private buildShell() {
    const header = h('div', { class: 'header' });
    const left = h('div', { class: 'left-toolbar' });
    const chartArea = h('div', { class: 'chart-area' });
    const chartEl = h('div', { class: 'chart-host' });
    const drawingBar = h('div', { class: 'drawing-bar hidden' });
    chartArea.append(chartEl, drawingBar);
    const right = h('div', { class: 'right-panel' });
    const rightBar = h('div', { class: 'right-bar' });
    const bottom = h('div', { class: 'bottom-bar' });
    const layout = h('div', { class: 'layout' }, header, h('div', { class: 'main-row' }, left, h('div', { class: 'center-col' }, chartArea, bottom), right, rightBar));
    this.root.append(layout);
    Object.assign(this.el, { header, left, chartArea, chart: chartEl, drawingBar, right, rightBar, bottom });
    this.buildHeader();
    this.buildLeftToolbar();
    this.buildRightBar();
    this.buildRightPanel();
    this.buildBottomBar();
  }

  /* ---------- header ---------- */

  private buildHeader() {
    const hd = this.el.header;
    hd.innerHTML = '';
    const logo = h('div', { class: 'logo', title: 'FreeTrading', html: `<svg viewBox="0 0 32 32" width="26" height="26"><rect width="32" height="32" rx="7" fill="#2962ff"/><path d="M6 22l6-7 5 4 9-11" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>` });
    const symBtn = h('button', { class: 'hbtn sym-btn', title: 'Symbol Search (type any letter)', onclick: () => this.openSymbolSearch() });
    this.el.symBtn = symBtn;
    const sep = () => h('div', { class: 'hsep' });

    const intervals = h('div', { class: 'intervals' });
    this.el.intervals = intervals;

    const typeBtn = h('button', { class: 'hbtn icon-only', title: 'Chart type', onclick: (e: MouseEvent) => this.openChartTypeMenu(e.currentTarget as HTMLElement) });
    this.el.typeBtn = typeBtn;

    const indBtn = h('button', { class: 'hbtn', title: 'Indicators (/)', onclick: () => this.openIndicators(), html: `${icon('indicators')}<span>Indicators</span>` });
    const undoBtn = h('button', { class: 'hbtn icon-only', title: 'Undo (Ctrl+Z)', onclick: () => this.chart.undo(), html: icon('undo') });
    const redoBtn = h('button', { class: 'hbtn icon-only', title: 'Redo (Ctrl+Y)', onclick: () => this.chart.redo(), html: icon('redo') });
    const alertBtn = h('button', { class: 'hbtn', title: 'Create alert (Alt+A)', onclick: () => this.openAlertDialog(), html: `${icon('alert')}<span>Alert</span>` });

    const spacer = h('div', { class: 'spacer' });
    const feedBadge = h('button', { class: 'feed-badge', title: 'Data source', onclick: (e: MouseEvent) => this.openFeedMenu(e.currentTarget as HTMLElement) });
    this.el.feedBadge = feedBadge;
    const layoutBtn = h('button', { class: 'hbtn', title: 'Save / load layouts', onclick: (e: MouseEvent) => this.openLayoutMenu(e.currentTarget as HTMLElement), html: `${icon('save')}<span>Layouts</span>` });
    const themeBtn = h('button', { class: 'hbtn icon-only', title: 'Toggle theme', onclick: () => this.toggleTheme() });
    this.el.themeBtn = themeBtn;
    const settingsBtn = h('button', { class: 'hbtn icon-only', title: 'Chart settings', onclick: (e: MouseEvent) => this.openSettingsMenu(e.currentTarget as HTMLElement), html: icon('settings') });
    const fsBtn = h('button', { class: 'hbtn icon-only', title: 'Fullscreen (Shift+F)', onclick: () => this.toggleFullscreen(), html: icon('fullscreen') });
    const shotBtn = h('button', { class: 'hbtn icon-only', title: 'Take a snapshot (Alt+S)', onclick: () => this.snapshot(), html: icon('camera') });

    hd.append(logo, symBtn, sep(), intervals, sep(), typeBtn, sep(), indBtn, sep(), alertBtn, sep(), undoBtn, redoBtn, spacer, feedBadge, layoutBtn, settingsBtn, themeBtn, shotBtn, fsBtn);
    this.renderHeader();
  }

  private renderHeader() {
    const { base, quote } = splitSymbol(this.st.symbol);
    this.el.symBtn.innerHTML = '';
    this.el.symBtn.append(symbolBadge(this.st.symbol), h('span', { class: 'sym-name' }, base + (quote ? '' : '')), h('span', { class: 'sym-quote' }, quote));
    this.el.symBtn.insertAdjacentHTML('beforeend', icon('search').replace('width="28" height="28"', 'width="18" height="18"'));

    const iv = this.el.intervals;
    iv.innerHTML = '';
    const favs = this.st.favorites;
    const shown = favs.includes(this.st.interval) ? favs : [...favs, this.st.interval];
    for (const v of INTERVALS.filter((i) => shown.includes(i.value)).map((i) => i.value)) {
      iv.append(h('button', { class: 'hbtn iv' + (v === this.st.interval ? ' active' : ''), onclick: () => this.setInterval(v) }, intervalLabel(v)));
    }
    iv.append(h('button', { class: 'hbtn icon-only chev', title: 'More intervals', html: icon('chevron'), onclick: (e: MouseEvent) => this.openIntervalMenu(e.currentTarget as HTMLElement) }));

    this.el.typeBtn.innerHTML = icon(this.st.chartType);
    this.el.themeBtn.innerHTML = icon(this.st.theme === 'dark' ? 'sun' : 'moon');
    this.renderFeedBadge();
  }

  private renderFeedBadge() {
    const live = this.feed.mode === 'live';
    this.el.feedBadge.className = 'feed-badge ' + (live ? 'live' : 'demo');
    this.el.feedBadge.innerHTML = `<span class="dot"></span>${live ? 'Live · Binance' : 'Demo data'}`;
  }

  private openFeedMenu(anchor: HTMLElement) {
    openMenu(anchor, [
      { label: 'Data source', header: true },
      { label: 'Live (Binance public market data)', active: this.feed.mode === 'live', onClick: () => this.feed.setMode('live') },
      { label: 'Offline demo data', active: this.feed.mode === 'demo', onClick: () => this.feed.setMode('demo') },
    ]);
  }

  private openIntervalMenu(anchor: HTMLElement) {
    const items: MenuItem[] = [];
    let group = '';
    for (const i of INTERVALS) {
      if (i.group !== group) {
        group = i.group;
        items.push({ label: group, header: true });
      }
      const fav = this.st.favorites.includes(i.value);
      items.push({
        label: i.label + (i.group === 'Minutes' ? ' minute' : i.group === 'Hours' ? ' hour' : ''),
        active: i.value === this.st.interval,
        hint: fav ? '★' : '☆',
        onClick: () => this.setInterval(i.value),
      });
    }
    openMenu(anchor, items, 'menu-intervals');
    // star toggles
    document.querySelectorAll('.menu-intervals .menu-item').forEach((row, k) => {
      const iv = INTERVALS[k];
      const hint = row.querySelector('.menu-hint') as HTMLElement | null;
      if (!hint || !iv) return;
      hint.classList.add('star');
      hint.addEventListener('click', (e) => {
        e.stopPropagation();
        const f = new Set(this.st.favorites);
        f.has(iv.value) ? f.delete(iv.value) : f.add(iv.value);
        this.st.favorites = INTERVALS.map((x) => x.value).filter((v) => f.has(v));
        hint.textContent = f.has(iv.value) ? '★' : '☆';
        this.save();
        this.renderHeader();
      });
    });
  }

  private openChartTypeMenu(anchor: HTMLElement) {
    const types: [ChartType, string][] = [
      ['bars', 'Bars'], ['candles', 'Candles'], ['hollow', 'Hollow candles'], ['line', 'Line'], ['area', 'Area'], ['heikin', 'Heikin Ashi'],
    ];
    openMenu(anchor, types.map(([t, l]) => ({ label: l, icon: icon(t), active: t === this.st.chartType, onClick: () => this.setChartType(t) })));
  }

  private openSettingsMenu(anchor: HTMLElement) {
    openMenu(anchor, [
      { label: 'Chart settings', header: true },
      { label: 'Show volume', active: this.st.showVolume, hint: this.st.showVolume ? '✓' : '', onClick: () => this.toggleVolume() },
      { label: 'Logarithmic scale', active: this.st.logScale, hint: this.st.logScale ? '✓' : '', onClick: () => this.toggleLog() },
      { label: 'Reset chart view', hint: 'Alt+R', onClick: () => this.chart.resetView() },
      { label: 'Remove all drawings', onClick: () => this.chart.clearDrawings() },
      { label: 'Remove all indicators', onClick: () => [...this.chart.getIndicators()].forEach((i) => this.chart.removeIndicator(i.uid)) },
      { label: 'Keyboard shortcuts', hint: '?', onClick: () => this.openShortcuts() },
    ]);
  }

  /* ---------- left toolbar ---------- */

  private buildLeftToolbar() {
    const lt = this.el.left;
    const groups: ToolId[][] = [
      ['cursor'],
      ['trend', 'ray', 'extended', 'arrow', 'hline', 'hray', 'vline', 'cross'],
      ['fib'],
      ['rect', 'brush'],
      ['text'],
      ['long', 'short'],
      ['measure'],
    ];
    const current = new Map<number, ToolId>();
    groups.forEach((g, gi) => {
      current.set(gi, g[0]);
      const btn = h('button', { class: 'tool-btn', title: TOOL_NAMES[g[0]], html: icon(g[0]) });
      btn.dataset.tool = g[0];
      btn.addEventListener('click', () => this.setActiveTool(current.get(gi)!));
      lt.append(btn);
      this.toolButtons.set('g' + gi, btn);
      if (g.length > 1) {
        const more = h('button', { class: 'tool-more', title: 'More tools', html: '<svg viewBox="0 0 6 6" width="6" height="6"><path d="M0 6h6V0z" fill="currentColor"/></svg>' });
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          openMenu(btn, g.map((t) => ({
            label: TOOL_NAMES[t], icon: icon(t), active: t === current.get(gi),
            onClick: () => {
              current.set(gi, t);
              btn.innerHTML = icon(t);
              btn.title = TOOL_NAMES[t];
              btn.dataset.tool = t;
              this.setActiveTool(t);
            },
          })));
        });
        const wrap = h('div', { class: 'tool-wrap' });
        btn.replaceWith(wrap);
        wrap.append(btn, more);
      }
      if (gi === 0 || gi === 2 || gi === 5) lt.append(h('div', { class: 'tool-sep' }));
    });
    lt.append(h('div', { class: 'tool-sep' }));
    const magnet = h('button', { class: 'tool-btn', title: 'Magnet mode (snap to OHLC)', html: icon('magnet') });
    magnet.addEventListener('click', () => {
      const on = !magnet.classList.contains('active');
      magnet.classList.toggle('active', on);
      this.chart.setMagnet(on);
    });
    const stay = h('button', { class: 'tool-btn', title: 'Stay in drawing mode', html: icon('lockDraw') });
    stay.addEventListener('click', () => {
      const on = !stay.classList.contains('active');
      stay.classList.toggle('active', on);
      this.chart.setStayInDrawMode(on);
    });
    const zin = h('button', { class: 'tool-btn', title: 'Zoom in', html: icon('zoomIn'), onclick: () => this.chart.zoom(1.25) });
    const zout = h('button', { class: 'tool-btn', title: 'Zoom out', html: icon('zoomOut'), onclick: () => this.chart.zoom(0.8) });
    const trash = h('button', { class: 'tool-btn', title: 'Remove all drawings', html: icon('trash'), onclick: () => this.chart.clearDrawings() });
    lt.append(magnet, stay, h('div', { class: 'tool-sep' }), zin, zout, h('div', { class: 'tool-sep' }), trash);
    this.setActiveTool('cursor');
  }

  private setActiveTool(t: ToolId) {
    this.el.left.querySelectorAll('.tool-btn[data-tool]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.tool === t));
    this.chart?.setTool(t);
  }

  /* ---------- drawing properties bar ---------- */

  private renderDrawingBar(d: ReturnType<Chart['getSelected']>) {
    const bar = this.el.drawingBar;
    bar.innerHTML = '';
    bar.classList.toggle('hidden', !d);
    if (!d) return;
    const colors = ['#2962ff', '#f23645', '#089981', '#ff9800', '#9c27b0', '#00bcd4', '#787b86', '#ffffff', '#000000'];
    const sw = h('div', { class: 'swatches' });
    for (const c of colors) {
      sw.append(h('button', { class: 'swatch' + (d.color === c ? ' active' : ''), style: { background: c }, title: c, onclick: () => { this.chart.updateSelected({ color: c }); this.renderDrawingBar(this.chart.getSelected()); } }));
    }
    const widths = h('div', { class: 'widths' });
    for (const w of [1, 2, 3, 4]) {
      widths.append(h('button', { class: 'wbtn' + (d.width === w ? ' active' : ''), title: `${w}px`, onclick: () => { this.chart.updateSelected({ width: w }); this.renderDrawingBar(this.chart.getSelected()); } }, h('span', { style: { height: w + 'px' } })));
    }
    const lock = h('button', { class: 'hbtn icon-only' + (d.locked ? ' active' : ''), title: d.locked ? 'Unlock' : 'Lock', html: icon('lockDraw'), onclick: () => { this.chart.updateSelected({ locked: !d.locked }); this.renderDrawingBar(this.chart.getSelected()); } });
    const del = h('button', { class: 'hbtn icon-only', title: 'Remove (Del)', html: icon('trash'), onclick: () => this.chart.deleteSelected() });
    const items: (HTMLElement | null)[] = [h('span', { class: 'db-name' }, TOOL_NAMES[d.type]), sw, widths];
    if (d.type === 'text') items.push(h('button', { class: 'hbtn', onclick: () => { const t = prompt('Text', d.text ?? ''); if (t !== null) this.chart.updateSelected({ text: t }); } }, 'Edit text'));
    if (d.type === 'hline' || d.type === 'hray') items.push(h('button', { class: 'hbtn', title: 'Create alert at this level', onclick: () => this.openAlertDialog(d.pts[0].p) }, `${'Alert'}`));
    items.push(lock, del);
    bar.append(...items.filter(Boolean) as HTMLElement[]);
  }

  /* ---------- right bar + panel ---------- */

  private rightTab: 'watchlist' | 'alerts' | 'info' = 'watchlist';

  private buildRightBar() {
    const rb = this.el.rightBar;
    rb.innerHTML = '';
    const tabs: [typeof this.rightTab, string, string][] = [
      ['watchlist', 'watchlist', 'Watchlist'],
      ['alerts', 'alert', 'Alerts'],
      ['info', 'info', 'Symbol details'],
    ];
    for (const [id, ic, title] of tabs) {
      rb.append(h('button', {
        class: 'rb-btn' + (this.st.rightPanel && this.rightTab === id ? ' active' : ''), title, html: icon(ic),
        onclick: () => {
          if (this.st.rightPanel && this.rightTab === id) this.st.rightPanel = false;
          else {
            this.st.rightPanel = true;
            this.rightTab = id;
          }
          this.save();
          this.buildRightBar();
          this.buildRightPanel();
        },
      }));
    }
  }

  private buildRightPanel() {
    const rp = this.el.right;
    rp.classList.toggle('hidden', !this.st.rightPanel);
    rp.innerHTML = '';
    if (!this.st.rightPanel) return;
    if (this.rightTab === 'watchlist') this.buildWatchlist(rp);
    else if (this.rightTab === 'alerts') this.buildAlertsPanel(rp);
    else this.buildInfoPanel(rp);
  }

  private buildWatchlist(rp: HTMLElement) {
    const head = h('div', { class: 'panel-head' },
      h('span', { class: 'panel-title' }, 'Watchlist'),
      h('button', { class: 'icon-btn', title: 'Add symbol', html: icon('plus'), onclick: () => this.openSymbolSearch(true) }),
    );
    const cols = h('div', { class: 'wl-cols' }, h('span', {}, 'Symbol'), h('span', {}, 'Last'), h('span', {}, 'Chg%'));
    const list = h('div', { class: 'wl-list' });
    this.el.wlList = list;
    rp.append(head, cols, list);
    this.renderWatchlist();
  }

  private renderWatchlist() {
    const list = this.el.wlList;
    if (!list || !list.isConnected) return;
    list.innerHTML = '';
    for (const s of this.st.watchlist) {
      const t = this.tickers.get(s);
      const { base, quote } = splitSymbol(s);
      const row = h('div', { class: 'wl-row' + (s === this.st.symbol ? ' active' : ''), onclick: () => this.setSymbol(s) },
        h('span', { class: 'wl-sym' }, symbolBadge(s), h('b', {}, base), h('small', {}, quote)),
        h('span', { class: 'wl-last' }, t ? fmtPrice(t.last) : '—'),
        h('span', { class: 'wl-chg ' + (t ? (t.changePct >= 0 ? 'up' : 'down') : '') }, t ? fmtPct(t.changePct) : ''),
        h('button', { class: 'wl-x', title: 'Remove', html: '&times;', onclick: (e: MouseEvent) => { e.stopPropagation(); this.removeFromWatchlist(s); } }),
      );
      row.dataset.sym = s;
      list.append(row);
    }
  }

  private updateWatchRow(t: Ticker) {
    const row = this.el.wlList?.querySelector(`[data-sym="${t.symbol}"]`);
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

  private removeFromWatchlist(s: string) {
    this.st.watchlist = this.st.watchlist.filter((x) => x !== s);
    this.save();
    this.renderWatchlist();
    this.subscribeWatchlist();
  }

  private addToWatchlist(s: string) {
    if (!this.st.watchlist.includes(s)) this.st.watchlist.push(s);
    this.save();
    this.renderWatchlist();
    this.subscribeWatchlist();
  }

  private buildInfoPanel(rp: HTMLElement) {
    const t = this.tickers.get(this.st.symbol);
    const { base, quote } = splitSymbol(this.st.symbol);
    const bars = this.chart.getBars();
    const last = bars[bars.length - 1];
    const row = (k: string, v: string, cls = '') => h('div', { class: 'info-row' }, h('span', {}, k), h('b', { class: cls }, v));
    rp.append(
      h('div', { class: 'panel-head' }, h('span', { class: 'panel-title' }, 'Symbol details')),
      h('div', { class: 'info-hero' },
        h('div', { class: 'info-sym' }, symbolBadge(this.st.symbol), h('b', {}, `${base}/${quote}`)),
        h('div', { class: 'info-price ' + ((t?.changePct ?? 0) >= 0 ? 'up' : 'down') }, t ? fmtPrice(t.last) : last ? fmtPrice(last.close) : '—'),
        h('div', { class: 'info-chg ' + ((t?.changePct ?? 0) >= 0 ? 'up' : 'down') }, t ? `${t.change >= 0 ? '+' : ''}${fmtPrice(t.change)} (${fmtPct(t.changePct)})` : ''),
      ),
      row('Exchange', this.feed.mode === 'live' ? 'Binance' : 'Demo'),
      row('24h High', t ? fmtPrice(t.high) : '—'),
      row('24h Low', t ? fmtPrice(t.low) : '—'),
      row(`24h Volume (${base})`, t ? Math.round(t.volume).toLocaleString('en-US') : '—'),
      row(`24h Volume (${quote})`, t ? Math.round(t.quoteVolume).toLocaleString('en-US') : '—'),
      row('Interval', intervalLabel(this.st.interval)),
      row('Bars loaded', String(bars.length)),
    );
    this.el.infoPanel = rp;
  }

  /* ---------- bottom bar ---------- */

  private buildBottomBar() {
    const b = this.el.bottom;
    const ranges: [string, string, string][] = [
      ['1D', '5m', '1 day'], ['5D', '30m', '5 days'], ['1M', '2h', '1 month'], ['3M', '6h', '3 months'], ['6M', '12h', '6 months'], ['1Y', '1d', '1 year'], ['5Y', '1w', '5 years'], ['All', '1M', 'All data'],
    ];
    const left = h('div', { class: 'ranges' });
    for (const [l, iv, title] of ranges) left.append(h('button', { class: 'hbtn small', title, onclick: () => this.setInterval(iv) }, l));
    const clock = h('span', { class: 'clock' });
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const tick = () => (clock.textContent = new Date().toLocaleTimeString('en-GB') + ' (' + tz + ')');
    tick();
    setInterval(tick, 1000);
    const logBtn = h('button', { class: 'hbtn small toggle' + (this.st.logScale ? ' active' : ''), title: 'Logarithmic scale', onclick: () => this.toggleLog() }, 'log');
    const autoBtn = h('button', { class: 'hbtn small', title: 'Reset view / auto scale', onclick: () => this.chart.resetView() }, 'auto');
    this.el.logBtn = logBtn;
    b.append(left, h('div', { class: 'spacer' }), clock, h('div', { class: 'hsep' }), logBtn, autoBtn);
  }

  /* ================================================================ actions */

  private setSymbol(s: string) {
    if (s === this.st.symbol) return;
    this.persistChart();
    this.st.symbol = s;
    this.save();
    this.renderHeader();
    this.renderWatchlist();
    this.loadSymbol(true);
  }

  private setInterval(v: string) {
    if (v === this.st.interval) return;
    this.st.interval = v;
    this.save();
    this.renderHeader();
    this.loadSymbol(true, false);
  }

  private setChartType(t: ChartType) {
    this.st.chartType = t;
    this.chart.setChartType(t);
    this.save();
    this.renderHeader();
  }

  private toggleTheme() {
    this.st.theme = this.st.theme === 'dark' ? 'light' : 'dark';
    this.applyTheme();
    this.save();
    this.renderHeader();
  }

  private applyTheme() {
    document.documentElement.dataset.theme = this.st.theme;
    this.chart?.setTheme(this.st.theme === 'dark' ? DARK_THEME : LIGHT_THEME);
  }

  private toggleVolume() {
    this.st.showVolume = !this.st.showVolume;
    this.chart.setVolumeVisible(this.st.showVolume);
    this.save();
  }

  private toggleLog() {
    this.st.logScale = !this.st.logScale;
    this.chart.setLogScale(this.st.logScale);
    this.el.logBtn?.classList.toggle('active', this.st.logScale);
    this.save();
  }

  private toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  }

  private snapshot() {
    const url = this.chart.screenshot();
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.st.symbol}_${this.st.interval}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    a.click();
    toast('Snapshot saved');
  }

  /* ---------- data loading ---------- */

  private async loadSymbol(restoreState: boolean, resetView = true) {
    const seq = ++this.loadSeq;
    const { symbol, interval } = this.st;
    this.unsubBars?.();
    this.unsubBars = null;
    this.el.chartArea.classList.add('loading');
    const bars = await this.feed.history(symbol, interval, 1000);
    if (seq !== this.loadSeq) return;
    this.el.chartArea.classList.remove('loading');
    if (!bars.length) {
      toast(`No data for ${symbol}`);
      return;
    }
    if (restoreState) {
      const saved = this.st.charts[symbol] ?? this.st.charts['*'];
      this.chart.setState(saved ?? { drawings: [], indicators: [] });
      if (!saved && !this.st.charts['*']) {
        // first visit: a sensible default indicator
        this.chart.addIndicator('ema', { length: 50 }, false);
      }
    }
    const { base, quote } = splitSymbol(symbol);
    this.chart.setWatermark(`${base}${quote}, ${intervalLabel(interval)}`, `${base} / ${quote} · ${intervalLabel(interval)} · ${this.feed.mode === 'live' ? 'Binance' : 'Demo'}`);
    this.chart.setData(bars, intervalMs(interval), resetView);
    document.title = `${base}${quote} ${fmtPrice(bars[bars.length - 1].close)} · FreeTrading`;
    this.unsubBars = this.feed.subscribeBars(symbol, interval, (bar) => {
      if (seq !== this.loadSeq) return;
      this.chart.update(bar);
      document.title = `${base}${quote} ${fmtPrice(bar.close)} · FreeTrading`;
      this.checkAlerts(symbol, bar.close);
    });
    if (this.rightTab === 'info' && this.st.rightPanel) this.buildRightPanel();
  }

  private async loadOlder(firstTime: number) {
    const seq = this.loadSeq;
    const older = await this.feed.history(this.st.symbol, this.st.interval, 1000, firstTime - 1);
    if (seq !== this.loadSeq) return;
    this.chart.prependBars(older);
  }

  private async refreshTickers() {
    const list = await this.feed.tickers();
    this.allSymbols = list.sort((a, b) => b.quoteVolume - a.quoteVolume);
    for (const t of list) if (!this.tickers.has(t.symbol) || this.feed.mode === 'demo') this.tickers.set(t.symbol, t);
    this.renderWatchlist();
  }

  private subscribeWatchlist() {
    this.unsubTickers.forEach((u) => u());
    this.unsubTickers = [];
    const syms = new Set([...this.st.watchlist, this.st.symbol]);
    for (const s of syms) {
      this.unsubTickers.push(this.feed.subscribeTicker(s, (t) => {
        this.tickers.set(t.symbol, t);
        this.updateWatchRow(t);
        if (t.symbol === this.st.symbol && this.rightTab === 'info' && this.st.rightPanel) {
          const p = this.el.right.querySelector('.info-price');
          if (p) {
            p.textContent = fmtPrice(t.last);
            p.className = 'info-price ' + (t.changePct >= 0 ? 'up' : 'down');
          }
        }
      }));
    }
  }

  /* ---------- persistence ---------- */

  private save() {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(this.st));
      } catch (e) {
        console.warn('save failed', e);
      }
    }, 200);
  }

  private persistChart() {
    const s = this.chart.getState();
    this.st.charts[this.st.symbol] = s;
    // indicators follow the user across symbols as a template
    this.st.charts['*'] = { drawings: [], indicators: s.indicators };
    this.save();
  }

  private openLayoutMenu(anchor: HTMLElement) {
    const names = Object.keys(this.st.layouts);
    const items: MenuItem[] = [
      { label: 'Save layout as…', icon: icon('save'), onClick: () => {
        const name = prompt('Layout name', `${this.st.symbol} ${intervalLabel(this.st.interval)}`);
        if (!name) return;
        this.st.layouts[name] = { symbol: this.st.symbol, interval: this.st.interval, chartType: this.st.chartType, state: this.chart.getState() };
        this.save();
        toast(`Layout "${name}" saved`);
      } },
      { label: 'Export layout (JSON)', onClick: () => this.exportLayout() },
      { label: 'Import layout (JSON)', onClick: () => this.importLayout() },
      { label: 'Copy link to this chart', onClick: () => {
        const url = `${location.origin}${location.pathname}?symbol=${this.st.symbol}&interval=${this.st.interval}`;
        navigator.clipboard?.writeText(url).then(() => toast('Link copied'), () => prompt('Link', url));
      } },
    ];
    if (names.length) {
      items.push({ label: 'Saved layouts', header: true });
      for (const n of names) items.push({ label: n, onClick: () => this.applyLayout(n), hint: '✕' });
    }
    openMenu(anchor, items, 'menu-layouts');
    document.querySelectorAll('.menu-layouts .menu-item').forEach((row) => {
      const label = row.querySelector('.menu-label')?.textContent ?? '';
      const hint = row.querySelector('.menu-hint') as HTMLElement | null;
      if (!hint || !this.st.layouts[label]) return;
      hint.classList.add('star');
      hint.title = 'Delete';
      hint.addEventListener('click', (e) => {
        e.stopPropagation();
        delete this.st.layouts[label];
        this.save();
        row.remove();
      });
    });
  }

  private applyLayout(name: string) {
    const l = this.st.layouts[name];
    if (!l) return;
    this.st.symbol = l.symbol;
    this.st.interval = l.interval;
    this.st.chartType = l.chartType;
    this.st.charts[l.symbol] = l.state;
    this.chart.setChartType(l.chartType);
    this.save();
    this.renderHeader();
    this.renderWatchlist();
    this.loadSymbol(true);
    toast(`Layout "${name}" loaded`);
  }

  private exportLayout() {
    const data = { app: 'FreeTrading', version: 1, symbol: this.st.symbol, interval: this.st.interval, chartType: this.st.chartType, state: this.chart.getState() };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.st.symbol}_${this.st.interval}_layout.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  private importLayout() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const d = JSON.parse(await f.text());
        if (!d.state || !d.symbol) throw new Error('invalid');
        this.st.layouts['Imported ' + new Date().toLocaleString()] = { symbol: d.symbol, interval: d.interval ?? '1h', chartType: d.chartType ?? 'candles', state: d.state };
        this.st.symbol = d.symbol;
        this.st.interval = d.interval ?? this.st.interval;
        this.st.charts[d.symbol] = d.state;
        this.save();
        this.renderHeader();
        this.loadSymbol(true);
        toast('Layout imported');
      } catch {
        toast('Invalid layout file');
      }
    };
    inp.click();
  }

  /* ================================================================ dialogs */

  private openSymbolSearch(addMode = false, initial = '') {
    const input = h('input', { class: 'search-input', placeholder: 'Search symbol, e.g. BTC, ETHUSDT, SOL', value: initial, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    const filters = h('div', { class: 'search-filters' });
    let quoteFilter = 'All';
    for (const q of ['All', 'USDT', 'FDUSD', 'BTC', 'ETH']) {
      filters.append(h('button', { class: 'chip' + (q === quoteFilter ? ' active' : ''), onclick: (e: MouseEvent) => {
        quoteFilter = q;
        filters.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
        (e.currentTarget as HTMLElement).classList.add('active');
        render();
      } }, q));
    }
    const list = h('div', { class: 'search-list' });
    const body = h('div', { class: 'search-body' }, h('div', { class: 'search-box', html: icon('search') }, input), filters, list);
    let sel = 0;
    let results: Ticker[] = [];
    const choose = (t: Ticker) => {
      m.close();
      if (addMode) this.addToWatchlist(t.symbol);
      else this.setSymbol(t.symbol);
    };
    const render = () => {
      const q = input.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const src = this.allSymbols.length ? this.allSymbols : [...this.tickers.values()];
      results = src.filter((t) => (quoteFilter === 'All' || splitSymbol(t.symbol).quote === quoteFilter) && (!q || t.symbol.includes(q)));
      if (q) results.sort((a, b) => Number(b.symbol.startsWith(q)) - Number(a.symbol.startsWith(q)) || b.quoteVolume - a.quoteVolume);
      results = results.slice(0, 80);
      sel = Math.min(sel, Math.max(0, results.length - 1));
      list.innerHTML = '';
      if (!results.length) list.append(h('div', { class: 'search-empty' }, src.length ? 'No symbols match your criteria' : 'Loading symbols…'));
      results.forEach((t, i) => {
        const { base, quote } = splitSymbol(t.symbol);
        const inWl = this.st.watchlist.includes(t.symbol);
        list.append(h('div', { class: 'search-row' + (i === sel ? ' sel' : ''), onclick: () => choose(t), onmouseenter: () => { sel = i; list.querySelectorAll('.search-row').forEach((r, k) => r.classList.toggle('sel', k === sel)); } },
          symbolBadge(t.symbol),
          h('span', { class: 'sr-sym' }, h('b', {}, base), quote),
          h('span', { class: 'sr-desc' }, `${base} / ${quote === 'USDT' ? 'TetherUS' : quote}`),
          h('span', { class: 'sr-price' }, fmtPrice(t.last)),
          h('span', { class: 'sr-chg ' + (t.changePct >= 0 ? 'up' : 'down') }, fmtPct(t.changePct)),
          h('span', { class: 'sr-ex' }, this.feed.mode === 'live' ? 'BINANCE' : 'DEMO'),
          h('button', { class: 'sr-add' + (inWl ? ' on' : ''), title: inWl ? 'In watchlist' : 'Add to watchlist', html: icon(inWl ? 'starFill' : 'star'), onclick: (e: MouseEvent) => {
            e.stopPropagation();
            inWl ? this.removeFromWatchlist(t.symbol) : this.addToWatchlist(t.symbol);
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
        if (results[sel]) choose(results[sel]);
        else {
          const q = input.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (q) {
            m.close();
            addMode ? this.addToWatchlist(q) : this.setSymbol(q);
          }
        }
        return;
      } else return;
      e.preventDefault();
      list.querySelectorAll('.search-row').forEach((r, k) => r.classList.toggle('sel', k === sel));
      list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
    });
    const m = openModal(addMode ? 'Add symbol' : 'Symbol Search', body, { width: 720 });
    render();
    if (!this.allSymbols.length) this.refreshTickers().then(render);
    setTimeout(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  private openIndicators() {
    const input = h('input', { class: 'search-input', placeholder: 'Search', autocomplete: 'off' }) as HTMLInputElement;
    const list = h('div', { class: 'ind-list' });
    const render = () => {
      const q = input.value.trim().toLowerCase();
      list.innerHTML = '';
      for (const d of INDICATORS.filter((d) => !q || d.name.toLowerCase().includes(q) || d.short.toLowerCase().includes(q))) {
        list.append(h('div', { class: 'ind-row', onclick: () => {
          this.chart.addIndicator(d.id);
          toast(`${d.name} added`);
        } }, h('span', { class: 'ind-name' }, d.name), h('span', { class: 'ind-tag' }, d.overlay ? 'Overlay' : 'Oscillator')));
      }
    };
    input.addEventListener('input', render);
    const body = h('div', { class: 'search-body' }, h('div', { class: 'search-box', html: icon('search') }, input), h('div', { class: 'ind-hint' }, 'Click to add. Multiple instances are allowed.'), list);
    openModal('Indicators', body, { width: 520 });
    render();
    setTimeout(() => input.focus());
  }

  private indicatorAction(uid: string, act: 'hide' | 'settings' | 'remove') {
    if (act === 'remove') this.chart.removeIndicator(uid);
    else if (act === 'hide') this.chart.toggleIndicator(uid);
    else this.openIndicatorSettings(uid);
  }

  private openIndicatorSettings(uid: string) {
    const inst = this.chart.getIndicators().find((i) => i.uid === uid);
    const def = inst && indicatorDef(inst.defId);
    if (!inst || !def) return;
    const inputs: Record<string, HTMLInputElement> = {};
    const colorInputs: HTMLInputElement[] = [];
    const form = h('div', { class: 'form' });
    if (def.params.length) form.append(h('div', { class: 'form-section' }, 'Inputs'));
    for (const p of def.params) {
      const inp = h('input', { type: 'number', value: String(inst.params[p.key]), min: p.min, max: p.max, step: p.step ?? 1 }) as HTMLInputElement;
      inputs[p.key] = inp;
      form.append(h('label', { class: 'form-row' }, h('span', {}, p.label), inp));
    }
    form.append(h('div', { class: 'form-section' }, 'Style'));
    def.plots.forEach((pd, k) => {
      const c = h('input', { type: 'color', value: inst.colors?.[k] ?? pd.color }) as HTMLInputElement;
      colorInputs.push(c);
      form.append(h('label', { class: 'form-row' }, h('span', {}, pd.name), c));
    });
    const apply = () => {
      const params: Record<string, number> = {};
      for (const p of def.params) {
        let v = parseFloat(inputs[p.key].value);
        if (isNaN(v)) v = p.def;
        if (p.min !== undefined) v = Math.max(p.min, v);
        if (p.max !== undefined) v = Math.min(p.max, v);
        params[p.key] = v;
      }
      this.chart.updateIndicator(uid, params, colorInputs.map((c) => c.value));
      m.close();
    };
    const footer = h('div', { class: 'modal-foot' },
      h('button', { class: 'btn', onclick: () => { def.params.forEach((p) => (inputs[p.key].value = String(p.def))); def.plots.forEach((pd, k) => (colorInputs[k].value = pd.color)); } }, 'Defaults'),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: apply }, 'Ok'),
    );
    const m = openModal(def.name, form, { width: 380, footer });
  }

  /* ---------- alerts ---------- */

  private openAlertDialog(price?: number) {
    const last = this.chart.lastBar()?.close ?? 0;
    const p = price ?? last;
    const condSel = h('select', {}, h('option', { value: 'above' }, 'Crossing up'), h('option', { value: 'below' }, 'Crossing down')) as HTMLSelectElement;
    condSel.value = p >= last ? 'above' : 'below';
    const priceInp = h('input', { type: 'number', value: String(+p.toPrecision(8)), step: 'any' }) as HTMLInputElement;
    const form = h('div', { class: 'form' },
      h('label', { class: 'form-row' }, h('span', {}, 'Symbol'), h('b', {}, this.st.symbol)),
      h('label', { class: 'form-row' }, h('span', {}, 'Condition'), condSel),
      h('label', { class: 'form-row' }, h('span', {}, 'Price'), priceInp),
      h('div', { class: 'ind-hint' }, 'Alerts are checked while this page is open. A browser notification and a sound are triggered.'),
    );
    const create = () => {
      const v = parseFloat(priceInp.value);
      if (!isFinite(v)) return;
      this.st.alerts.push({ id: Math.random().toString(36).slice(2), symbol: this.st.symbol, price: v, cond: condSel.value as any, active: true, created: Date.now() });
      this.save();
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
      m.close();
      toast('Alert created');
      if (this.rightTab === 'alerts') this.buildRightPanel();
    };
    const footer = h('div', { class: 'modal-foot' }, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: create }, 'Create'));
    const m = openModal('Create alert', form, { width: 380, footer });
  }

  private buildAlertsPanel(rp: HTMLElement) {
    rp.append(h('div', { class: 'panel-head' }, h('span', { class: 'panel-title' }, 'Alerts'), h('button', { class: 'icon-btn', title: 'Create alert', html: icon('plus'), onclick: () => this.openAlertDialog() })));
    const list = h('div', { class: 'al-list' });
    if (!this.st.alerts.length) list.append(h('div', { class: 'search-empty' }, 'No alerts yet. Create one with the Alert button or Alt+A.'));
    for (const a of [...this.st.alerts].reverse()) {
      list.append(h('div', { class: 'al-row' + (a.active ? '' : ' fired') },
        h('div', {}, h('b', {}, a.symbol), h('div', { class: 'al-desc' }, `${a.cond === 'above' ? 'Crossing up' : 'Crossing down'} ${fmtPrice(a.price)}`)),
        h('span', { class: 'al-state' }, a.active ? 'Active' : 'Triggered'),
        h('button', { class: 'wl-x', title: 'Delete', html: '&times;', onclick: () => {
          this.st.alerts = this.st.alerts.filter((x) => x !== a);
          this.save();
          this.buildRightPanel();
        } }),
      ));
    }
    rp.append(list);
  }

  private lastPrices = new Map<string, number>();

  private checkAlerts(symbol: string, price: number) {
    const prev = this.lastPrices.get(symbol);
    this.lastPrices.set(symbol, price);
    if (prev === undefined) return;
    let fired = false;
    for (const a of this.st.alerts) {
      if (!a.active || a.symbol !== symbol) continue;
      if ((a.cond === 'above' && prev < a.price && price >= a.price) || (a.cond === 'below' && prev > a.price && price <= a.price)) {
        a.active = false;
        fired = true;
        const msg = `${symbol} ${a.cond === 'above' ? 'crossed up' : 'crossed down'} ${fmtPrice(a.price)}`;
        toast('🔔 ' + msg, 6000);
        beep();
        if ('Notification' in window && Notification.permission === 'granted') new Notification('FreeTrading alert', { body: msg });
      }
    }
    if (fired) {
      this.save();
      if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
    }
  }

  private openShortcuts() {
    const rows: [string, string][] = [
      ['Any letter', 'Symbol search'], ['/', 'Indicators'], ['Alt + T', 'Trend line'], ['Alt + H', 'Horizontal line'], ['Alt + V', 'Vertical line'],
      ['Alt + F', 'Fib retracement'], ['Alt + A', 'Create alert'], ['Alt + S', 'Snapshot'], ['Alt + R', 'Reset chart view'], ['Ctrl + Z / Ctrl + Y', 'Undo / Redo'],
      ['Delete', 'Remove selected drawing'], ['Esc', 'Cancel drawing / deselect'], ['+ / −', 'Zoom in / out'], ['Shift + F', 'Fullscreen'],
      ['Mouse wheel', 'Zoom'], ['Drag price axis', 'Scale price'], ['Drag time axis', 'Scale time'], ['Double-click axis', 'Reset scale'],
    ];
    const t = h('div', { class: 'shortcuts' });
    for (const [k, v] of rows) t.append(h('div', { class: 'sc-row' }, h('kbd', {}, k), h('span', {}, v)));
    openModal('Keyboard shortcuts', t, { width: 420 });
  }

  /* ================================================================ hotkeys */

  private bindHotkeys() {
    document.addEventListener('keydown', (e) => {
      const tgt = e.target as HTMLElement;
      if (tgt.closest('input, textarea, select') || document.querySelector('.modal-overlay')) return;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        this.chart.undo();
      } else if ((e.ctrlKey || e.metaKey) && (k.toLowerCase() === 'y' || (k.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        this.chart.redo();
      } else if (e.altKey) {
        const map: Record<string, ToolId> = { t: 'trend', h: 'hline', v: 'vline', f: 'fib', c: 'cross' };
        const kk = e.code.replace('Key', '').toLowerCase();
        if (map[kk]) {
          e.preventDefault();
          this.setActiveTool(map[kk]);
        } else if (kk === 'a') {
          e.preventDefault();
          this.openAlertDialog();
        } else if (kk === 's') {
          e.preventDefault();
          this.snapshot();
        } else if (kk === 'r') {
          e.preventDefault();
          this.chart.resetView();
        }
      } else if (k === 'Delete' || k === 'Backspace') {
        if (this.chart.getSelected()) {
          e.preventDefault();
          this.chart.deleteSelected();
        }
      } else if (k === 'Escape') {
        closeMenu();
        this.setActiveTool('cursor');
      } else if (k === '/') {
        e.preventDefault();
        this.openIndicators();
      } else if (k === '?') {
        this.openShortcuts();
      } else if (k === '+' || k === '=') {
        this.chart.zoom(1.25);
      } else if (k === '-') {
        this.chart.zoom(0.8);
      } else if (k === 'F' && e.shiftKey) {
        this.toggleFullscreen();
      } else if (/^[a-zA-Z0-9]$/.test(k) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        this.openSymbolSearch(false, k.toUpperCase());
      }
    });
  }
}

function beep() {
  try {
    const ac = new AudioContext();
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.6);
    o.connect(g).connect(ac.destination);
    o.start();
    o.stop(ac.currentTime + 0.6);
  } catch {
    /* ignore */
  }
}
