import { Chart, DARK_THEME, LIGHT_THEME, type AlertLine, type ChartState, type ContextInfo } from './engine/chart';
import { INDICATORS, indicatorDef } from './engine/indicators';
import { TOOL_NAMES, type Drawing, type ToolId } from './engine/drawings';
import { MarketFeed, type FeedTicker } from './data/feed';
import { pairLabel, parseSym, symId } from './data/exchange';
import { INTERVALS, intervalLabel, intervalMs, type Bar, type ChartType } from './types';
import { icon } from './ui/icons';
import { closeMenu, exBadge, fmtPct, fmtPrice, h, openContextMenu, openMenu, openModal, toast, type MenuItem } from './ui/dom';
import { openChartSettings, openIndicatorSettings } from './ui/settings';
import { COND_LABEL, openAlertDialog, type Alert, type AlertDefaults } from './ui/alerts';
import { isSection, listItems, renderWatchlistPanel, SECTION, updateWatchRow, type Watchlist, type WatchlistHost } from './ui/watchlist';
import { openSymbolSearch } from './ui/search';
import { notify, playSound } from './ui/sound';
import { onArcusAuthChanged, pushArcusLevels, readArcusLevels, readPhoneState, arcusSignOut, type User } from './ui/firebase';
import { US_STOCKS } from './data/newsdata';
import { openArcusLoginModal } from './ui/arcusLogin';
import { News } from './ui/news';
import { ReportHost } from './ui/report';
import { AgentTab, type SetupLines } from './ui/agenttab';
import { AnalysisTab } from './ui/analysistab';
import { agentCandles, buildUniverse } from './data/agentfeed';
import { type Sig2 } from './data/engine';

const NEWS_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16v14H6a2 2 0 0 1-2-2zM24 10v8a2 2 0 0 1-2 2h-2"/><path d="M8 11h8M8 15h5"/></svg>';
const AGENT_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="9" width="14" height="11" rx="3"/><path d="M14 9V5M11 5h6"/><circle cx="11.5" cy="14.5" r="1" fill="currentColor"/><circle cx="16.5" cy="14.5" r="1" fill="currentColor"/><path d="M4 14v3M24 14v3"/></svg>';

interface AppState {
  symbol: string;
  interval: string;
  chartType: ChartType;
  theme: 'dark' | 'light';
  watchlists: Watchlist[];
  activeList: string;
  favorites: string[];
  favoriteTools: ToolId[];
  favBarPos: { x: number; y: number } | null;
  chartView: { spacing: number; rightOffset: number } | null;
  showVolume: boolean;
  logScale: boolean;
  rightPanel: boolean;
  panelWidth: number;
  charts: Record<string, ChartState>;
  layouts: Record<string, { symbol: string; interval: string; chartType: ChartType; state: ChartState }>;
  alerts: Alert[];
  alertDefaults: AlertDefaults;
}

const DEFAULT_LISTS: Watchlist[] = [
  {
    id: 'main',
    name: 'My list',
    items: [
      SECTION + 'Majors', 'BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'OKX:BTC-USDT', 'OKX:ETH-USDT', 'ARCUS:BTC-USD', 'ARCUS:ETH-USD',
      SECTION + 'Altcoins', 'BINANCE:SOLUSDT', 'BINANCE:BNBUSDT', 'BINANCE:XRPUSDT', 'BINANCE:ADAUSDT', 'OKX:SOL-USDT', 'ARCUS:SOL-USD',
    ],
  },
];

const STORE_KEY = 'ft.state';

function loadState(): AppState {
  const def: AppState = {
    symbol: 'BINANCE:BTCUSDT', interval: '1h', chartType: 'candles', theme: 'dark',
    watchlists: JSON.parse(JSON.stringify(DEFAULT_LISTS)), activeList: 'main',
    favorites: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'], favoriteTools: [], favBarPos: null, chartView: null,
    showVolume: true, logScale: false,
    rightPanel: true, panelWidth: 300, charts: {}, layouts: {}, alerts: [],
    alertDefaults: { sound: 'chime', volume: 0.6, repeat: 1, notify: true, popup: true },
  };
  let st = def;
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    st = { ...def, ...raw, alertDefaults: { ...def.alertDefaults, ...(raw.alertDefaults ?? {}) } };
    // migrate v1 (plain symbol + single watchlist)
    if (!st.watchlists?.length) {
      const old: string[] = raw.watchlist ?? [];
      st.watchlists = [{ id: 'main', name: 'My list', items: old.map((s) => (s.includes(':') ? s : symId('BINANCE', s))) }];
      st.activeList = 'main';
    }
    if (st.symbol && !st.symbol.includes(':')) st.symbol = symId('BINANCE', st.symbol);
    st.favoriteTools = Array.isArray(st.favoriteTools) ? st.favoriteTools.filter((t: ToolId) => t in TOOL_NAMES) : [];
    st.favBarPos = st.favBarPos && typeof st.favBarPos.x === 'number' ? st.favBarPos : null;
    st.chartView = st.chartView && typeof st.chartView.spacing === 'number' ? st.chartView : null;
    if (st.charts) {
      const fixed: Record<string, ChartState> = {};
      for (const [k, v] of Object.entries(st.charts)) fixed[k === '*' || k.includes(':') ? k : symId('BINANCE', k)] = v as ChartState;
      st.charts = fixed;
    }
    st.alerts = (st.alerts ?? []).map((a: any) => ({
      ...a,
      symbol: a.symbol?.includes(':') ? a.symbol : symId('BINANCE', a.symbol ?? 'BTCUSDT'),
      message: a.message ?? '', sound: a.sound ?? 'chime', volume: a.volume ?? 0.6, repeat: a.repeat ?? 1,
      notify: a.notify ?? true, popup: a.popup ?? true, once: a.once ?? true,
    }));
  } catch {
    /* defaults */
  }
  const q = new URLSearchParams(location.search);
  const qs = q.get('symbol');
  if (qs) st.symbol = qs.includes(':') ? qs.toUpperCase() : symId('BINANCE', qs.toUpperCase());
  const qi = q.get('interval');
  if (qi && INTERVALS.some((i) => i.value === qi)) st.interval = qi;
  return st;
}

export class App {
  private st = loadState();
  private feed = new MarketFeed();
  private chart!: Chart;
  private tickers = new Map<string, FeedTicker>();
  private allSymbols: FeedTicker[] = [];
  /** Today's change % (from the daily candle open) per watchlist symbol — matches TradingView's "today". */
  private dayChange = new Map<string, number>();
  private unsubBars: (() => void) | null = null;
  private unsubTickers: (() => void)[] = [];
  private loadSeq = 0;
  private saveTimer: number | null = null;
  private lastPrices = new Map<string, number>();
  /** Outlier samples (>2% jump) awaiting confirmation from the next sample. */
  private pendingJumps = new Map<string, number>();
  /** Last live (WebSocket) sample time per symbol — REST samples yield to it while fresh. */
  private wsLast = new Map<string, number>();
  private alertRestPoll: number | null = null;
  private wlBody: HTMLElement | undefined;
  private favoriteToolsEl: HTMLElement | undefined;
  private favBar: HTMLElement | undefined;
  private hideIndBtn: HTMLElement | undefined;
  private hideDrawBtn: HTMLElement | undefined;
  private activeTool: ToolId = 'cursor';
  private arcusUser: User | null = null;
  private arcusPushTimer: number | null = null;
  private lastArcusPushAt = 0;
  private inPageShown = new Set<string>();
  private pushedBefore = new Set<string>();
  private lastPushedKey = '';
  private lastArcusError: string | null = null;
  /** Alerts missing from the cloud: id → first-seen-missing time (guards against stale overwrites). */
  private missingSince = new Map<string, number>();
  /** Outcome of the last manual sync, shown on the Sync button. */
  private lastSyncResult: { ok: boolean; detail: string } | null = null;
  private lastArcusErrorRaw: unknown = null;
  /** Latest auto-scan extra signals, shared between the Analysis and Agent tabs. */
  private anExtra: { ready: Sig2[]; watch: Sig2[] } = { ready: [], watch: [] };
  /** This window is a dedicated News/Agent window (opened via ?view=news|agent) — no chart UI. */
  private detached: 'news' | 'agent' | null = (() => {
    const v = new URLSearchParams(location.search).get('view');
    return v === 'news' || v === 'agent' ? v : null;
  })();
  private newsPanel: { dispose: () => void } | null = null;
  private agentPanel: { dispose: () => void } | null = null;

  private el = {} as Record<string, HTMLElement>;

  constructor(private root: HTMLElement) {
    if (this.detached) {
      this.rightTab = this.detached;
      this.st.rightPanel = true;
      document.title = (this.detached === 'news' ? 'News · ' : 'Agent · ') + 'FreeTrading';
    }
    this.buildShell();
    this.chart = new Chart(this.el.chart);
    this.chart.onChange = () => this.persistChart();
    this.chart.onViewChange = () => {
      this.st.chartView = this.chart.getView();
      this.save();
    };
    window.addEventListener('pagehide', () => this.saveNow());
    this.chart.onToolReset = () => this.setActiveTool('cursor');
    this.chart.onIndicatorAction = (uid, act) =>
      act === 'remove' ? this.chart.removeIndicator(uid) : act === 'hide' ? this.chart.toggleIndicator(uid) : openIndicatorSettings(this.chart, uid);
    this.chart.onSelectionChange = (d) => this.renderDrawingBar(d);
    this.chart.onNeedHistory = (t) => this.loadOlder(t);
    this.chart.onAddAlert = (price) => this.createAlert(price);
    this.chart.onMoveAlert = (id, price) => {
      const a = this.st.alerts.find((x) => x.id === id);
      if (!a) return;
      a.price = price;
      a.active = true;
      a.triggeredAt = undefined;
      this.clearOneShotTimer(id);
      this.save();
      this.syncAlertLines();
      this.afterAlertsChange();
      if (this.rightTab === 'alerts') this.buildRightPanel();
    };
    this.chart.onContext = (info) => this.openChartContext(info);
    window.addEventListener('resize', () => this.applyFavBarPos());
    this.feed.onStateChange = () => this.renderFeedBadge();

    this.applyTheme();
    this.chart.setVolumeVisible(this.st.showVolume);
    this.chart.setLogScale(this.st.logScale);
    this.chart.setChartType(this.st.chartType);
    // From here on chart changes are the user's and may be persisted. Until this point the
    // chart is empty/default — a persistChart() here would overwrite the saved state.
    this.chartReady = true;
    this.bindHotkeys();
    this.loadSymbol(true);
    this.refreshTickers();
    this.subscribeWatchlist();
    this.startAlertRestPoll();
    setInterval(() => this.refreshTickers(), 60_000);
    onArcusAuthChanged(async (user) => {
      this.arcusUser = user;
      if (user) await this.arcusReconcile(true);
      if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
    });
    setInterval(() => { if (this.arcusUser) void this.arcusReconcile(); }, 20_000);
    ReportHost((base) => {
      const id = 'BINANCE:' + base + 'USDT';
      if (this.tickers.has(id)) this.setSymbol(id);
      else toast('Not available in this market data: ' + base);
    });
  }

  /* ================================================================ shell */

  private buildShell() {
    const header = h('div', { class: 'header' });
    const left = h('div', { class: 'left-toolbar' });
    const chartEl = h('div', { class: 'chart-host' });
    const drawingBar = h('div', { class: 'drawing-bar hidden' });
    const favBar = h('div', { class: 'fav-bar hidden' });
    const favGrip = h('button', { class: 'fav-grip', title: 'Drag to move quick-access tools', html: icon('grip') });
    this.favoriteToolsEl = h('div', { class: 'fav-items' });
    favBar.append(favGrip, this.favoriteToolsEl);
    const chartArea = h('div', { class: 'chart-area' }, chartEl, drawingBar);
    this.favBar = favBar;
    const resizer = h('div', { class: 'panel-resizer' });
    const right = h('div', { class: 'right-panel' });
    const rightBar = h('div', { class: 'right-bar' });
    const bottom = h('div', { class: 'bottom-bar' });
    const layout = h('div', { class: 'layout' + (this.detached ? ' detached' : '') }, header, h('div', { class: 'main-row' }, left, h('div', { class: 'center-col' }, chartArea, bottom), resizer, right, rightBar));
    this.root.append(layout);
    document.body.append(favBar);
    Object.assign(this.el, { header, left, chartArea, chart: chartEl, drawingBar, favBar, right, rightBar, bottom, resizer });
    right.style.width = this.st.panelWidth + 'px';
    this.bindPanelResize();
    this.bindFavBarDrag(favBar, favGrip);
    this.applyFavBarPos();
    this.renderFavoriteTools();
    this.buildHeader();
    this.buildLeftToolbar();
    this.buildRightBar();
    this.buildRightPanel();
    this.buildBottomBar();
  }

  private bindPanelResize() {
    const r = this.el.resizer;
    let startX = 0;
    let startW = 0;
    const move = (e: PointerEvent) => {
      const w = Math.max(200, Math.min(640, startW + (startX - e.clientX)));
      this.st.panelWidth = w;
      this.el.right.style.width = w + 'px';
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
      this.save();
    };
    r.addEventListener('pointerdown', (e) => {
      if (!this.st.rightPanel) return;
      startX = e.clientX;
      startW = this.el.right.getBoundingClientRect().width;
      document.body.classList.add('resizing');
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
    r.addEventListener('dblclick', () => {
      this.st.panelWidth = 300;
      this.el.right.style.width = '300px';
      this.save();
    });
  }

  /* ---------- header ---------- */

  private buildHeader() {
    const hd = this.el.header;
    hd.innerHTML = '';
    const logo = h('div', { class: 'logo', title: 'FreeTrading', html: `<svg viewBox="0 0 32 32" width="26" height="26"><rect width="32" height="32" rx="7" fill="#2962ff"/><path d="M6 22l6-7 5 4 9-11" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>` });
    const symBtn = h('button', { class: 'hbtn sym-btn', title: 'Symbol search (type any letter)', onclick: () => this.openSearch() });
    this.el.symBtn = symBtn;
    const sep = () => h('div', { class: 'hsep' });
    const intervals = h('div', { class: 'intervals' });
    this.el.intervals = intervals;
    const typeBtn = h('button', { class: 'hbtn icon-only', title: 'Chart type', onclick: (e: MouseEvent) => this.openChartTypeMenu(e.currentTarget as HTMLElement) });
    this.el.typeBtn = typeBtn;
    const indBtn = h('button', { class: 'hbtn', title: 'Indicators (/)', onclick: () => this.openIndicators(), html: `${icon('indicators')}<span>Indicators</span>` });
    const alertBtn = h('button', { class: 'hbtn', title: 'Create alert (Alt+A)', onclick: () => this.createAlert(), html: `${icon('bellPlus')}<span>Alert</span>` });
    const undoBtn = h('button', { class: 'hbtn icon-only', title: 'Undo (Ctrl+Z)', onclick: () => this.chart.undo(), html: icon('undo') });
    const redoBtn = h('button', { class: 'hbtn icon-only', title: 'Redo (Ctrl+Y)', onclick: () => this.chart.redo(), html: icon('redo') });
    const feedBadge = h('button', { class: 'feed-badge', title: 'Data source', onclick: (e: MouseEvent) => this.openFeedMenu(e.currentTarget as HTMLElement) });
    this.el.feedBadge = feedBadge;
    const layoutBtn = h('button', { class: 'hbtn', title: 'Save / load layouts', onclick: (e: MouseEvent) => this.openLayoutMenu(e.currentTarget as HTMLElement), html: `${icon('save')}<span>Layouts</span>` });
    const themeBtn = h('button', { class: 'hbtn icon-only', title: 'Toggle theme', onclick: () => this.toggleTheme() });
    this.el.themeBtn = themeBtn;
    const settingsBtn = h('button', { class: 'hbtn icon-only', title: 'Chart settings', onclick: () => openChartSettings(this.chart, this.st.theme === 'dark'), html: icon('settings') });
    const shotBtn = h('button', { class: 'hbtn icon-only', title: 'Snapshot (Alt+S)', onclick: () => this.snapshot(), html: icon('camera') });
    const fsBtn = h('button', { class: 'hbtn icon-only', title: 'Fullscreen (Shift+F)', onclick: () => this.toggleFullscreen(), html: icon('fullscreen') });
    hd.append(logo, symBtn, sep(), intervals, sep(), typeBtn, sep(), indBtn, sep(), alertBtn, sep(), undoBtn, redoBtn, h('div', { class: 'spacer' }), feedBadge, layoutBtn, settingsBtn, themeBtn, shotBtn, fsBtn);
    this.renderHeader();
  }

  private renderHeader() {
    const { base, quote, ex } = pairLabel(this.st.symbol);
    this.el.symBtn.innerHTML = '';
    this.el.symBtn.append(exBadge(ex), h('span', { class: 'sym-name' }, base), h('span', { class: 'sym-quote' }, quote));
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
    const ex = this.feed.exchange(parseSym(this.st.symbol).ex);
    const ok = ex.connected();
    this.el.feedBadge.className = 'feed-badge ' + (ok ? 'live' : 'wait');
    this.el.feedBadge.innerHTML = `<span class="dot"></span>${ok ? 'Live · ' : 'Live (REST) · '}${ex.name}`;
  }

  private openFeedMenu(anchor: HTMLElement) {
    openMenu(anchor, [
      { label: 'Connections', header: true },
      ...this.feed.exchangeList().map((ex) => ({ label: `${ex.name}: ${ex.connected() ? 'connected' : 'offline'}`, active: ex.connected() })),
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
        label: i.label, active: i.value === this.st.interval, hint: fav ? '★' : '☆',
        onClick: () => this.setInterval(i.value),
      });
    }
    const menu = openMenu(anchor, items, 'menu-intervals');
    const rows = menu.querySelectorAll('.menu-item');
    const vals = INTERVALS.map((i) => i.value);
    rows.forEach((row, k) => {
      const value = vals[k];
      const hint = row.querySelector('.menu-hint') as HTMLElement | null;
      if (!hint || !value) return;
      hint.classList.add('star');
      hint.addEventListener('click', (e) => {
        e.stopPropagation();
        const f = new Set(this.st.favorites);
        f.has(value) ? f.delete(value) : f.add(value);
        this.st.favorites = vals.filter((v) => f.has(v));
        hint.textContent = f.has(value) ? '★' : '☆';
        this.save();
        this.renderHeader();
      });
    });
  }

  private openChartTypeMenu(anchor: HTMLElement) {
    const types: [ChartType, string][] = [['bars', 'Bars'], ['candles', 'Candles'], ['hollow', 'Hollow candles'], ['line', 'Line'], ['area', 'Area'], ['heikin', 'Heikin Ashi']];
    openMenu(anchor, types.map(([t, l]) => ({ label: l, icon: icon(t), active: t === this.st.chartType, onClick: () => this.setChartType(t) })));
  }

  /* ---------- context menu ---------- */

  private openChartContext(info: ContextInfo) {
    const items: MenuItem[] = [];
    if (info.drawing) {
      const d = info.drawing;
      items.push(
        { label: TOOL_NAMES[d.type], header: true },
        { label: 'Settings…', icon: icon('settings'), onClick: () => this.openDrawingSettings(d) },
        { label: 'Clone', icon: icon('copy'), onClick: () => this.chart.cloneDrawing(d) },
        { label: d.locked ? 'Unlock' : 'Lock', icon: icon('lockDraw'), onClick: () => this.chart.updateSelected({ locked: !d.locked }) },
        { label: 'Remove', danger: true, icon: icon('trash'), onClick: () => this.chart.deleteDrawing(d) },
        { separator: true },
      );
    }
    if (info.alert) {
      const al = this.st.alerts.find((a) => a.id === info.alert!.id);
      if (al) {
        items.push(
          { label: `Alert @ ${fmtPrice(al.price)}`, header: true },
          { label: 'Edit alert…', icon: icon('edit'), onClick: () => this.editAlert(al) },
          { label: al.active ? 'Pause alert' : 'Resume alert', onClick: () => { al.active = !al.active; this.save(); this.syncAlertLines(); this.afterAlertsChange(); } },
          { label: 'Delete alert', danger: true, icon: icon('trash'), onClick: () => this.deleteAlert(al.id) },
          { separator: true },
        );
      }
    }
    if (info.price !== null && info.paneId === 'main') {
      items.push({ label: `Add alert at ${fmtPrice(info.price)}`, icon: icon('bellPlus'), onClick: () => this.createAlert(info.price!) });
      items.push({ label: `Add horizontal line`, icon: icon('hline'), onClick: () => this.addHLine(info.price!) });
      items.push({ separator: true });
    }
    items.push(
      { label: 'Chart colors & style…', icon: icon('palette'), onClick: () => openChartSettings(this.chart, this.st.theme === 'dark', 'symbol') },
      { label: 'Canvas & grid…', icon: icon('settings'), onClick: () => openChartSettings(this.chart, this.st.theme === 'dark', 'canvas') },
      {
        label: 'Chart type',
        icon: icon(this.st.chartType),
        submenu: ([['bars', 'Bars'], ['candles', 'Candles'], ['hollow', 'Hollow candles'], ['line', 'Line'], ['area', 'Area'], ['heikin', 'Heikin Ashi']] as [ChartType, string][]).map(([t, l]) => ({
          label: l, icon: icon(t), active: t === this.st.chartType, onClick: () => this.setChartType(t),
        })),
      },
      {
        label: 'Indicators',
        icon: icon('indicators'),
        submenu: [
          { label: 'Add indicator…', onClick: () => this.openIndicators() },
          ...(this.chart.getIndicators().length ? [{ separator: true } as MenuItem] : []),
          ...this.chart.getIndicators().map((i) => ({
            label: indicatorDef(i.defId)?.name ?? i.defId,
            submenu: [
              { label: 'Settings…', onClick: () => openIndicatorSettings(this.chart, i.uid) },
              { label: i.visible ? 'Hide' : 'Show', onClick: () => this.chart.toggleIndicator(i.uid) },
              { label: 'Remove', danger: true, onClick: () => this.chart.removeIndicator(i.uid) },
            ],
          })),
        ],
      },
      { separator: true },
      { label: this.st.showVolume ? 'Hide volume' : 'Show volume', onClick: () => this.toggleVolume() },
      { label: this.st.logScale ? 'Linear scale' : 'Logarithmic scale', icon: icon('log'), onClick: () => this.toggleLog() },
      { label: 'Auto scale', icon: icon('reset'), onClick: () => this.chart.autoScaleAll() },
      { label: 'Reset chart view', hint: 'Alt+R', icon: icon('reset'), onClick: () => this.chart.resetView() },
      { separator: true },
      { label: 'Copy link to chart', icon: icon('copy'), onClick: () => this.copyLink() },
      { label: 'Snapshot (PNG)', icon: icon('camera'), onClick: () => this.snapshot() },
      { label: 'Remove all drawings', danger: true, icon: icon('trash'), onClick: () => this.chart.clearDrawings() },
    );
    openContextMenu(info.clientX, info.clientY, items, 'menu-context');
  }

  private addHLine(price: number) {
    const bars = this.chart.getBars();
    const t = bars[bars.length - 1]?.time ?? Date.now();
    const st = this.chart.getState();
    st.drawings.push({ id: Math.random().toString(36).slice(2, 10), type: 'hline', pts: [{ t, p: price }], color: '#2962ff', width: 1 });
    this.chart.setState(st, true);
    this.persistChart();
  }

  private openDrawingSettings(d: Drawing) {
    const colors = ['#2962ff', '#f23645', '#089981', '#ff9800', '#9c27b0', '#00bcd4', '#787b86', '#ffffff', '#000000'];
    const sw = h('div', { class: 'swatches big' });
    for (const c of colors) sw.append(h('button', { class: 'swatch' + (d.color === c ? ' active' : ''), style: { background: c }, onclick: () => { this.chart.updateSelected({ color: c }); this.chart.setDrawingStyle(d.type, { color: c }); m.close(); this.openDrawingSettings(d); } }));
    const custom = h('input', { type: 'color', value: d.color, oninput: () => { const color = (custom as HTMLInputElement).value; this.chart.updateSelected({ color }); this.chart.setDrawingStyle(d.type, { color }); } }) as HTMLInputElement;
    const widths = h('div', { class: 'widths' });
    for (const w of [1, 2, 3, 4]) widths.append(h('button', { class: 'wbtn' + (d.width === w ? ' active' : ''), onclick: () => { this.chart.updateSelected({ width: w }); this.chart.setDrawingStyle(d.type, { width: w }); m.close(); this.openDrawingSettings(d); } }, h('span', { style: { height: w + 'px' } })));
    const fill = h('input', { type: 'checkbox', checked: d.fill !== false, onchange: () => {
      const value = (fill as HTMLInputElement).checked;
      this.chart.updateSelected({ fill: value });
      this.chart.setDrawingStyle(d.type, { fill: value });
    } }) as HTMLInputElement;
    const body = h('div', { class: 'form' },
      h('div', { class: 'form-section' }, 'Color'),
      h('div', { class: 'form-row' }, sw, custom),
      h('div', { class: 'form-section' }, 'Width'),
      widths,
      ...(d.type === 'fib' || d.type === 'channel' || d.type === 'rect' || d.type === 'vrp' ? [h('div', { class: 'form-section' }, 'Background'), h('label', { class: 'form-row check' }, fill, h('span', {}, 'Show background fill'))] : []),
      ...(d.type === 'text' ? [h('div', { class: 'form-section' }, 'Text'), h('button', { class: 'btn', onclick: () => { const t = prompt('Text', d.text ?? ''); if (t !== null) this.chart.updateSelected({ text: t }); } }, 'Edit text…')] : []),
    );
    const m = openModal(TOOL_NAMES[d.type], body, { width: 360 });
  }

  /* ---------- left toolbar ---------- */

  private buildLeftToolbar() {
    const lt = this.el.left;
    lt.innerHTML = '';
    const groups: ToolId[][] = [
      ['cursor'],
      ['trend', 'ray', 'extended', 'arrow', 'hline', 'hray', 'vline', 'cross'],
      ['fib', 'vrp'],
      ['rect', 'brush', 'channel'],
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
      this.bindToolFavorite(btn, () => current.get(gi)!);
      if (g.length > 1) {
        const more = h('button', { class: 'tool-more', title: 'More tools', html: '<svg viewBox="0 0 6 6" width="6" height="6"><path d="M0 6h6V0z" fill="currentColor"/></svg>' });
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          const menu = openMenu(btn, g.map((t) => ({
            label: TOOL_NAMES[t], icon: icon(t), active: t === current.get(gi), hint: this.st.favoriteTools.includes(t) ? '★' : '☆',
            onClick: () => {
              current.set(gi, t);
              btn.innerHTML = icon(t);
              btn.title = TOOL_NAMES[t];
              btn.dataset.tool = t;
              this.setActiveTool(t);
            },
          })));
          menu.querySelectorAll('.menu-item').forEach((row, i) => {
            const hint = row.querySelector('.menu-hint') as HTMLElement | null;
            const tool = g[i];
            if (!hint || !tool) return;
            hint.classList.add('star');
            hint.title = this.st.favoriteTools.includes(tool) ? 'Remove from quick access' : 'Add to quick access';
            hint.addEventListener('click', (event) => {
              event.stopPropagation();
              this.toggleFavoriteTool(tool);
              hint.textContent = this.st.favoriteTools.includes(tool) ? '★' : '☆';
              hint.title = this.st.favoriteTools.includes(tool) ? 'Remove from quick access' : 'Add to quick access';
            });
          });
        });
        lt.append(h('div', { class: 'tool-wrap' }, btn, more));
      } else {
        this.bindToolFavorite(btn, () => g[0]);
        lt.append(btn);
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
    this.hideIndBtn = h('button', { class: 'tool-btn', title: 'Hide all indicators', html: icon('indicatorsOff') });
    this.hideIndBtn.addEventListener('click', () => { this.chart.setAllIndicatorsHidden(); this.syncHideButtons(); });
    this.hideDrawBtn = h('button', { class: 'tool-btn', title: 'Hide all drawings', html: icon('drawingsOff') });
    this.hideDrawBtn.addEventListener('click', () => { this.chart.setAllDrawingsHidden(); this.syncHideButtons(); });
    lt.append(magnet, stay, h('div', { class: 'tool-sep' }),
      this.hideIndBtn, this.hideDrawBtn,
      h('div', { class: 'tool-sep' }),
      h('button', { class: 'tool-btn', title: 'Zoom in', html: icon('zoomIn'), onclick: () => this.chart.zoom(1.25) }),
      h('button', { class: 'tool-btn', title: 'Zoom out', html: icon('zoomOut'), onclick: () => this.chart.zoom(0.8) }),
      h('div', { class: 'tool-sep' }),
      h('button', { class: 'tool-btn', title: 'Remove all drawings', html: icon('trash'), onclick: () => this.chart.clearDrawings() }));
    this.setActiveTool('cursor');
  }

  /** keep the bulk hide/show buttons in sync with chart state (after symbol switch etc.) */
  private syncHideButtons() {
    if (this.hideIndBtn && this.chart) {
      const hid = this.chart.isAllIndicatorsHidden();
      this.hideIndBtn.classList.toggle('active', hid);
      this.hideIndBtn.innerHTML = icon(hid ? 'indicators' : 'indicatorsOff');
      this.hideIndBtn.title = hid ? 'Show all indicators' : 'Hide all indicators';
    }
    if (this.hideDrawBtn && this.chart) {
      const hid = this.chart.areAllDrawingsHidden();
      this.hideDrawBtn.classList.toggle('active', hid);
      this.hideDrawBtn.innerHTML = icon(hid ? 'drawings' : 'drawingsOff');
      this.hideDrawBtn.title = hid ? 'Show all drawings' : 'Hide all drawings';
    }
  }

  private renderFavoriteTools() {
    const holder = this.favoriteToolsEl;
    if (!holder) return;
    holder.innerHTML = '';
    for (const tool of this.st.favoriteTools) {
      holder.append(h('button', {
        class: 'tool-btn' + (this.activeTool === tool ? ' active' : ''),
        title: `${TOOL_NAMES[tool]} (quick access — right-click to remove)`, html: icon(tool),
        onclick: () => this.setActiveTool(tool),
        oncontextmenu: (event: MouseEvent) => {
          event.preventDefault();
          this.toggleFavoriteTool(tool);
        },
      }));
    }
    this.applyFavBarPos();
  }

  private applyFavBarPos() {
    const bar = this.favBar;
    if (!bar) return;
    const has = this.st.favoriteTools.length > 0;
    bar.classList.toggle('hidden', !has);
    if (!has) return;
    requestAnimationFrame(() => {
      const maxX = Math.max(0, window.innerWidth - bar.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - bar.offsetHeight);
      const pos = this.st.favBarPos ?? { x: Math.round(maxX / 2), y: 8 };
      const x = Math.max(0, Math.min(maxX, pos.x));
      const y = Math.max(0, Math.min(maxY, pos.y));
      bar.style.left = x + 'px';
      bar.style.top = y + 'px';
    });
  }

  private bindFavBarDrag(bar: HTMLElement, grip: HTMLElement) {
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;
    const move = (e: PointerEvent) => {
      const maxX = Math.max(0, window.innerWidth - bar.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - bar.offsetHeight);
      const x = Math.max(0, Math.min(maxX, origX + e.clientX - startX));
      const y = Math.max(0, Math.min(maxY, origY + e.clientY - startY));
      bar.style.left = x + 'px';
      bar.style.top = y + 'px';
      this.st.favBarPos = { x, y };
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.body.classList.remove('dragging-fav');
      this.save();
    };
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const r = bar.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origX = r.left;
      origY = r.top;
      document.body.classList.add('dragging-fav');
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
  }

  private bindToolFavorite(button: HTMLElement, getTool: () => ToolId) {
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const tool = getTool();
      const favorite = this.st.favoriteTools.includes(tool);
      openMenu(button, [{
        label: favorite ? 'Remove from quick access' : 'Add to quick access',
        icon: icon(favorite ? 'starFill' : 'star'),
        onClick: () => this.toggleFavoriteTool(tool),
      }]);
    });
  }

  private toggleFavoriteTool(tool: ToolId) {
    this.st.favoriteTools = this.st.favoriteTools.includes(tool)
      ? this.st.favoriteTools.filter((t) => t !== tool)
      : [...this.st.favoriteTools, tool];
    this.save();
    this.renderFavoriteTools();
  }

  private setActiveTool(t: ToolId) {
    this.activeTool = t;
    this.el.left.querySelectorAll('.tool-btn[data-tool]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.tool === t));
    this.renderFavoriteTools();
    this.chart?.setTool(t);
  }

  private renderDrawingBar(d: Drawing | null) {
    const bar = this.el.drawingBar;
    bar.innerHTML = '';
    bar.classList.toggle('hidden', !d);
    if (!d) return;
    const colors = ['#2962ff', '#f23645', '#089981', '#ff9800', '#9c27b0', '#00bcd4', '#787b86'];
    const sw = h('div', { class: 'swatches' });
    for (const c of colors) sw.append(h('button', { class: 'swatch' + (d.color === c ? ' active' : ''), style: { background: c }, title: c, onclick: () => { this.chart.updateSelected({ color: c }); this.chart.setDrawingStyle(d.type, { color: c }); this.renderDrawingBar(this.chart.getSelected()); } }));
    const widths = h('div', { class: 'widths' });
    for (const w of [1, 2, 3, 4]) widths.append(h('button', { class: 'wbtn' + (d.width === w ? ' active' : ''), title: `${w}px`, onclick: () => { this.chart.updateSelected({ width: w }); this.chart.setDrawingStyle(d.type, { width: w }); this.renderDrawingBar(this.chart.getSelected()); } }, h('span', { style: { height: w + 'px' } })));
    const items: HTMLElement[] = [h('span', { class: 'db-name' }, TOOL_NAMES[d.type]), sw, widths];
    if (d.type === 'text') items.push(h('button', { class: 'hbtn', onclick: () => { const t = prompt('Text', d.text ?? ''); if (t !== null) this.chart.updateSelected({ text: t }); } }, 'Edit text'));
    if (d.type === 'fib' || d.type === 'channel' || d.type === 'rect' || d.type === 'vrp') items.push(h('label', { class: 'fill-toggle' }, h('input', { type: 'checkbox', checked: d.fill !== false, onchange: (e: Event) => { this.chart.updateSelected({ fill: (e.currentTarget as HTMLInputElement).checked }); } }), h('span', {}, 'Fill')));
    if (d.type === 'hline' || d.type === 'hray') items.push(h('button', { class: 'hbtn', title: 'Create alert at this level', html: icon('bellPlus'), onclick: () => this.createAlert(d.pts[0].p) }));
    items.push(
      h('button', { class: 'hbtn icon-only', title: 'Settings', html: icon('settings'), onclick: () => this.openDrawingSettings(d) }),
      h('button', { class: 'hbtn icon-only' + (d.locked ? ' active' : ''), title: d.locked ? 'Unlock' : 'Lock', html: icon('lockDraw'), onclick: () => { this.chart.updateSelected({ locked: !d.locked }); this.renderDrawingBar(this.chart.getSelected()); } }),
      h('button', { class: 'hbtn icon-only', title: 'Remove (Del)', html: icon('trash'), onclick: () => this.chart.deleteSelected() }),
    );
    bar.append(...items);
  }

  /* ---------- right panel ---------- */

  private rightTab: 'watchlist' | 'alerts' | 'info' | 'news' | 'agent' = 'watchlist';

  private buildRightBar() {
    const rb = this.el.rightBar;
    rb.innerHTML = '';
    const tabs: [typeof this.rightTab, string, string][] = [['watchlist', 'watchlist', 'Watchlist'], ['alerts', 'alert', 'Alerts'], ['info', 'info', 'Symbol details'], ['news', 'news', 'News'], ['agent', 'agent', 'Agent']];
    for (const [id, ic, title] of tabs) {
      rb.append(h('button', {
        class: 'rb-btn' + (this.st.rightPanel && this.rightTab === id ? ' active' : ''), title, html: ic === 'news' ? NEWS_ICON : ic === 'agent' ? AGENT_ICON : icon(ic),
        onclick: () => {
          if (id === 'news' || id === 'agent') {
            window.open(location.pathname + '?view=' + id, '_blank', 'width=1400,height=900');
            return;
          }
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
    const shown = this.st.rightPanel;
    // News and Agent take over the whole chart area so their lists get full width
    const full = shown && (this.rightTab === 'news' || this.rightTab === 'agent');
    rp.classList.toggle('hidden', !shown);
    rp.classList.toggle('full', full);
    this.el.resizer.classList.toggle('hidden', !shown);
    this.el.chartArea.classList.toggle('hidden', full);
    this.el.left.classList.toggle('hidden', full);
    // keep the watchlist scroll position across rebuilds (ticker refresh runs every 60s)
    const prevWl = rp.querySelector('.wl-list') as HTMLElement | null;
    const prevWlScroll = prevWl?.scrollTop ?? 0;
    this.newsPanel?.dispose();
    this.newsPanel = null;
    this.agentPanel?.dispose();
    this.agentPanel = null;
    rp.innerHTML = '';
    this.wlBody = undefined;
    if (!shown) return;
    rp.style.width = full ? '100%' : this.st.panelWidth + 'px';
    if (this.rightTab === 'watchlist') {
      this.wlBody = renderWatchlistPanel(rp, this.watchlistHost());
      this.wlBody.scrollTop = prevWlScroll;
    } else if (this.rightTab === 'alerts') this.buildAlertsPanel(rp);
    else if (this.rightTab === 'news') this.buildNewsPanel(rp);
    else if (this.rightTab === 'agent') this.buildAgentPanel(rp);
    else this.buildInfoPanel(rp);
  }

  private watchlistHost(): WatchlistHost {
    return {
      lists: () => this.st.watchlists,
      activeId: () => this.st.activeList,
      setActive: (id) => {
        this.st.activeList = id;
        this.save();
        this.subscribeWatchlist();
      },
      currentSymbol: () => this.st.symbol,
      ticker: (id) => this.tickers.get(id),
      openSymbol: (id) => this.setSymbol(id),
      openAddSymbol: () => this.openSearch(true),
      changed: () => {
        this.save();
        this.subscribeWatchlist();
      },
      // internal rerenders (flags, sort, sections, list menu) must not leave us
      // holding a detached list body — active highlight and live prices would stop updating
      rendered: (body) => { this.wlBody = body; },
    };
  }

  private activeList(): Watchlist {
    return this.st.watchlists.find((l) => l.id === this.st.activeList) ?? this.st.watchlists[0];
  }

  private buildNewsPanel(rp: HTMLElement) {
    // Bases the news calendar should cover: every watchlist symbol (any exchange),
    // every symbol the feed knows (incl. all Arcus markets) and the built-in US stock list.
    const tracked = new Set<string>(US_STOCKS);
    for (const l of this.st.watchlists) {
      for (const item of listItems(l, this.st.watchlists)) {
        if (!isSection(item)) tracked.add(pairLabel(item).base);
      }
    }
    for (const t of this.allSymbols) tracked.add(pairLabel(t.id).base);
    const n = News({
      trackedBases: tracked,
      onOpen: (base) => {
        const id = 'BINANCE:' + base + 'USDT';
        if (this.tickers.has(id)) this.setSymbol(id);
        else toast('Not available in this market data: ' + base);
      },
    });
    this.newsPanel = n;
    rp.append(n.el);
  }

  private buildAgentPanel(rp: HTMLElement) {
    const items = this.activeList().items;
    const syms = buildUniverse(items);
    const a = AgentTab({
      priceOf: (id) => this.tickers.get(id)?.last,
      syms,
      mySyms: syms.filter((s) => items.includes(s.symbol)).map((s) => s.base),
      extra: this.anExtra,
      fetchCandles: (symbol, tf, signal) => agentCandles(this.feed, symbol, tf, signal),
      onOpenChart: (symbol, tf, setup) => this.openFromAgent(symbol, tf, setup),
      makeAnalysis: (host) => {
        const at = AnalysisTab({ syms, onExtra: (x) => { this.anExtra = x; } });
        host.append(at.el);
        return () => at.dispose();
      },
    });
    this.agentPanel = a;
    rp.append(a.el);
  }

  private openFromAgent(symbol: string, tf: string, setup: SetupLines | null) {
    this.setSymbol(symbol);
    if (tf) this.setInterval(tf);
    if (setup) {
      this.addHLine(setup.entry);
      this.addHLine(setup.stop);
      setup.t.forEach((tp) => this.addHLine(tp));
    }
  }

  private toggleStar(id: string) {
    const l = this.activeList();
    const i = l.items.indexOf(id);
    if (i >= 0) l.items.splice(i, 1);
    else l.items.push(id);
    this.save();
    this.subscribeWatchlist();
    if (this.rightTab === 'watchlist') this.buildRightPanel();
  }

  private buildInfoPanel(rp: HTMLElement) {
    const t = this.tickers.get(this.st.symbol);
    const { base, quote, ex } = pairLabel(this.st.symbol);
    const bars = this.chart.getBars();
    const last = bars[bars.length - 1];
    const row = (k: string, v: string, cls = '') => h('div', { class: 'info-row' }, h('span', {}, k), h('b', { class: cls }, v));
    rp.append(
      h('div', { class: 'panel-head' }, h('span', { class: 'panel-title' }, 'Symbol details')),
      h('div', { class: 'info-hero' },
        h('div', { class: 'info-sym' }, exBadge(ex), h('b', {}, `${base}/${quote}`)),
        h('div', { class: 'info-price ' + ((t?.changePct ?? 0) >= 0 ? 'up' : 'down') }, t ? fmtPrice(t.last) : last ? fmtPrice(last.close) : '—'),
        h('div', { class: 'info-chg ' + ((t?.changePct ?? 0) >= 0 ? 'up' : 'down') }, t ? `${t.change >= 0 ? '+' : ''}${fmtPrice(t.change)} (${fmtPct(t.changePct)})` : ''),
      ),
      row('Exchange', this.feed.exchange(ex).name),
      row('24h High', t ? fmtPrice(t.high) : '—'),
      row('24h Low', t ? fmtPrice(t.low) : '—'),
      row(`24h Volume (${base})`, t ? Math.round(t.volume).toLocaleString('en-US') : '—'),
      row(`24h Volume (${quote})`, t ? Math.round(t.quoteVolume).toLocaleString('en-US') : '—'),
      row('Interval', intervalLabel(this.st.interval)),
      row('Bars loaded', String(bars.length)),
      row('Active alerts', String(this.st.alerts.filter((a) => a.symbol === this.st.symbol && a.active).length)),
    );
  }

  /* ---------- bottom bar ---------- */

  private buildBottomBar() {
    const b = this.el.bottom;
    b.innerHTML = '';
    const ranges: [string, string, string][] = [['1D', '5m', '1 day'], ['5D', '30m', '5 days'], ['1M', '2h', '1 month'], ['3M', '6h', '3 months'], ['6M', '12h', '6 months'], ['1Y', '1d', '1 year'], ['5Y', '1w', '5 years'], ['All', '1M', 'All data']];
    const left = h('div', { class: 'ranges' });
    for (const [l, iv, title] of ranges) left.append(h('button', { class: 'hbtn small', title, onclick: () => this.setInterval(iv) }, l));
    const clock = h('span', { class: 'clock' });
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const tick = () => (clock.textContent = new Date().toLocaleTimeString('en-GB') + ' (' + tz + ')');
    tick();
    setInterval(tick, 1000);
    const logBtn = h('button', { class: 'hbtn small toggle' + (this.st.logScale ? ' active' : ''), title: 'Logarithmic scale', onclick: () => this.toggleLog() }, 'log');
    this.el.logBtn = logBtn;
    b.append(left, h('div', { class: 'spacer' }), clock, h('div', { class: 'hsep' }), logBtn,
      h('button', { class: 'hbtn small', title: 'Auto scale', onclick: () => this.chart.autoScaleAll() }, 'auto'),
      h('button', { class: 'hbtn small', title: 'Reset view', onclick: () => this.chart.resetView() }, 'reset'));
  }

  /* ================================================================ actions */

  private setSymbol(id: string) {
    if (id === this.st.symbol) return;
    this.persistChart();
    this.st.symbol = id;
    this.save();
    this.renderHeader();
    this.updateWatchlistActive(id);
    this.loadSymbol(true);
  }

  /** Highlight the active row in place — a full panel rebuild would reset the watchlist scroll. */
  private updateWatchlistActive(id: string) {
    this.wlBody?.querySelectorAll<HTMLElement>('.wl-row').forEach((r) => r.classList.toggle('active', r.dataset.sym === id));
  }

  private setInterval(v: string) {
    if (v === this.st.interval) return;
    if (!this.feed.supports(this.st.symbol, v)) {
      toast(`${intervalLabel(v)} is not available on this exchange`);
      return;
    }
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
    const a = document.createElement('a');
    a.href = this.chart.screenshot();
    const { base, quote } = pairLabel(this.st.symbol);
    a.download = `${base}${quote}_${this.st.interval}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    a.click();
    toast('Snapshot saved');
  }

  private copyLink() {
    const url = `${location.origin}${location.pathname}?symbol=${encodeURIComponent(this.st.symbol)}&interval=${this.st.interval}`;
    navigator.clipboard?.writeText(url).then(() => toast('Link copied'), () => prompt('Link', url));
  }

  /* ---------- data ---------- */

  private async loadSymbol(restoreState: boolean, resetView = true) {
    const seq = ++this.loadSeq;
    const { symbol, interval } = this.st;
    this.unsubBars?.();
    this.unsubBars = null;
    this.el.chartArea.classList.add('loading');
    if (restoreState) {
      // indicators, style and canvas settings are GLOBAL (shared by every symbol);
      // drawings (price annotations) are per-symbol.
      const per = this.st.charts[symbol];
      const glob = this.st.charts['*'];
      this.chart.setState({
        drawings: per?.drawings ?? [],
        indicators: glob?.indicators ?? per?.indicators ?? [],
        style: glob?.style ?? per?.style,
        drawingStyles: glob?.drawingStyles ?? per?.drawingStyles,
        allIndsHidden: glob?.allIndsHidden ?? per?.allIndsHidden,
        logScale: glob?.logScale ?? per?.logScale,
        showVolume: glob?.showVolume ?? per?.showVolume,
      });
      if (!glob && !per) this.chart.addIndicator('ema', { length: 50 }, false);
    }
    const { base, quote, ex } = pairLabel(symbol);
    let rendered = false;
    const render = (bars: Bar[]) => {
      if (seq !== this.loadSeq || !bars.length) return;
      rendered = true;
      this.el.chartArea.classList.remove('loading');
      this.chart.setWatermark(`${base}${quote}, ${intervalLabel(interval)}`, `${base} / ${quote} · ${intervalLabel(interval)} · ${this.feed.exchange(ex).name}`);
      this.chart.setData(bars, intervalMs(interval), resetView);
      if (this.st.chartView) this.chart.setView(this.st.chartView);
      this.syncAlertLines();
      document.title = `${base}${quote} ${fmtPrice(bars[bars.length - 1].close)} · FreeTrading`;
      this.startBarSub(seq, symbol, interval, base, quote);
    };
    // Fast phase: the exchange pushes a recent window first so the chart appears
    // immediately; every older page is then appended as it arrives (progressive load).
    const bars = await this.feed.history(
      symbol,
      interval,
      Infinity,
      undefined,
      (quick) => render(quick),
      (page) => {
        if (seq !== this.loadSeq || !rendered) return;
        this.chart.prependBars(page);
      },
    );
    if (seq !== this.loadSeq) return;
    if (!bars.length) {
      toast(`No data for ${symbol}`);
      return;
    }
    if (!rendered) render(bars);
    else document.title = `${base}${quote} ${fmtPrice(bars[bars.length - 1].close)} · FreeTrading`;
    this.renderFeedBadge();
    this.syncHideButtons();
    if (this.rightTab === 'info') this.buildRightPanel();
  }

  /** Live bar updates; started once per symbol load (by the fast phase or the full load). */
  private startBarSub(seq: number, symbol: string, interval: string, base: string, quote: string) {
    if (this.unsubBars) return;
    this.unsubBars = this.feed.subscribeBars(symbol, interval, (bar) => {
      if (seq !== this.loadSeq) return;
      this.chart.update(bar);
      document.title = `${base}${quote} ${fmtPrice(bar.close)} · FreeTrading`;
      this.checkAlerts(symbol, bar.close, 'ws');
    });
  }

  private async loadOlder(firstTime: number) {
    const seq = this.loadSeq;
    // Load every candle the source still has before `firstTime` (not just one page).
    const older = await this.feed.history(this.st.symbol, this.st.interval, Infinity, firstTime - 1);
    if (seq !== this.loadSeq) return;
    if (!older.length) return; // live data unreachable right now — do not mark history exhausted, retry later
    this.chart.prependBars(older);
  }

  private async refreshTickers() {
    const list = await this.feed.tickers();
    if (!list.length) return;
    this.allSymbols = list;
    for (const t of list) this.tickers.set(t.id, t);
    await this.refreshDayChanges();
    if (this.rightTab === 'watchlist' && this.st.rightPanel) this.buildRightPanel();
  }

  /**
   * The exchange ticker "24h change" is a rolling 24h window, but TradingView shows
   * "today" (since the daily candle open). For the small watchlist set we fetch the
   * daily candle and use its open as the reference, so the watchlist % matches TV.
   */
  private async refreshDayChanges() {
    const ids = new Set<string>([
      this.st.symbol,
      ...listItems(this.activeList(), this.st.watchlists).filter((x) => !isSection(x)),
    ]);
    await Promise.all([...ids].map(async (id) => {
      try {
        const bars = await this.feed.history(id, '1d', 2);
        const today = bars[bars.length - 1];
        if (today && today.open > 0) this.dayChange.set(id, ((today.close - today.open) / today.open) * 100);
      } catch { /* network blip: keep the previous value */ }
    }));
    for (const [id, pct] of this.dayChange) {
      const t = this.tickers.get(id);
      if (t) t.changePct = pct;
    }
  }

  private subscribeWatchlist() {
    this.unsubTickers.forEach((u) => u());
    this.unsubTickers = [];
    const ids = new Set<string>([
      this.st.symbol,
      ...listItems(this.activeList(), this.st.watchlists).filter((x) => !isSection(x)),
      ...this.st.alerts.filter((a) => a.active).map((a) => a.symbol),
    ]);
    for (const id of ids) {
      this.unsubTickers.push(this.feed.subscribeTicker(id, (t) => {
        const dp = this.dayChange.get(id);
        const ft: FeedTicker = { ...t, id, ex: parseSym(id).ex, changePct: dp ?? t.changePct };
        this.tickers.set(id, ft);
        updateWatchRow(this.wlBody, ft);
        this.checkAlerts(id, t.last, 'ws');
        if (id === this.st.symbol && this.rightTab === 'info' && this.st.rightPanel) {
          const p = this.el.right.querySelector('.info-price');
          if (p) {
            p.textContent = fmtPrice(t.last);
            p.className = 'info-price ' + (ft.changePct >= 0 ? 'up' : 'down');
          }
        }
      }));
    }
  }

  /* ---------- persistence ---------- */

  /** When this tab last changed the chart (0 = untouched since load). */
  private chartDirtyAt = 0;
  /** False until the first saved chart state is restored; blocks startup clobbering. */
  private chartReady = false;

  private save() {
    if (this.detached) return; // a News/Agent window must not overwrite the main window's state
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      try {
        this.mergeChartStateFromDisk();
        localStorage.setItem(STORE_KEY, JSON.stringify(this.st));
      } catch (e) {
        console.warn('save failed', e);
      }
    }, 200);
  }

  private saveNow() {
    if (this.detached) return;
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      // Only rewrite the chart entries if this tab actually changed the chart — a tab that
      // never touched it must not stamp over a newer copy written by another tab.
      if (this.chart && this.chartDirtyAt > 0) {
        const state = this.chart.getState();
        this.st.charts[this.st.symbol] = { ...state, savedAt: this.chartDirtyAt };
        this.st.charts['*'] = { drawings: [], indicators: state.indicators, style: state.style, drawingStyles: state.drawingStyles, allIndsHidden: state.allIndsHidden, logScale: state.logScale, showVolume: state.showVolume, savedAt: this.chartDirtyAt };
      }
      this.mergeChartStateFromDisk();
      localStorage.setItem(STORE_KEY, JSON.stringify(this.st));
    } catch (e) {
      console.warn('save failed', e);
    }
  }

  /**
   * Chart entries carry a savedAt stamp: a stale tab/window (one left open from before)
   * must not wipe a newer tab's chart settings/drawings when it saves. Per entry, the
   * most recently written copy wins.
   */
  private mergeChartStateFromDisk() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const disk = JSON.parse(raw) as { charts?: Record<string, ChartState> };
      if (!disk.charts) return;
      for (const [k, v] of Object.entries(disk.charts)) {
        if (!v) continue;
        if ((v.savedAt ?? 0) > (this.st.charts[k]?.savedAt ?? 0)) this.st.charts[k] = v;
      }
    } catch { /* unreadable disk copy — keep the in-memory state */ }
  }

  private persistChart() {
    if (!this.chartReady) return; // startup: the saved state has not been restored yet
    const s = this.chart.getState();
    this.chartDirtyAt = Date.now();
    this.st.charts[this.st.symbol] = { ...s, savedAt: this.chartDirtyAt };
    this.st.charts['*'] = { drawings: [], indicators: s.indicators, style: s.style, drawingStyles: s.drawingStyles, allIndsHidden: s.allIndsHidden, logScale: s.logScale, showVolume: s.showVolume, savedAt: this.chartDirtyAt };
    this.save();
  }

  private openLayoutMenu(anchor: HTMLElement) {
    const names = Object.keys(this.st.layouts);
    const items: MenuItem[] = [
      { label: 'Save layout as…', icon: icon('save'), onClick: () => {
        const name = prompt('Layout name', `${pairLabel(this.st.symbol).base} ${intervalLabel(this.st.interval)}`);
        if (!name) return;
        this.st.layouts[name] = { symbol: this.st.symbol, interval: this.st.interval, chartType: this.st.chartType, state: this.chart.getState() };
        this.save();
        toast(`Layout "${name}" saved`);
      } },
      { label: 'Export layout (JSON)', onClick: () => this.exportLayout() },
      { label: 'Import layout (JSON)', onClick: () => this.importLayout() },
      { label: 'Copy link to this chart', icon: icon('copy'), onClick: () => this.copyLink() },
    ];
    if (names.length) {
      items.push({ label: 'Saved layouts', header: true });
      for (const n of names) items.push({ label: n, onClick: () => this.applyLayout(n), hint: '✕' });
    }
    const menu = openMenu(anchor, items, 'menu-layouts');
    menu.querySelectorAll('.menu-item').forEach((row) => {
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
    this.loadSymbol(true);
    toast(`Layout "${name}" loaded`);
  }

  private exportLayout() {
    const data = { app: 'FreeTrading', version: 2, symbol: this.st.symbol, interval: this.st.interval, chartType: this.st.chartType, state: this.chart.getState(), watchlists: this.st.watchlists, alerts: this.st.alerts };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `freetrading_${pairLabel(this.st.symbol).base}_${this.st.interval}.json`;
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
        this.st.symbol = d.symbol.includes(':') ? d.symbol : symId('BINANCE', d.symbol);
        this.st.interval = d.interval ?? this.st.interval;
        this.st.charts[this.st.symbol] = d.state;
        if (Array.isArray(d.watchlists) && d.watchlists.length) {
          this.st.watchlists = d.watchlists;
          this.st.activeList = d.watchlists[0].id;
        }
        if (Array.isArray(d.alerts)) this.st.alerts = d.alerts;
        this.save();
        this.renderHeader();
        this.buildRightPanel();
        this.loadSymbol(true);
        toast('Layout imported');
      } catch {
        toast('Invalid layout file');
      }
    };
    inp.click();
  }

  /* ================================================================ dialogs */

  private openSearch(addMode = false, initial = '') {
    openSymbolSearch({
      title: addMode ? 'Add symbol to watchlist' : 'Symbol search',
      initial,
      symbols: () => this.allSymbols,
      refresh: () => this.refreshTickers(),
      isStarred: (id) => this.activeList().items.includes(id),
      toggleStar: (id) => this.toggleStar(id),
      choose: (id) => (addMode ? this.toggleStar(id) : this.setSymbol(id)),
    });
  }

  private openIndicators() {
    const input = h('input', { class: 'search-input', placeholder: 'Search indicators', autocomplete: 'off' }) as HTMLInputElement;
    const list = h('div', { class: 'ind-list' });
    const render = () => {
      const q = input.value.trim().toLowerCase();
      list.innerHTML = '';
      for (const d of INDICATORS.filter((d) => !q || d.name.toLowerCase().includes(q) || d.short.toLowerCase().includes(q))) {
        list.append(h('div', { class: 'ind-row' },
          h('span', { class: 'ind-name', onclick: () => { const i = this.chart.addIndicator(d.id); if (i) toast(`${d.name} added`); } }, d.name),
          h('span', { class: 'ind-tag' }, d.overlay ? 'Overlay' : 'Oscillator'),
          h('button', { class: 'icon-btn', title: 'Add and open settings', html: icon('settings'), onclick: () => {
            const i = this.chart.addIndicator(d.id);
            if (i) openIndicatorSettings(this.chart, i.uid);
          } }),
        ));
      }
    };
    input.addEventListener('input', render);
    const body = h('div', { class: 'search-body' }, h('div', { class: 'search-box', html: icon('search') }, input), h('div', { class: 'ind-hint' }, 'Click a name to add. Use the gear to add and configure. Multiple copies are allowed.'), list);
    openModal('Indicators', body, { width: 540 });
    render();
    setTimeout(() => input.focus());
  }

  /* ---------- alerts ---------- */

  private createAlert(price?: number) {
    const last = this.chart.lastBar()?.close ?? this.tickers.get(this.st.symbol)?.last ?? 0;
    const { base, quote, ex } = pairLabel(this.st.symbol);
    openAlertDialog({
      symbol: this.st.symbol,
      symbolLabel: `${base}/${quote} · ${ex === 'BINANCE' ? 'Binance' : ex === 'OKX' ? 'OKX' : 'Arcus'}`,
      price: price ?? last,
      last,
      defaults: this.st.alertDefaults,
      onSave: (a, defs) => {
        this.st.alerts.push(a);
        this.st.alertDefaults = defs;
        this.save();
        this.syncAlertLines();
        this.afterAlertsChange();
        if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
        toast('Alert created');
      },
    });
  }

  private editAlert(al: Alert) {
    const { base, quote, ex } = pairLabel(al.symbol);
    openAlertDialog({
      symbol: al.symbol,
      symbolLabel: `${base}/${quote} · ${ex === 'BINANCE' ? 'Binance' : ex === 'OKX' ? 'OKX' : 'Arcus'}`,
      price: al.price,
      last: this.tickers.get(al.symbol)?.last ?? this.chart.lastBar()?.close ?? al.price,
      defaults: this.st.alertDefaults,
      existing: al,
      onSave: (a, defs) => {
        const i = this.st.alerts.findIndex((x) => x.id === a.id);
        if (i >= 0) this.st.alerts[i] = a;
        this.inPageShown.delete(a.id);
        this.clearOneShotTimer(a.id);
        this.st.alertDefaults = defs;
        this.save();
        this.syncAlertLines();
        this.afterAlertsChange();
        if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
      },
    });
  }

  private deleteAlert(id: string) {
    this.st.alerts = this.st.alerts.filter((a) => a.id !== id);
    this.save();
    this.syncAlertLines();
    this.afterAlertsChange();
    if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
  }

  private syncAlertLines() {
    const lines: AlertLine[] = this.st.alerts
      .filter((a) => a.symbol === this.st.symbol && a.active && !a.triggeredAt)
      .map((a) => ({ id: a.id, price: a.price, cond: a.cond === 'cross' ? 'above' : a.cond, active: a.active }));
    this.chart.setAlerts(lines);
  }

  /* ---------- phone alerts via the Arcus app (Firebase, 24/7) ---------- */

  /** Debounced entry point: reconcile + push the active alerts to the Arcus cloud. */
  private pushArcus() {
    const uid = this.arcusUser?.uid;
    if (!uid) return;
    if (this.arcusPushTimer !== null) clearTimeout(this.arcusPushTimer);
    this.arcusPushTimer = window.setTimeout(() => {
      this.arcusPushTimer = null;
      void this.arcusReconcile();
    }, 500);
  }

  /**
   * Keep cloud `levels` in sync with our active alerts, without re-arming consumed ones.
   * The Arcus engine removes a level the moment it fires it to the phone, so any alert we
   * previously pushed (or already showed in-page) that has vanished from the cloud has been
   * delivered — mark it triggered and stop pushing it.
   */
  private async arcusReconcile(force = false): Promise<boolean> {
    const uid = this.arcusUser?.uid;
    if (!uid) return false;
    if (!force && this.arcusPushTimer !== null) return false;
    try {
      const inCloud = await readArcusLevels(uid);
      let consumed = false;
      if (inCloud.size === 0) {
        // An empty read is suspicious (server restart / transient Firebase failure) —
        // never mass-consume live alerts because of one bad read.
        console.warn('arcus reconcile: empty levels read — skipping consumption');
      } else {
        for (const a of this.st.alerts) {
          if (!a.active) continue;
          if (!this.pushedBefore.has(a.id) && !this.inPageShown.has(a.id)) continue; // fresh, never pushed
          const enabled = inCloud.get(a.id);
          if (enabled === true) {
            this.missingSince.delete(a.id);
            continue; // still armed in the cloud
          }
          if (enabled === false) {
            // present but disabled: the phone fired it — consume immediately
          } else {
            // missing from the cloud: require 30s of absence before consuming, so a
            // stale write from another tab/session cannot silently eat a live alert
            const since = this.missingSince.get(a.id);
            if (since === undefined || Date.now() - since < 30_000) {
              this.missingSince.set(a.id, since ?? Date.now());
              continue;
            }
          }
          a.active = false;
          a.triggeredAt = a.triggeredAt ?? Date.now();
          this.clearOneShotTimer(a.id);
          this.missingSince.delete(a.id);
          consumed = true;
        }
      }
      if (consumed) {
        this.save();
        this.syncAlertLines();
        if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
      }
      const active = this.st.alerts.filter((a) => a.active);
      const key = JSON.stringify(active.map((a) => a.id + ':' + a.price + ':' + a.cond).sort());
      if (key !== this.lastPushedKey || force) {
        await pushArcusLevels(uid, this.st.alerts);
        this.lastPushedKey = key;
        for (const a of active) this.pushedBefore.add(a.id);
      }
      this.lastArcusPushAt = Date.now();
      this.lastArcusError = null;
      this.lastArcusErrorRaw = null;
      return true;
    } catch (e) {
      console.warn('arcus reconcile failed', e);
      const err = e as { code?: string; message?: string };
      this.lastArcusError = err?.code ? `${err.code} (${err.message || err.code})` : String(err?.message || e);
      this.lastArcusErrorRaw = e;
      return false;
    }
  }

  /** Translate a Firestore failure into a human reason. */
  private static arcusErrorReason(e: unknown): string {
    const err = e as { code?: string; message?: string };
    const code = err?.code ?? '';
    switch (code) {
      case 'unavailable': return 'network error — check your internet connection';
      case 'unauthenticated': return 'you are not authenticated — sign in to Arcus again';
      case 'permission-denied': return 'no write permission — check you signed in with the right Arcus account';
      case 'resource-exhausted': return 'cloud quota exceeded — try again in a minute';
      case 'failed-precondition': return 'conflict with the cloud state — try again';
      default: break;
    }
    return err?.message || code || String(e);
  }

  /** Re-read the cloud right after a push and count active alerts that are not really there. */
  private async verifyArcusPush(uid: string): Promise<number> {
    try {
      const inCloud = await readArcusLevels(uid);
      return this.st.alerts.filter((a) => a.active && inCloud.get(a.id) !== true).length;
    } catch {
      return -1; // could not verify
    }
  }

  private applySyncBtn(state: 'ok' | 'err' | null) {
    const btn = this.el.right.querySelector('.sync-arcus-btn') as HTMLElement | null;
    if (!btn) return;
    btn.classList.remove('ok', 'err');
    if (state) btn.classList.add(state);
  }

  /** One tap: push every active alert to the Arcus app right now (like the Arcus "Sync" button). */
  private async manualArcusSync() {
    if (!this.arcusUser) {
      openArcusLoginModal(() => void this.manualArcusSync());
      return;
    }
    if (this.arcusPushTimer !== null) { clearTimeout(this.arcusPushTimer); this.arcusPushTimer = null; }
    const uid = this.arcusUser.uid;
    const n = this.st.alerts.filter((a) => a.active).length;
    toast(n ? `Syncing ${n} alert${n > 1 ? 's' : ''} to the Arcus app…` : 'Syncing to Arcus…');
    const ok = await this.arcusReconcile(true);
    if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
    if (!ok) {
      const reason = App.arcusErrorReason(this.lastArcusErrorRaw ?? new Error(this.lastArcusError ?? 'unknown error'));
      this.lastSyncResult = { ok: false, detail: `Sync failed — ${reason}` };
      this.applySyncBtn('err');
      toast(`Sync failed — ${reason}`, 8000);
      return;
    }
    // verify the write actually landed, and ask the phone (its ~1min heartbeat) if it is running
    const [missing, phone] = await Promise.all([this.verifyArcusPush(uid), readPhoneState(uid)]);
    const bits: string[] = [];
    bits.push(n ? `${n} alert${n > 1 ? 's' : ''} in the cloud ✓` : 'no active alerts — cloud is up to date ✓');
    if (missing > 0) bits.push(`⚠ ${missing} not confirmed in the cloud`);
    if (missing === -1) bits.push('⚠ could not verify the cloud');
    if (phone) {
      const age = Date.now() - phone.lastSeen;
      bits.push(age < 3 * 60_000
        ? `phone app online (${phone.activeLevels} active levels)`
        : `phone app NOT detected — last seen ${Math.round(age / 60_000)} min ago; open the Arcus app on your phone`);
    } else {
      bits.push('phone: no heartbeat received — open the Arcus app on your phone and sign in');
    }
    const detail = bits.join(' · ');
    this.lastSyncResult = { ok: missing === 0, detail: `${detail} · ${new Date().toLocaleTimeString('en-GB')}` };
    this.applySyncBtn(missing === 0 ? 'ok' : 'err');
    toast(detail, missing === 0 ? 3500 : 8000);
  }

  /** push the current alert list to the Arcus cloud so the 24/7 engine can evaluate it */
  private afterAlertsChange() {
    if (!this.arcusUser) return;
    this.pushArcus();
  }

  private buildAlertsPanel(rp: HTMLElement) {
    rp.append(h('div', { class: 'panel-head' },
      h('span', { class: 'panel-title' }, 'Alerts'),
      h('div', { class: 'panel-actions' },
         h('button', {
           class: 'sync-arcus-btn' + (this.arcusUser ? '' : ' off') + (this.arcusUser && this.lastSyncResult ? (this.lastSyncResult.ok ? ' ok' : ' err') : ''),
           title: this.arcusUser
             ? (this.lastSyncResult ? `Sync · last: ${this.lastSyncResult.detail}` : `Sync all alerts to the Arcus app (${this.arcusUser.email ?? 'Arcus'})`)
             : 'Sign in to sync alerts to the Arcus app',
           onclick: () => void this.manualArcusSync(),
           html: `${icon('reset')}<span>Sync</span>`,
         }),
        h('button', { class: 'icon-btn', title: 'Create alert', html: icon('plus'), onclick: () => this.createAlert() }),
        h('button', { class: 'icon-btn', title: 'Alerts menu', html: '⋯', onclick: (e: MouseEvent) => openMenu(e.currentTarget as HTMLElement, [
          { header: true, label: this.arcusUser ? `Phone alerts on · ${this.arcusUser.email ?? 'Arcus'}` : 'Phone alerts (Arcus app)' },
          this.arcusUser
            ? { label: 'Sign out of Arcus', icon: icon('live'), onClick: () => { arcusSignOut(); this.arcusUser = null; toast('Signed out of Arcus'); if (this.rightTab === 'alerts') this.buildRightPanel(); } }
            : { label: 'Sign in to enable phone alerts', icon: icon('live'), onClick: () => openArcusLoginModal(() => this.pushArcus()) },
          { separator: true },
          { label: 'Clear triggered alerts', onClick: () => { this.st.alerts = this.st.alerts.filter((a) => !a.triggeredAt); this.save(); this.syncAlertLines(); this.afterAlertsChange(); this.buildRightPanel(); } },
          { label: 'Delete all alerts', danger: true, onClick: () => { if (!confirm('Delete all alerts?')) return; this.st.alerts = []; this.save(); this.syncAlertLines(); this.afterAlertsChange(); this.buildRightPanel(); } },
        ]) }),
      ),
    ));
    const triggered = this.st.alerts.filter((a) => a.triggeredAt);
    const active = this.st.alerts.filter((a) => !a.triggeredAt); // armed or paused, not yet triggered
    const list = h('div', { class: 'al-list' });
    if (!active.length && !triggered.length) {
      list.append(h('div', { class: 'search-empty' }, 'No alerts yet. Hover the chart near the price axis and click + , or press Alt+A.'));
    }
    if (active.length) {
      list.append(h('div', { class: 'al-section' }, `Active · ${active.length}`));
      for (const a of [...active].reverse()) list.append(this.alertRow(a));
    }
    if (triggered.length) {
      list.append(h('div', { class: 'al-section' }, `Triggered · ${triggered.length}`));
      for (const a of [...triggered].reverse()) list.append(this.alertRow(a));
    }
    rp.append(list);
  }

  private alertRow(a: Alert) {
    const { base, quote, ex } = pairLabel(a.symbol);
    return h('div', { class: 'al-row' + (a.triggeredAt ? ' triggered' : ''), onclick: () => a.symbol !== this.st.symbol && this.setSymbol(a.symbol) },
      h('div', { class: 'al-main' },
        h('div', { class: 'al-sym' }, exBadge(ex), h('b', {}, `${base}/${quote}`)),
        h('div', { class: 'al-desc' }, `${COND_LABEL[a.cond]} ${fmtPrice(a.price)}${a.message ? ' · ' + a.message : ''}`),
        a.triggeredAt ? h('div', { class: 'al-time' }, `Triggered ${new Date(a.triggeredAt).toLocaleString()}`) : undefined,
      ),
      h('span', { class: 'al-state' }, a.triggeredAt ? 'Triggered' : a.active ? 'Active' : 'Paused'),
      h('button', { class: 'icon-btn', title: a.triggeredAt ? 'Edit & re-arm' : 'Edit', html: icon('edit'), onclick: (e: MouseEvent) => { e.stopPropagation(); this.editAlert(a); } }),
      h('button', { class: 'wl-x', title: 'Delete', html: '&times;', onclick: (e: MouseEvent) => { e.stopPropagation(); this.deleteAlert(a.id); } }),
    );
  }

  private startAlertRestPoll() {
    this.stopAlertRestPoll();
    this.alertRestPoll = window.setInterval(async () => {
      const syms = new Set<string>(this.st.alerts.filter((a) => a.active).map((a) => a.symbol));
      for (const s of syms) {
        try {
          const p = await this.feed.price(s);
          if (Number.isFinite(p) && p > 0) this.checkAlerts(s, p, 'rest');
        } catch { /* ignore */ }
      }
    }, 2000);
  }
  private stopAlertRestPoll() {
    if (this.alertRestPoll !== null) { clearInterval(this.alertRestPoll); this.alertRestPoll = null; }
  }

  private oneShotTimers = new Map<string, number>();
  /**
   * After the in-page fire, wait ~60s before removing the alert from the cloud so the
   * phone can deliver its own notification + sound for the same crossing (the phone
   * checks every second, but its price source may be slow in restricted networks).
   * If the user re-arms or deletes the alert first, the timer is cancelled.
   */
  private scheduleOneShotDisarm(id: string) {
    if (this.oneShotTimers.has(id)) return;
    this.oneShotTimers.set(id, window.setTimeout(() => {
      this.oneShotTimers.delete(id);
      const a = this.st.alerts.find((x) => x.id === id);
      if (a && a.once && a.active) {
        a.active = false;
        this.save();
        this.syncAlertLines();
        this.afterAlertsChange();
        if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
      }
    }, 60_000));
  }
  private clearOneShotTimer(id: string) {
    const t = this.oneShotTimers.get(id);
    if (t !== undefined) { clearTimeout(t); this.oneShotTimers.delete(id); }
  }

  private checkAlerts(symbol: string, price: number, source: 'ws' | 'rest' = 'ws') {
    if (!Number.isFinite(price) || price <= 0) return;
    if (source === 'ws') this.wsLast.set(symbol, Date.now());
    // While the live WebSocket is flowing, the REST poll (which can fall back to a stale
    // snapshot price) must not touch the crossing state at all — mixing sources is what
    // causes phantom crossings. REST only takes over once WS has been silent for a while.
    if (source === 'rest' && this.isWsFresh(symbol)) return;
    const prev = this.lastPrices.get(symbol);
    if (prev === undefined) {
      this.lastPrices.set(symbol, price);
      return;
    }
    // Even from the trusted stream, a >2% jump is only adopted when the very next sample
    // confirms it — a single bad tick must never fire every alert in its path.
    if (Math.abs(price - prev) / prev > 0.02) {
      const pend = this.pendingJumps.get(symbol);
      if (pend === undefined || Math.abs(price - pend) / pend > 0.02) {
        this.pendingJumps.set(symbol, price);
        return;
      }
      this.pendingJumps.delete(symbol);
    } else {
      this.pendingJumps.delete(symbol);
    }
    this.lastPrices.set(symbol, price);
    this.fireCrossings(symbol, prev, price);
  }

  /** True when a live (WebSocket) sample arrived for this symbol within the last 15s. */
  private isWsFresh(symbol: string): boolean {
    const t = this.wsLast.get(symbol);
    return t !== undefined && Date.now() - t < 15_000;
  }

  private fireCrossings(symbol: string, from: number, to: number) {
    let changed = false;
    for (const a of this.st.alerts) {
      if (!a.active || a.symbol !== symbol) continue;
      const crossedUp = from < a.price && to >= a.price;
      const crossedDown = from > a.price && to <= a.price;
      const hit = a.cond === 'above' ? crossedUp : a.cond === 'below' ? crossedDown : crossedUp || crossedDown;
      if (!hit) continue;
      if (a.once) {
        if (a.triggeredAt) continue; // already fired — never re-triggers
        a.triggeredAt = Date.now();
        this.inPageShown.add(a.id);
        if (this.arcusUser) {
          // keep it armed in the cloud for a short grace window so the Arcus phone
          // (1-second checks) can fire its own notification + sound for the same
          // crossing; disarm everywhere right after.
          this.scheduleOneShotDisarm(a.id);
        } else {
          a.active = false; // no phone sync: consume immediately
        }
      }
      changed = true;
      const { base, quote } = pairLabel(symbol);
      const text = (a.message || `${base}/${quote} ${COND_LABEL[a.cond].toLowerCase()} {price}`).replace('{price}', fmtPrice(a.price));
      const stopSound = playSound(a.sound, a.volume, a.popup ? -1 : a.repeat);
      if (a.popup) this.showAlertPopup(symbol, `${base}/${quote}`, text, stopSound);
      if (a.notify) notify('FreeTrading alert', text);
    }
    if (changed) {
      this.save();
      this.syncAlertLines();
      this.afterAlertsChange();
      if (this.rightTab === 'alerts' && this.st.rightPanel) this.buildRightPanel();
    }
  }

  private showAlertPopup(fullSymbol: string, display: string, message: string, stopSound: () => void) {
    const stack = document.querySelector('.alert-popups') ?? h('div', { class: 'alert-popups', role: 'region', 'aria-label': 'Triggered alerts' });
    if (!stack.isConnected) document.body.append(stack);
    const card = h('section', { class: 'alert-popup', role: 'alertdialog', 'aria-live': 'assertive' },
      h('div', { class: 'alert-popup-kicker' }, 'Price alert triggered'),
      h('strong', { class: 'alert-popup-symbol' }, display),
      h('div', { class: 'alert-popup-message' }, message),
      h('div', { class: 'alert-popup-actions' },
        h('button', { class: 'btn primary alert-popup-ack', onclick: () => {
          this.setSymbol(fullSymbol);
          card.remove();
          stopSound();
          if (!stack.childElementCount) stack.remove();
        } }, 'باز کردن چارت'),
        h('button', { class: 'btn secondary alert-popup-ack', onclick: () => {
          card.remove();
          stopSound();
          if (!stack.childElementCount) stack.remove();
        } }, 'فقط صدا را قطع کن')
      )
    );
    stack.append(card);
    card.querySelector('button')?.focus();
  }

  private openShortcuts() {
    const rows: [string, string][] = [
      ['Any letter', 'Symbol search'], ['/', 'Indicators'], ['↑ / ↓', 'Previous / next watchlist symbol'], ['Right click', 'Context menu (colors, alerts, settings)'],
      ['Alt + T', 'Trend line'], ['Alt + H', 'Horizontal line'], ['Alt + V', 'Vertical line'], ['Alt + F', 'Fib retracement'],
      ['Alt + A', 'Create alert'], ['Alt + S', 'Snapshot'], ['Alt + R', 'Reset chart view'], ['Ctrl + Z / Ctrl + Y', 'Undo / Redo'],
      ['Delete', 'Remove selected drawing'], ['Esc', 'Cancel drawing / deselect'], ['+ / −', 'Zoom in / out'], ['Shift + F', 'Fullscreen'],
      ['Mouse wheel', 'Zoom'], ['Drag chart', 'Pan (content follows the cursor)'], ['Drag price / time axis', 'Scale'], ['Double-click axis', 'Reset scale'],
      ['Double-click chart', 'Hide / show oscillator panes'], ['Ctrl + Z', 'Undo last change (drawings, zoom, pan)'],
    ];
    const t = h('div', { class: 'shortcuts' });
    for (const [k, v] of rows) t.append(h('div', { class: 'sc-row' }, h('kbd', {}, k), h('span', {}, v)));
    openModal('Keyboard shortcuts', t, { width: 460 });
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
          this.createAlert();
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
      } else if (k === 'ArrowUp' || k === 'ArrowDown') {
        // navigate the active watchlist: ↑ previous symbol, ↓ next symbol
        e.preventDefault();
        const items = listItems(this.activeList(), this.st.watchlists).filter((x) => !isSection(x));
        const idx = items.indexOf(this.st.symbol);
        if (idx < 0) return;
        const next = k === 'ArrowUp' ? idx - 1 : idx + 1;
        if (next >= 0 && next < items.length) this.setSymbol(items[next]);
      } else if (k === 'F' && e.shiftKey) {
        this.toggleFullscreen();
      } else if (/^[a-zA-Z0-9]$/.test(k) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        this.openSearch(false, k.toUpperCase());
      }
    });
  }
}
