import type { Bar, ChartType } from '../types';
import { heikinAshi, indicatorDef, type LineStyle, type ParamValue, type PlotType, type Series } from './indicators';
import {
  createDrawing, hitTest, moveAnchor, moveBody, renderDrawing, roundRect, TOOL_POINTS,
  type Coords, type Drawing, type DrawingStyle, type DrawingType, type Point, type ToolId,
} from './drawings';

/* ------------------------------------------------------------------ theme + style */

export interface ChartTheme {
  bg: string;
  grid: string;
  text: string;
  textMuted: string;
  border: string;
  crosshair: string;
  up: string;
  down: string;
  accent: string;
  labelBg: string;
  watermark: string;
  volUp: string;
  volDown: string;
}

export const DARK_THEME: ChartTheme = {
  bg: '#131722', grid: 'rgba(42,46,57,0.6)', text: '#d1d4dc', textMuted: '#787b86', border: '#2a2e39',
  crosshair: '#9598a1', up: '#089981', down: '#f23645', accent: '#2962ff', labelBg: '#363a45',
  watermark: 'rgba(120,123,134,0.08)', volUp: 'rgba(8,153,129,0.35)', volDown: 'rgba(242,54,69,0.35)',
};

export const LIGHT_THEME: ChartTheme = {
  bg: '#ffffff', grid: 'rgba(224,227,235,0.9)', text: '#131722', textMuted: '#787b86', border: '#e0e3eb',
  crosshair: '#9598a1', up: '#089981', down: '#f23645', accent: '#2962ff', labelBg: '#131722',
  watermark: 'rgba(120,123,134,0.10)', volUp: 'rgba(8,153,129,0.30)', volDown: 'rgba(242,54,69,0.30)',
};

/** User style overrides; any unset key falls back to the theme. */
export interface ChartStyle {
  bg?: string;
  textColor?: string;
  gridColor?: string;
  gridVert?: boolean;
  gridHorz?: boolean;
  crosshairColor?: string;
  upColor?: string;
  downColor?: string;
  borders?: boolean;
  borderUpColor?: string;
  borderDownColor?: string;
  wicks?: boolean;
  wickUpColor?: string;
  wickDownColor?: string;
  lineColor?: string;
  lineWidth?: number;
  areaColor?: string;
  volUpColor?: string;
  volDownColor?: string;
  volOpacity?: number;
  volHeight?: number;
  watermark?: boolean;
  lastPriceLine?: boolean;
  countdown?: boolean;
}

export interface PlotStyle {
  color: string;
  color2?: string;
  width: number;
  type: PlotType;
  lineStyle: LineStyle;
  visible: boolean;
}

export interface LevelStyle {
  value: number;
  color: string;
  width: number;
  lineStyle: LineStyle;
  visible: boolean;
}

export interface IndicatorInstance {
  uid: string;
  defId: string;
  params: Record<string, ParamValue>;
  visible: boolean;
  plotStyles?: PlotStyle[];
  levelStyles?: LevelStyle[];
  fillColor?: string;
  fillOpacity?: number;
  fillVisible?: boolean;
}

export interface AlertLine {
  id: string;
  price: number;
  cond: 'above' | 'below';
  active: boolean;
  label?: string;
}

export interface ChartState {
  drawings: Drawing[];
  indicators: IndicatorInstance[];
  style?: ChartStyle;
  drawingStyles?: Partial<Record<DrawingType, DrawingStyle>>;
  view?: { spacing: number; rightOffset: number };
  allIndsHidden?: boolean;
  logScale?: boolean;
  showVolume?: boolean;
  /** Pane stretch preferences (indicator pane id → height fraction). */
  indPaneStretches?: Record<string, number>;
  /** Temporary state of togglePanesCollapsed (only while panes are collapsed). */
  savedStretches?: Record<string, number> | null;
  /** when this entry was last written (multi-tab conflict resolution) */
  savedAt?: number;
}

export interface ContextInfo {
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  price: number | null;
  paneId: string | null;
  drawing: Drawing | null;
  alert: AlertLine | null;
  onAxis: boolean;
  onTimeAxis: boolean;
}

interface Pane {
  id: string;
  stretch: number;
  autoScale: boolean;
  min: number;
  max: number;
  top: number;
  h: number;
  legend: HTMLDivElement;
}

type DragState =
  | { kind: 'pan'; x: number; y: number; offset: number; pane: Pane; min: number; max: number }
  | { kind: 'priceScale'; y: number; pane: Pane; min: number; max: number }
  | { kind: 'timeScale'; x: number; spacing: number }
  | { kind: 'separator'; idx: number; y: number; s1: number; s2: number }
  | { kind: 'drawBody'; d: Drawing; orig: Drawing; idx: number; price: number }
  | { kind: 'drawAnchor'; d: Drawing; idx: number }
  | { kind: 'create'; d: Drawing; x: number; y: number; moved: boolean; stage?: number }
  | { kind: 'brush'; d: Drawing }
  | { kind: 'alert'; a: AlertLine };

const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
const TIME_AXIS_H = 28;
const MIN_SPACING = 0.5;
const MAX_SPACING = 80;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => (n < 10 ? '0' + n : '' + n);

function niceStep(range: number, target: number): number {
  const raw = range / Math.max(target, 1);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const nn = raw / p;
  return (nn < 1.5 ? 1 : nn < 3 ? 2 : nn < 7 ? 5 : 10) * p;
}

export function formatVolume(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
  return v.toFixed(a < 10 ? 2 : 0);
}

export function priceDecimals(p: number): number {
  const a = Math.abs(p);
  if (a >= 10) return 2;
  if (a >= 1) return 4;
  if (a >= 0.01) return 5;
  if (a >= 0.0001) return 7;
  return 8;
}

function withAlpha(color: string, alpha: number): string {
  const c = color.trim();
  if (c.startsWith('rgba')) return c.replace(/[\d.]+\)$/, alpha + ')');
  if (c.startsWith('rgb(')) return c.replace('rgb(', 'rgba(').replace(')', `,${alpha})`);
  const hex = c.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((x) => x + x).join('') : hex.slice(0, 6);
  const num = parseInt(full, 16);
  if (isNaN(num)) return c;
  return `rgba(${(num >> 16) & 255},${(num >> 8) & 255},${num & 255},${alpha})`;
}

function dash(ctx: CanvasRenderingContext2D, s: LineStyle) {
  ctx.setLineDash(s === 'dashed' ? [6, 4] : s === 'dotted' ? [1, 3] : []);
}

export function defaultPlotStyles(defId: string): PlotStyle[] {
  const def = indicatorDef(defId);
  if (!def) return [];
  return def.plots.map((p) => ({
    color: p.color, color2: p.color2, width: p.width ?? 1.5,
    type: p.kind === 'histogram' ? 'histogram' : 'line', lineStyle: 'solid' as LineStyle, visible: true,
  }));
}

export function defaultLevelStyles(defId: string): LevelStyle[] {
  const def = indicatorDef(defId);
  return (def?.levels ?? []).map((l) => ({ value: l.value, color: l.color, width: 1, lineStyle: 'dashed' as LineStyle, visible: true }));
}

/* ================================================================ chart */

export class Chart {
  readonly root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private addBtn: HTMLButtonElement;
  private dpr = 1;
  private W = 0;
  private H = 0;
  private axisW = 68;

  private bars: Bar[] = [];
  private displayBars: Bar[] = [];
  private barMs = 60_000;
  private chartType: ChartType = 'candles';
  private theme: ChartTheme = DARK_THEME;
  private style: ChartStyle = {};
  private decimals = 2;
  private watermarkText = '';
  private title = '';

  private spacing = 8;
  private rightOffset = 8;

  private panes: Pane[] = [];
  private indicators: IndicatorInstance[] = [];
  private indValues = new Map<string, Series[]>();
  private showVolume = true;
  private logScale = false;
  private alerts: AlertLine[] = [];

  drawings: Drawing[] = [];
  private tool: ToolId = 'cursor';
  private magnet = false;
  private selected: Drawing | null = null;
  private hovered: Drawing | null = null;
  private drag: DragState | null = null;
  private stayInDrawMode = false;
  private drawingStyles: Partial<Record<DrawingType, DrawingStyle>> = {};

  private mouse: { x: number; y: number } | null = null;
  private crossIdx: number | null = null;
  private savedStretches: Record<string, number> | null = null;
  private dirty = true;
  private raf = 0;
  private historyLoading = false;
  private noMoreHistory = false;

  private undoStack: string[] = [];
  private redoStack: string[] = [];

  onNeedHistory: ((firstTime: number) => void) | null = null;
  onChange: (() => void) | null = null;
  onToolReset: (() => void) | null = null;
  onIndicatorAction: ((uid: string, action: 'hide' | 'settings' | 'remove') => void) | null = null;
  onSelectionChange: ((d: Drawing | null) => void) | null = null;
  onAddAlert: ((price: number) => void) | null = null;
  onMoveAlert: ((id: string, price: number) => void) | null = null;
  onContext: ((info: ContextInfo) => void) | null = null;
  onViewChange: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'chart-root';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'chart-canvas';
    this.addBtn = document.createElement('button');
    this.addBtn.className = 'axis-add hidden';
    this.addBtn.title = 'Add alert at this price';
    this.addBtn.innerHTML = '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 5v10M5 10h10"/></svg>';
    this.addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const y = parseFloat(this.addBtn.dataset.y ?? '0');
      const pane = this.paneAt(y);
      if (pane && pane.id === 'main') this.onAddAlert?.(this.yToPrice(y, pane));
    });
    this.root.append(this.canvas, this.addBtn);
    parent.appendChild(this.root);
    this.ctx = this.canvas.getContext('2d')!;
    this.panes.push(this.makePane('main', 3));

    new ResizeObserver(() => this.resize()).observe(this.root);
    this.bindEvents();
    this.resize();
    const loop = () => {
      if (this.dirty) {
        this.dirty = false;
        this.render();
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    setInterval(() => this.invalidate(), 1000);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.root.remove();
  }

  /* ================================================================ public api */

  invalidate() {
    this.dirty = true;
  }

  setTheme(t: ChartTheme) {
    this.theme = t;
    this.invalidate();
  }

  setStyle(s: ChartStyle, record = true) {
    if (record) this.pushUndo();
    this.style = { ...this.style, ...s };
    this.invalidate();
    if (record) this.onChange?.();
  }
  getStyle(): ChartStyle {
    return { ...this.style };
  }
  resetStyle() {
    this.pushUndo();
    this.style = {};
    this.invalidate();
    this.onChange?.();
  }

  /** effective style value */
  private sv<K extends keyof ChartStyle>(k: K, fallback: NonNullable<ChartStyle[K]>): NonNullable<ChartStyle[K]> {
    const v = this.style[k];
    return (v === undefined ? fallback : v) as NonNullable<ChartStyle[K]>;
  }

  private get colBg() {
    return this.sv('bg', this.theme.bg);
  }
  private get colText() {
    return this.sv('textColor', this.theme.text);
  }
  private get colGrid() {
    return this.sv('gridColor', this.theme.grid);
  }
  private get colUp() {
    return this.sv('upColor', this.theme.up);
  }
  private get colDown() {
    return this.sv('downColor', this.theme.down);
  }

  setChartType(t: ChartType) {
    this.chartType = t;
    this.recomputeDisplay();
    this.invalidate();
  }

  setWatermark(text: string, title: string) {
    this.watermarkText = text;
    this.title = title;
    this.updateLegends();
    this.invalidate();
  }

  setVolumeVisible(v: boolean) {
    if (this.showVolume === v) return;
    this.showVolume = v;
    this.updateLegends();
    this.invalidate();
    this.onChange?.();
  }
  isVolumeVisible() {
    return this.showVolume;
  }

  setLogScale(v: boolean) {
    if (this.logScale === v) return;
    this.logScale = v;
    this.panes[0].autoScale = true;
    this.invalidate();
    this.onChange?.();
  }
  isLogScale() {
    return this.logScale;
  }

  setMagnet(v: boolean) {
    this.magnet = v;
  }
  setStayInDrawMode(v: boolean) {
    this.stayInDrawMode = v;
  }

  setTool(t: ToolId) {
    this.tool = t;
    if (this.drag?.kind === 'create' || this.drag?.kind === 'brush') {
      const dd = (this.drag as any).d as Drawing;
      this.drawings = this.drawings.filter((d) => d !== dd);
      this.drag = null;
    }
    this.canvas.style.cursor = 'crosshair';
    this.invalidate();
  }

  setAlerts(list: AlertLine[]) {
    this.alerts = list;
    this.invalidate();
  }

  setData(bars: Bar[], barMs: number, resetView = true) {
    this.bars = bars.slice();
    this.barMs = barMs;
    this.noMoreHistory = false;
    this.historyLoading = false;
    if (resetView) {
      this.spacing = Math.max(4, Math.min(10, (this.W - this.axisW) / 140));
      this.rightOffset = 8;
      this.panes.forEach((p) => (p.autoScale = true));
    }
    const last = bars[bars.length - 1];
    if (last) this.decimals = priceDecimals(last.close);
    this.recomputeAll();
    this.invalidate();
  }

  update(bar: Bar) {
    const last = this.bars[this.bars.length - 1];
    if (last && bar.time < last.time) return;
    if (last && last.time === bar.time) this.bars[this.bars.length - 1] = bar;
    else this.bars.push(bar);
    this.recomputeAll();
    this.invalidate();
  }

  prependBars(older: Bar[]) {
    this.historyLoading = false;
    const first = this.bars[0];
    const add = first ? older.filter((b) => b.time < first.time) : older;
    if (!add.length) {
      this.noMoreHistory = true;
      return;
    }
    this.bars = add.concat(this.bars);
    this.recomputeAll();
    this.invalidate();
  }

  getBars() {
    return this.bars;
  }
  lastBar(): Bar | undefined {
    return this.bars[this.bars.length - 1];
  }

  resetView() {
    this.pushViewUndo();
    this.spacing = Math.max(4, Math.min(10, (this.W - this.axisW) / 140));
    this.rightOffset = 8;
    this.panes.forEach((p) => (p.autoScale = true));
    this.invalidate();
    this.onViewChange?.();
  }

  getView(): { spacing: number; rightOffset: number } {
    return { spacing: this.spacing, rightOffset: this.rightOffset };
  }

  setView(v: { spacing?: number; rightOffset?: number }) {
    if (typeof v.spacing === 'number' && isFinite(v.spacing)) this.spacing = Math.max(MIN_SPACING, Math.min(MAX_SPACING, v.spacing));
    if (typeof v.rightOffset === 'number' && isFinite(v.rightOffset)) this.rightOffset = v.rightOffset;
    this.clampOffset();
    this.invalidate();
  }

  zoom(factor: number) {
    this.zoomAt(factor, this.plotW);
  }

  autoScaleAll() {
    this.panes.forEach((p) => (p.autoScale = true));
    this.invalidate();
  }

  screenshot(): string {
    return this.canvas.toDataURL('image/png');
  }

  /* ---------- indicators ---------- */

  getIndicators() {
    return this.indicators;
  }

  addIndicator(defId: string, params?: Record<string, ParamValue>, record = true): IndicatorInstance | null {
    const def = indicatorDef(defId);
    if (!def) return null;
    if (record) this.pushUndo();
    const p: Record<string, ParamValue> = {};
    def.params.forEach((x) => (p[x.key] = params?.[x.key] ?? x.def));
    const inst: IndicatorInstance = {
      uid: 'i' + Math.random().toString(36).slice(2, 9), defId, params: p, visible: true,
      plotStyles: defaultPlotStyles(defId), levelStyles: defaultLevelStyles(defId),
      fillColor: def.fill?.color, fillOpacity: def.fill?.opacity, fillVisible: true,
    };
    this.indicators.push(inst);
    if (!def.overlay) {
      const pane = this.makePane(inst.uid, 1);
      if (this.allIndsHidden) pane.stretch = 0;
      this.panes.push(pane);
    }
    if (this.allIndsHidden) inst.visible = false;
    this.computeIndicator(inst);
    this.updateLegends();
    this.layoutPanes();
    this.invalidate();
    if (record) this.onChange?.();
    return inst;
  }

  removeIndicator(uid: string) {
    this.pushUndo();
    this.indicators = this.indicators.filter((i) => i.uid !== uid);
    const pane = this.panes.find((p) => p.id === uid);
    if (pane) {
      pane.legend.remove();
      this.panes = this.panes.filter((p) => p !== pane);
    }
    this.indValues.delete(uid);
    this.updateLegends();
    this.layoutPanes();
    this.invalidate();
    this.onChange?.();
  }

  updateIndicator(uid: string, patch: Partial<IndicatorInstance>) {
    const inst = this.indicators.find((i) => i.uid === uid);
    if (!inst) return;
    this.pushUndo();
    if (patch.params) inst.params = { ...inst.params, ...patch.params };
    if (patch.plotStyles) inst.plotStyles = patch.plotStyles;
    if (patch.levelStyles) inst.levelStyles = patch.levelStyles;
    if (patch.fillColor !== undefined) inst.fillColor = patch.fillColor;
    if (patch.fillOpacity !== undefined) inst.fillOpacity = patch.fillOpacity;
    if (patch.fillVisible !== undefined) inst.fillVisible = patch.fillVisible;
    if (patch.visible !== undefined) inst.visible = patch.visible;
    this.computeIndicator(inst);
    this.updateLegends();
    this.invalidate();
    this.onChange?.();
  }

  /** recompute + redraw without recording undo (used for live previews) */
  refreshIndicator(uid: string) {
    const inst = this.indicators.find((i) => i.uid === uid);
    if (!inst) return;
    this.computeIndicator(inst);
    this.updateLegends();
    this.invalidate();
  }

  toggleIndicator(uid: string) {
    const inst = this.indicators.find((i) => i.uid === uid);
    if (!inst) return;
    inst.visible = !inst.visible;
    this.updateLegends();
    this.invalidate();
    this.onChange?.();
  }

  toggleIndicatorPaneAt(y: number): boolean {
    const pane = this.paneAt(y);
    if (!pane || pane.id === 'main') return false;
    this.toggleIndicator(pane.id);
    return true;
  }

  /* ---------- state ---------- */

  getState(): ChartState {
    return {
      drawings: JSON.parse(JSON.stringify(this.drawings)),
      indicators: JSON.parse(JSON.stringify(this.indicators)),
      style: { ...this.style },
      drawingStyles: JSON.parse(JSON.stringify(this.drawingStyles)),
      view: this.getView(),
      allIndsHidden: this.allIndsHidden,
      logScale: this.logScale,
      showVolume: this.showVolume,
      indPaneStretches: this.indPaneStretches ? { ...this.indPaneStretches } : undefined,
      savedStretches: this.savedStretches ? { ...this.savedStretches } : undefined,
    };
  }

  setState(s: ChartState, record = false) {
    if (record) this.pushUndo();
    this.drawings = (s.drawings ?? []).map((d) => ({ ...d, pts: d.pts.map((p) => ({ ...p })) }));
    this.style = { ...(s.style ?? {}) };
    this.drawingStyles = JSON.parse(JSON.stringify(s.drawingStyles ?? {}));
    this.savedStretches = s.savedStretches ? { ...s.savedStretches } : null;
    this.allIndsHidden = !!s.allIndsHidden;
    this.logScale = !!s.logScale;
    this.showVolume = s.showVolume ?? true;
    this.indPaneStretches = s.indPaneStretches ? { ...s.indPaneStretches } : null;
    if (this.allIndsHidden) this.panes.slice(1).forEach((p) => (p.stretch = 0));
    if (s.view) this.setView(s.view);
    this.panes.slice(1).forEach((p) => p.legend.remove());
    this.panes = [this.panes[0]];
    this.indicators = [];
    this.indValues.clear();
    for (const i of s.indicators ?? []) {
      const def = indicatorDef(i.defId);
      if (!def) continue;
      const inst: IndicatorInstance = {
        ...i, params: { ...i.params },
        plotStyles: i.plotStyles?.length === def.plots.length ? i.plotStyles : defaultPlotStyles(i.defId),
        levelStyles: i.levelStyles?.length === (def.levels?.length ?? 0) ? i.levelStyles : defaultLevelStyles(i.defId),
        fillColor: i.fillColor ?? def.fill?.color,
        fillOpacity: i.fillOpacity ?? def.fill?.opacity,
        fillVisible: i.fillVisible ?? true,
      };
      this.indicators.push(inst);
      if (!def.overlay) {
        const pane = this.makePane(inst.uid, 1);
        const savedStretch = s.indPaneStretches?.[inst.uid];
        if (savedStretch !== undefined && savedStretch > 0) pane.stretch = savedStretch;
        if (this.allIndsHidden) pane.stretch = 0;
        this.panes.push(pane);
      }
      this.computeIndicator(inst);
    }
    this.selected = null;
    this.onSelectionChange?.(null);
    this.updateLegends();
    this.layoutPanes();
    this.invalidate();
  }

  clearDrawings() {
    if (!this.drawings.length) return;
    this.pushUndo();
    this.drawings = [];
    this.select(null);
    this.invalidate();
    this.onChange?.();
  }

  deleteSelected() {
    if (!this.selected) return;
    this.pushUndo();
    const s = this.selected;
    this.drawings = this.drawings.filter((d) => d !== s);
    this.select(null);
    this.invalidate();
    this.onChange?.();
  }

  deleteDrawing(d: Drawing) {
    this.pushUndo();
    this.drawings = this.drawings.filter((x) => x !== d);
    if (this.selected === d) this.select(null);
    this.invalidate();
    this.onChange?.();
  }

  cloneDrawing(d: Drawing) {
    this.pushUndo();
    const copy: Drawing = JSON.parse(JSON.stringify(d));
    copy.id = Math.random().toString(36).slice(2, 10);
    const shift = this.barMs * 3;
    copy.pts = copy.pts.map((p) => ({ ...p, t: p.t + shift }));
    this.drawings.push(copy);
    this.select(copy);
    this.invalidate();
    this.onChange?.();
  }

  updateSelected(patch: Partial<Drawing>) {
    if (!this.selected) return;
    this.pushUndo();
    Object.assign(this.selected, patch);
    this.setDrawingStyle(this.selected.type, this.selected);
    this.invalidate();
    this.onChange?.();
  }

  getSelected() {
    return this.selected;
  }

  getDrawingStyle(type: DrawingType): Partial<DrawingStyle> {
    return { ...(this.drawingStyles[type] ?? {}) };
  }

  setDrawingStyle(type: DrawingType, style: Partial<DrawingStyle>) {
    this.drawingStyles[type] = { color: '#2962ff', width: 1, ...this.getDrawingStyle(type), ...style };
    this.invalidate();
    this.onChange?.();
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    const before = this.getView();
    this.redoStack.push(JSON.stringify(this.getState()));
    const st = JSON.parse(s) as ChartState;
    this.setState(st);
    if (st.view && (st.view.spacing !== before.spacing || st.view.rightOffset !== before.rightOffset)) this.onViewChange?.();
    this.onChange?.();
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    const before = this.getView();
    this.undoStack.push(JSON.stringify(this.getState()));
    const st = JSON.parse(s) as ChartState;
    this.setState(st);
    if (st.view && (st.view.spacing !== before.spacing || st.view.rightOffset !== before.rightOffset)) this.onViewChange?.();
    this.onChange?.();
  }

  private pushUndo() {
    this.undoStack.push(JSON.stringify(this.getState()));
    if (this.undoStack.length > 120) this.undoStack.shift();
    this.redoStack = [];
  }

  /** undo entry for view changes, debounced so a zoom/pan gesture records one step */
  private lastViewPush = 0;
  private pushViewUndo() {
    const now = Date.now();
    if (now - this.lastViewPush < 700) return;
    this.lastViewPush = now;
    this.pushUndo();
  }

  private select(d: Drawing | null) {
    if (this.selected === d) return;
    this.selected = d;
    this.onSelectionChange?.(d);
  }

  /* ================================================================ data */

  private recomputeDisplay() {
    this.displayBars = this.chartType === 'heikin' ? heikinAshi(this.bars) : this.bars;
  }

  private recomputeAll() {
    this.recomputeDisplay();
    this.indicators.forEach((i) => this.computeIndicator(i));
    this.updateLegends();
  }

  private computeIndicator(inst: IndicatorInstance) {
    const def = indicatorDef(inst.defId);
    if (!def) return;
    try {
      this.indValues.set(inst.uid, def.compute(this.bars, inst.params));
    } catch (e) {
      console.warn('indicator failed', inst.defId, e);
      this.indValues.set(inst.uid, def.plots.map(() => []));
    }
  }

  /* ================================================================ coordinates */

  private get plotW() {
    return Math.max(10, this.W - this.axisW);
  }
  private get lastIdx() {
    return this.bars.length - 1;
  }

  indexToX(i: number): number {
    return this.plotW - (this.lastIdx - i + this.rightOffset + 0.5) * this.spacing;
  }
  xToIndex(x: number): number {
    return this.lastIdx + this.rightOffset + 0.5 - (this.plotW - x) / this.spacing;
  }

  timeToIndex(t: number): number {
    const b = this.bars;
    if (!b.length) return 0;
    if (t >= b[b.length - 1].time) return b.length - 1 + (t - b[b.length - 1].time) / this.barMs;
    if (t <= b[0].time) return (t - b[0].time) / this.barMs;
    let lo = 0;
    let hi = b.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (b[m].time <= t) lo = m;
      else hi = m;
    }
    return lo + (t - b[lo].time) / (b[hi].time - b[lo].time);
  }

  indexToTime(i: number): number {
    const b = this.bars;
    if (!b.length) return Date.now();
    if (i >= b.length - 1) return b[b.length - 1].time + (i - (b.length - 1)) * this.barMs;
    if (i <= 0) return b[0].time + i * this.barMs;
    const lo = Math.floor(i);
    return b[lo].time + (i - lo) * (b[lo + 1].time - b[lo].time);
  }

  private visibleRange(): [number, number] {
    const from = Math.max(0, Math.floor(this.xToIndex(0)));
    const to = Math.min(this.lastIdx, Math.ceil(this.xToIndex(this.plotW)));
    return [from, to];
  }

  private tf(p: number, pane: Pane) {
    return pane.id === 'main' && this.logScale ? Math.log(Math.max(p, 1e-12)) : p;
  }
  private itf(v: number, pane: Pane) {
    return pane.id === 'main' && this.logScale ? Math.exp(v) : v;
  }

  priceToY(p: number, pane: Pane): number {
    const v = this.tf(p, pane);
    return pane.top + (1 - (v - pane.min) / (pane.max - pane.min || 1)) * pane.h;
  }
  yToPrice(y: number, pane: Pane): number {
    return this.itf(pane.min + (1 - (y - pane.top) / pane.h) * (pane.max - pane.min), pane);
  }

  mainPriceAt(y: number): number {
    return this.yToPrice(y, this.panes[0]);
  }

  private coords(): Coords {
    const pane = this.panes[0];
    return {
      timeToX: (t) => this.indexToX(this.timeToIndex(t)),
      priceToY: (p) => this.priceToY(p, pane),
      xToTime: (x) => this.indexToTime(this.xToIndex(x)),
      yToPrice: (y) => this.yToPrice(y, pane),
      timeToIndex: (t) => this.timeToIndex(t),
      indexToTime: (i) => this.indexToTime(i),
      left: 0, top: pane.top, w: this.plotW, h: pane.h,
      formatPrice: (p) => this.fmt(p),
      barMs: this.barMs,
    };
  }

  fmt(p: number): string {
    return p.toFixed(this.decimals);
  }

  private axisPrice(p: number): string {
    const decimals = Math.abs(p) >= 1000 ? 0 : this.decimals;
    return p.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  /* ================================================================ layout */

  private makePane(id: string, stretch: number): Pane {
    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    this.root.appendChild(legend);
    return { id, stretch, autoScale: true, min: 0, max: 1, top: 0, h: 0, legend };
  }

  private resize() {
    const r = this.root.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.W = Math.max(50, Math.floor(r.width));
    this.H = Math.max(50, Math.floor(r.height));
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.layoutPanes();
    this.invalidate();
  }

  private layoutPanes() {
    const total = this.H - TIME_AXIS_H;
    const visible = this.panes.filter((p) => p.stretch > 0);
    const sum = visible.reduce((a, p) => a + p.stretch, 0) || 1;
    const lastVis = this.panes.length ? this.panes.filter((p) => p.stretch > 0).pop()! : null;
    let y = 0;
    this.panes.forEach((p) => {
      if (p.stretch <= 0) {
        p.top = y;
        p.h = 0;
        p.legend.style.display = 'none';
        return;
      }
      const hh = p === lastVis ? total - y : Math.round((p.stretch / sum) * total);
      p.top = y;
      p.h = Math.max(30, hh - (p === lastVis ? 0 : 1));
      p.legend.style.display = '';
      p.legend.style.top = y + 6 + 'px';
      y += hh;
    });
  }

  /** collapse / restore all oscillator panes (double-click on the main pane) */
  togglePanesCollapsed(): boolean {
    const subs = this.panes.slice(1);
    if (!subs.length) return false;
    if (this.savedStretches && Object.keys(this.savedStretches).length) {
      subs.forEach((p) => {
        const s = this.savedStretches![p.id];
        if (s) p.stretch = s;
      });
      this.savedStretches = null;
    } else {
      if (!subs.some((p) => p.stretch > 0)) return false;
      this.savedStretches = {};
      subs.forEach((p) => (this.savedStretches![p.id] = p.stretch));
      subs.forEach((p) => (p.stretch = 0));
    }
    this.layoutPanes();
    this.invalidate();
    return true;
  }

  /** hide or show a drawing (hidden drawings are kept in state but not drawn or hit) */
  setDrawingHidden(d: Drawing, hidden: boolean) {
    this.pushUndo();
    d.hidden = hidden;
    if (hidden && this.selected === d) this.select(null);
    this.invalidate();
    this.onChange?.();
  }

  getHidden(): Drawing[] {
    return this.drawings.filter((d) => d.hidden);
  }

  getDrawings(): Drawing[] {
    return this.drawings;
  }

  /* ---------- bulk show / hide (left toolbar) ---------- */

  private allIndsHidden = false;
  private indPaneStretches: Record<string, number> | null = null;

  /** toggle hiding ALL indicators: plots AND their pane boxes disappear, only the chart remains */
  setAllIndicatorsHidden(): boolean {
    if (this.allIndsHidden) {
      this.indicators.forEach((i) => (i.visible = true));
      this.panes.slice(1).forEach((p) => {
        const s = this.indPaneStretches?.[p.id];
        if (s) p.stretch = s;
      });
      this.indPaneStretches = null;
      this.allIndsHidden = false;
    } else {
      if (!this.indicators.length) return false;
      this.indPaneStretches = {};
      this.panes.slice(1).forEach((p) => (this.indPaneStretches![p.id] = p.stretch));
      this.panes.slice(1).forEach((p) => (p.stretch = 0));
      this.indicators.forEach((i) => (i.visible = false));
      this.allIndsHidden = true;
    }
    this.updateLegends();
    this.layoutPanes();
    this.invalidate();
    this.onChange?.();
    return this.allIndsHidden;
  }

  isAllIndicatorsHidden(): boolean {
    return this.allIndsHidden;
  }

  /** toggle hiding ALL drawings; they come back exactly where they were */
  setAllDrawingsHidden(): boolean {
    if (!this.drawings.length) return false;
    const hide = this.drawings.some((d) => !d.hidden);
    this.pushUndo();
    this.drawings.forEach((d) => (d.hidden = hide));
    if (hide && this.selected) this.select(null);
    this.invalidate();
    this.onChange?.();
    return hide;
  }

  areAllDrawingsHidden(): boolean {
    return this.drawings.length > 0 && this.drawings.every((d) => d.hidden);
  }

  private paneAt(y: number): Pane | null {
    for (const p of this.panes) if (y >= p.top && y < p.top + p.h + 1) return p;
    return null;
  }

  private separatorAt(y: number): number {
    for (let i = 0; i < this.panes.length - 1; i++) {
      const sy = this.panes[i].top + this.panes[i].h;
      if (Math.abs(y - sy) <= 4) return i;
    }
    return -1;
  }

  /* ================================================================ autoscale */

  private autoscale(pane: Pane, from: number, to: number) {
    let lo = Infinity;
    let hi = -Infinity;
    const take = (v: number | null | undefined) => {
      if (v === null || v === undefined || !isFinite(v)) return;
      const t = this.tf(v, pane);
      if (!isFinite(t)) return;
      if (t < lo) lo = t;
      if (t > hi) hi = t;
    };
    if (pane.id === 'main') {
      const db = this.displayBars;
      for (let i = from; i <= to; i++) {
        const b = db[i];
        if (!b) continue;
        if (this.chartType === 'line' || this.chartType === 'area') take(b.close);
        else {
          take(b.low);
          take(b.high);
        }
      }
      for (const inst of this.indicators) {
        const def = indicatorDef(inst.defId);
        if (!def?.overlay || !inst.visible) continue;
        const vals = this.indValues.get(inst.uid) ?? [];
        vals.forEach((s, k) => {
          if (inst.plotStyles?.[k]?.visible === false) return;
          for (let i = from; i <= to; i++) take(s[i]);
        });
      }
      // Alert lines and horizontal line drawings are deliberately NOT part of autoscale:
      // a line far from the current price must not stretch the axis (which crushed the
      // candles and made the lines appear to drift). Lines are still drawn whenever they
      // fall inside the visible price range.
    } else {
      const inst = this.indicators.find((i) => i.uid === pane.id);
      const vals = this.indValues.get(pane.id) ?? [];
      vals.forEach((s, k) => {
        if (inst?.plotStyles?.[k]?.visible === false) return;
        for (let i = from; i <= to; i++) take(s[i]);
      });
      inst?.levelStyles?.forEach((l) => l.visible && take(l.value));
    }
    if (!isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    if (hi === lo) {
      const d = Math.abs(hi) * 0.01 || 1;
      hi += d;
      lo -= d;
    }
    const span = hi - lo;
    const bottomMargin = pane.id === 'main' && this.showVolume ? 0.1 + this.sv('volHeight', 0.2) * 0.3 : 0.08;
    pane.max = hi + span * 0.1;
    pane.min = lo - span * bottomMargin;
  }

  /* ================================================================ render */

  private render() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.colBg;
    ctx.fillRect(0, 0, this.W, this.H);

    const last = this.bars[this.bars.length - 1];
    ctx.font = `12px ${FONT}`;
    const sample = last ? this.axisPrice(last.high * 1.1) : '00000';
    const need = Math.ceil(ctx.measureText(sample).width) + 14;
    if (Math.abs(need - this.axisW) > 2) this.axisW = Math.max(56, need);

    const [from, to] = this.visibleRange();
    for (const p of this.panes) if (p.autoScale) this.autoscale(p, from, to);

    if (this.bars.length && this.xToIndex(0) < 30 && !this.historyLoading && !this.noMoreHistory && this.onNeedHistory) {
      this.historyLoading = true;
      this.onNeedHistory(this.bars[0].time);
    }

    if (this.sv('gridVert', true)) this.drawTimeGrid(from, to);
    for (const p of this.panes) this.drawPane(p, from, to);
    this.drawAlerts();
    this.drawDrawings();
    this.drawTimeAxis(from, to);
    for (const p of this.panes) this.drawPriceAxis(p);
    this.drawCrosshair();

    ctx.fillStyle = this.theme.border;
    for (let i = 0; i < this.panes.length - 1; i++) {
      const p = this.panes[i];
      ctx.fillRect(0, p.top + p.h, this.W, 1);
    }
    ctx.fillRect(this.plotW, 0, 1, this.H);
    ctx.fillRect(0, this.H - TIME_AXIS_H, this.W, 1);
  }

  /* ---------- time grid + axis ---------- */

  private timeTicks(from: number, to: number): { i: number; label: string; major: boolean }[] {
    const ticks: { i: number; label: string; major: boolean }[] = [];
    if (!this.bars.length) return ticks;
    const minPx = 90;
    const steps = [
      60e3, 3 * 60e3, 5 * 60e3, 15 * 60e3, 30 * 60e3, 3600e3, 2 * 3600e3, 4 * 3600e3, 6 * 3600e3, 12 * 3600e3,
      864e5, 2 * 864e5, 7 * 864e5, 14 * 864e5, 30 * 864e5, 91 * 864e5, 182 * 864e5, 365 * 864e5,
    ];
    const pxPerMs = this.spacing / this.barMs;
    const step = steps.find((s) => s * pxPerMs >= minPx && s >= this.barMs) ?? 365 * 864e5;
    const key = (t: number) => {
      const d = new Date(t);
      if (step >= 365 * 864e5) return d.getFullYear();
      if (step >= 30 * 864e5) {
        const m = Math.round(step / (30 * 864e5));
        return d.getFullYear() * 12 + Math.floor(d.getMonth() / m);
      }
      if (step >= 864e5) {
        const day = Math.floor((t - d.getTimezoneOffset() * 60e3) / 864e5);
        return Math.floor(day / Math.round(step / 864e5));
      }
      return Math.floor((t - d.getTimezoneOffset() * 60e3) / step);
    };
    let prev: number | null = from > 0 ? key(this.bars[from - 1].time) : null;
    let lastX = -1e9;
    for (let i = from; i <= to; i++) {
      const t = this.bars[i].time;
      const k = key(t);
      if (prev !== null && k !== prev) {
        const x = this.indexToX(i);
        if (x - lastX >= minPx * 0.7) {
          ticks.push({ i, ...this.timeLabel(t, i > 0 ? this.bars[i - 1].time : t) });
          lastX = x;
        }
      }
      prev = k;
    }
    return ticks;
  }

  private timeLabel(t: number, prevT: number): { label: string; major: boolean } {
    const d = new Date(t);
    const p = new Date(prevT);
    if (d.getFullYear() !== p.getFullYear()) return { label: '' + d.getFullYear(), major: true };
    if (d.getMonth() !== p.getMonth()) return { label: MONTHS[d.getMonth()], major: true };
    if (d.getDate() !== p.getDate()) return { label: '' + d.getDate(), major: this.barMs < 864e5 };
    return { label: `${pad(d.getHours())}:${pad(d.getMinutes())}`, major: false };
  }

  private drawTimeGrid(from: number, to: number) {
    const ctx = this.ctx;
    ctx.fillStyle = this.colGrid;
    for (const t of this.timeTicks(from, to)) ctx.fillRect(Math.round(this.indexToX(t.i)), 0, 1, this.H - TIME_AXIS_H);
  }

  private drawTimeAxis(from: number, to: number) {
    const ctx = this.ctx;
    const y0 = this.H - TIME_AXIS_H;
    ctx.fillStyle = this.colBg;
    ctx.fillRect(0, y0, this.W, TIME_AXIS_H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.timeTicks(from, to)) {
      const x = this.indexToX(t.i);
      if (x < 20 || x > this.plotW - 20) continue;
      ctx.font = `${t.major ? '600 ' : ''}12px ${FONT}`;
      ctx.fillStyle = this.colText;
      ctx.fillText(t.label, x, y0 + TIME_AXIS_H / 2);
    }
  }

  /* ---------- panes ---------- */

  private priceTicks(pane: Pane): number[] {
    const n = Math.max(2, Math.floor(pane.h / 28));
    if (pane.id === 'main' && this.logScale) {
      const lo = Math.exp(pane.min);
      const hi = Math.exp(pane.max);
      const out: number[] = [];
      for (let i = 0; i <= n; i++) {
        const v = Math.exp(pane.min + ((pane.max - pane.min) * i) / n);
        const st = niceStep(v, 5);
        out.push(Math.round(v / st) * st);
      }
      return out.filter((v, i, a) => v >= lo && v <= hi && a.indexOf(v) === i);
    }
    const step = niceStep(pane.max - pane.min, n);
    const out: number[] = [];
    for (let v = Math.ceil(pane.min / step) * step; v <= pane.max; v += step) out.push(+v.toFixed(12));
    return out;
  }

  private drawPane(pane: Pane, from: number, to: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, this.plotW, pane.h);
    ctx.clip();

    if (this.sv('gridHorz', true)) {
      ctx.fillStyle = this.colGrid;
      for (const v of this.priceTicks(pane)) ctx.fillRect(0, Math.round(this.priceToY(v, pane)), this.plotW, 1);
    }

    if (pane.id === 'main') {
      if (this.watermarkText && this.sv('watermark', true)) {
        ctx.fillStyle = this.theme.watermark;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const fs = Math.min(96, (this.plotW / Math.max(4, this.watermarkText.length)) * 1.4);
        ctx.font = `600 ${fs}px ${FONT}`;
        ctx.fillText(this.watermarkText, this.plotW / 2, pane.top + pane.h / 2);
      }
      if (this.showVolume) this.drawVolume(pane, from, to);
      this.drawSeries(pane, from, to);
      for (const inst of this.indicators) {
        const def = indicatorDef(inst.defId);
        if (def?.overlay && inst.visible) this.drawIndicator(inst, pane, from, to);
      }
      if (this.sv('lastPriceLine', true)) this.drawLastPriceLine(pane);
    } else {
      const inst = this.indicators.find((i) => i.uid === pane.id);
      if (inst && inst.visible) this.drawIndicator(inst, pane, from, to);
    }
    ctx.restore();
  }

  private drawVolume(pane: Pane, from: number, to: number) {
    const ctx = this.ctx;
    let maxV = 0;
    for (let i = from; i <= to; i++) maxV = Math.max(maxV, this.bars[i]?.volume ?? 0);
    if (!maxV) return;
    const hMax = pane.h * this.sv('volHeight', 0.2);
    const bottom = pane.top + pane.h;
    const w = Math.max(1, this.spacing * 0.8);
    const op = this.sv('volOpacity', 0.35);
    const up = withAlpha(this.sv('volUpColor', this.colUp), op);
    const dn = withAlpha(this.sv('volDownColor', this.colDown), op);
    for (let i = from; i <= to; i++) {
      const b = this.bars[i];
      if (!b) continue;
      const hh = (b.volume / maxV) * hMax;
      ctx.fillStyle = b.close >= b.open ? up : dn;
      ctx.fillRect(Math.round(this.indexToX(i) - w / 2), bottom - hh, Math.max(1, Math.round(w)), hh);
    }
  }

  private drawSeries(pane: Pane, from: number, to: number) {
    const ctx = this.ctx;
    const bars = this.displayBars;
    const type = this.chartType;
    if (!bars.length) return;

    if (type === 'line' || type === 'area') {
      const lineCol = this.sv('lineColor', this.theme.accent);
      ctx.beginPath();
      const s = Math.max(0, from - 1);
      const e = Math.min(bars.length - 1, to + 1);
      for (let i = s; i <= e; i++) {
        const x = this.indexToX(i);
        const y = this.priceToY(bars[i].close, pane);
        i === s ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = this.sv('lineWidth', 2);
      ctx.stroke();
      if (type === 'area') {
        ctx.lineTo(this.indexToX(e), pane.top + pane.h);
        ctx.lineTo(this.indexToX(s), pane.top + pane.h);
        ctx.closePath();
        const base = this.sv('areaColor', lineCol);
        const g = ctx.createLinearGradient(0, pane.top, 0, pane.top + pane.h);
        g.addColorStop(0, withAlpha(base, 0.35));
        g.addColorStop(1, withAlpha(base, 0.02));
        ctx.fillStyle = g;
        ctx.fill();
      }
      return;
    }

    const up = this.colUp;
    const dn = this.colDown;
    const borders = this.sv('borders', true);
    const bUp = this.sv('borderUpColor', up);
    const bDn = this.sv('borderDownColor', dn);
    const wicks = this.sv('wicks', true);
    const wUp = this.sv('wickUpColor', up);
    const wDn = this.sv('wickDownColor', dn);
    const bodyW = Math.max(1, Math.floor(this.spacing * 0.7));
    const half = Math.floor(bodyW / 2);

    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (!b) continue;
      const isUp = b.close >= b.open;
      const x = Math.round(this.indexToX(i));
      const yO = this.priceToY(b.open, pane);
      const yC = this.priceToY(b.close, pane);
      const yH = Math.round(this.priceToY(b.high, pane));
      const yL = Math.round(this.priceToY(b.low, pane));

      if (type === 'bars') {
        const t = Math.max(1, Math.floor(this.spacing / 6));
        ctx.fillStyle = isUp ? up : dn;
        ctx.fillRect(x - Math.floor(t / 2), yH, t, Math.max(1, yL - yH));
        const tick = Math.max(1, half);
        ctx.fillRect(x - tick, Math.round(yO) - Math.floor(t / 2), tick, t);
        ctx.fillRect(x, Math.round(yC) - Math.floor(t / 2), tick + 1, t);
        continue;
      }

      if (wicks) {
        ctx.fillStyle = isUp ? wUp : wDn;
        ctx.fillRect(x, yH, 1, Math.max(1, yL - yH));
      }
      const top = Math.round(Math.min(yO, yC));
      const hh = Math.max(1, Math.round(Math.abs(yC - yO)));
      const hollow = type === 'hollow' && isUp;
      if (hollow) {
        ctx.fillStyle = this.colBg;
        ctx.fillRect(x - half, top, bodyW, hh);
      } else {
        ctx.fillStyle = isUp ? up : dn;
        ctx.fillRect(x - half, top, bodyW, hh);
      }
      if (borders && bodyW > 2) {
        ctx.strokeStyle = isUp ? bUp : bDn;
        ctx.lineWidth = 1;
        ctx.strokeRect(x - half + 0.5, top + 0.5, bodyW - 1, Math.max(1, hh - 1));
      }
    }
  }

  private drawLastPriceLine(pane: Pane) {
    const b = this.bars[this.bars.length - 1];
    if (!b) return;
    const ctx = this.ctx;
    const y = Math.round(this.priceToY(b.close, pane)) + 0.5;
    ctx.strokeStyle = b.close >= b.open ? this.colUp : this.colDown;
    ctx.setLineDash([1, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(this.plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private plotStyle(inst: IndicatorInstance, k: number): PlotStyle {
    return inst.plotStyles?.[k] ?? defaultPlotStyles(inst.defId)[k];
  }

  private drawIndicator(inst: IndicatorInstance, pane: Pane, from: number, to: number) {
    const def = indicatorDef(inst.defId);
    const vals = this.indValues.get(inst.uid);
    if (!def || !vals) return;
    const ctx = this.ctx;
    const levels = inst.levelStyles ?? defaultLevelStyles(inst.defId);


    // level fill
    if (inst.fillVisible !== false && def.fill?.between === 'levels' && levels.length > Math.max(def.fill.a, def.fill.b)) {
      const y1 = this.priceToY(levels[def.fill.a].value, pane);
      const y2 = this.priceToY(levels[def.fill.b].value, pane);
      ctx.fillStyle = withAlpha(inst.fillColor ?? def.fill.color, inst.fillOpacity ?? def.fill.opacity);
      ctx.fillRect(0, Math.min(y1, y2), this.plotW, Math.abs(y2 - y1));
    }

    for (const l of levels) {
      if (!l.visible) continue;
      const y = Math.round(this.priceToY(l.value, pane)) + 0.5;
      ctx.strokeStyle = l.color;
      ctx.lineWidth = l.width;
      dash(ctx, l.lineStyle);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.plotW, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // plot fill (bands)
    if (inst.fillVisible !== false && def.fill?.between === 'plots') {
      const a = vals[def.fill.a];
      const b = vals[def.fill.b];
      if (a && b) {
        ctx.beginPath();
        let started = false;
        for (let i = from; i <= to; i++) {
          if (a[i] == null) continue;
          const x = this.indexToX(i);
          const y = this.priceToY(a[i] as number, pane);
          started ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          started = true;
        }
        for (let i = to; i >= from; i--) {
          if (b[i] == null) continue;
          ctx.lineTo(this.indexToX(i), this.priceToY(b[i] as number, pane));
        }
        ctx.closePath();
        ctx.fillStyle = withAlpha(inst.fillColor ?? def.fill.color, inst.fillOpacity ?? def.fill.opacity);
        ctx.fill();
      }
    }

    def.plots.forEach((pd, k) => {
      const s = vals[k];
      if (!s) return;
      const ps = this.plotStyle(inst, k);
      if (!ps?.visible) return;

      if (ps.type === 'histogram' || ps.type === 'columns') {
        const zero = this.priceToY(0, pane);
        const w = Math.max(1, this.spacing * (ps.type === 'columns' ? 0.7 : 0.6));
        for (let i = from; i <= to; i++) {
          const v = s[i];
          if (v == null) continue;
          const y = this.priceToY(v, pane);
          ctx.fillStyle = v >= 0 ? ps.color : ps.color2 ?? ps.color;
          ctx.fillRect(this.indexToX(i) - w / 2, Math.min(y, zero), w, Math.max(1, Math.abs(zero - y)));
        }
        return;
      }

      if (ps.type === 'circles' || ps.type === 'cross') {
        ctx.strokeStyle = ps.color;
        ctx.fillStyle = ps.color;
        ctx.lineWidth = ps.width;
        for (let i = from; i <= to; i++) {
          const v = s[i];
          if (v == null) continue;
          const x = this.indexToX(i);
          const y = this.priceToY(v, pane);
          if (ps.type === 'circles') {
            ctx.beginPath();
            ctx.arc(x, y, Math.max(1, ps.width), 0, Math.PI * 2);
            ctx.fill();
          } else {
            const r = Math.max(2, ps.width + 1);
            ctx.beginPath();
            ctx.moveTo(x - r, y);
            ctx.lineTo(x + r, y);
            ctx.moveTo(x, y - r);
            ctx.lineTo(x, y + r);
            ctx.stroke();
          }
        }
        return;
      }

      // line / step / area
      ctx.beginPath();
      let started = false;
      let prevX = 0;
      let prevY = 0;
      const s0 = Math.max(0, from - 1);
      const s1 = Math.min(to + 1, s.length - 1);
      for (let i = s0; i <= s1; i++) {
        const v = s[i];
        if (v == null) {
          started = false;
          continue;
        }
        const x = this.indexToX(i);
        const y = this.priceToY(v, pane);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else if (ps.type === 'step') {
          ctx.lineTo(x, prevY);
          ctx.lineTo(x, y);
        } else ctx.lineTo(x, y);
        prevX = x;
        prevY = y;
      }
      if (ps.type === 'area' && started) {
        const bottom = pane.top + pane.h;
        ctx.save();
        ctx.lineTo(prevX, bottom);
        ctx.lineTo(this.indexToX(s0), bottom);
        ctx.closePath();
        ctx.fillStyle = withAlpha(ps.color, 0.15);
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = ps.color;
      ctx.lineWidth = ps.width;
      dash(ctx, ps.lineStyle);
      ctx.stroke();
      ctx.setLineDash([]);
    });
  }

  /* ---------- alerts ---------- */

  private drawAlerts() {
    if (!this.alerts.length) return;
    const pane = this.panes[0];
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, this.plotW, pane.h);
    ctx.clip();
    for (const a of this.alerts) {
      const y = Math.round(this.priceToY(a.price, pane)) + 0.5;
      if (y < pane.top - 5 || y > pane.top + pane.h + 5) continue;
      ctx.strokeStyle = a.active ? this.theme.accent : this.theme.textMuted;
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
      // bell marker
      ctx.fillStyle = a.active ? this.theme.accent : this.theme.textMuted;
      ctx.beginPath();
      ctx.arc(14, y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '10px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🔔', 14, y + 0.5);
    }
    ctx.restore();
  }

  private alertAt(x: number, y: number): AlertLine | null {
    if (x > this.plotW) return null;
    const pane = this.panes[0];
    for (const a of this.alerts) {
      const ay = this.priceToY(a.price, pane);
      if (Math.abs(ay - y) <= 5) return a;
    }
    return null;
  }

  /* ---------- price axis ---------- */

  private axisLabel(y: number, text: string, bg: string, fg = '#fff') {
    const ctx = this.ctx;
    const hh = 20;
    ctx.fillStyle = bg;
    roundRect(ctx, this.plotW + 1, y - hh / 2, this.axisW - 2, hh, 3);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, this.plotW + 8, y);
  }

  private drawPriceAxis(pane: Pane) {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.plotW, pane.top, this.axisW, pane.h);
    ctx.clip();
    ctx.fillStyle = this.colBg;
    ctx.fillRect(this.plotW, pane.top, this.axisW, pane.h);
    ctx.fillStyle = this.colText;
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const isMain = pane.id === 'main';
    for (const v of this.priceTicks(pane)) {
      const y = this.priceToY(v, pane);
      if (y < pane.top + 8 || y > pane.top + pane.h - 8) continue;
      ctx.fillText(isMain ? this.axisPrice(v) : formatIndicatorValue(v), this.plotW + 5, y);
    }

    if (isMain) {
      for (const a of this.alerts) {
        const y = this.priceToY(a.price, pane);
        if (y > pane.top && y < pane.top + pane.h) this.axisLabel(y, this.fmt(a.price), a.active ? this.theme.accent : this.theme.textMuted);
      }
      for (const d of this.drawings) {
        if (d.type === 'hline' || d.type === 'hray') this.axisLabel(this.priceToY(d.pts[0].p, pane), this.fmt(d.pts[0].p), d.color);
      }
      const b = this.bars[this.bars.length - 1];
      if (b) {
        const y = this.priceToY(b.close, pane);
        const col = b.close >= b.open ? this.colUp : this.colDown;
        const remain = b.time + this.barMs - Date.now();
        if (this.sv('countdown', true) && remain > 0 && this.barMs <= 864e5 * 7) {
          const hh = 34;
          ctx.fillStyle = col;
          roundRect(ctx, this.plotW + 1, y - 10, this.axisW - 2, hh, 3);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = `12px ${FONT}`;
          ctx.textAlign = 'left';
          ctx.fillText(this.fmt(b.close), this.plotW + 8, y);
          ctx.font = `11px ${FONT}`;
          ctx.fillText(formatCountdown(remain), this.plotW + 8, y + 15);
        } else this.axisLabel(y, this.fmt(b.close), col);
      }
    } else {
      const inst = this.indicators.find((i) => i.uid === pane.id);
      const vals = this.indValues.get(pane.id);
      if (inst && vals && inst.visible) {
        indicatorDef(inst.defId)!.plots.forEach((_, k) => {
          const ps = this.plotStyle(inst, k);
          if (!ps?.visible || ps.type === 'histogram' || ps.type === 'columns') return;
          const s = vals[k];
          const v = s?.[s.length - 1];
          if (v != null) this.axisLabel(this.priceToY(v, pane), formatIndicatorValue(v), ps.color);
        });
      }
    }
    if (!pane.autoScale) {
      ctx.fillStyle = this.theme.textMuted;
      ctx.font = `10px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText('A', this.W - 12, pane.top + pane.h - 10);
    }
    ctx.restore();
  }

  /* ---------- drawings + crosshair ---------- */

  private drawDrawings() {
    if (!this.drawings.length) return;
    const ctx = this.ctx;
    const pane = this.panes[0];
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, this.plotW, pane.h);
    ctx.clip();
    const c = this.coords();
    const th = { text: this.colText, bg: this.colBg, up: this.colUp, down: this.colDown, accent: this.theme.accent };
    for (const d of this.drawings) {
      if (d.hidden) continue;
      renderDrawing(ctx, d, c, th, d === this.selected, d === this.hovered, this.bars);
    }
    ctx.restore();
  }

  private drawCrosshair() {
    if (!this.mouse) return;
    const { x, y } = this.mouse;
    if (x > this.plotW || y > this.H - TIME_AXIS_H) return;
    const ctx = this.ctx;
    const idx = Math.round(this.xToIndex(x));
    const cx = Math.round(this.indexToX(idx)) + 0.5;
    ctx.strokeStyle = this.sv('crosshairColor', this.theme.crosshair);
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, this.H - TIME_AXIS_H);
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(this.plotW, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    const pane = this.paneAt(y);
    if (pane) {
      const p = this.yToPrice(y, pane);
      this.axisLabel(y, pane.id === 'main' ? this.fmt(p) : formatIndicatorValue(p), this.theme.labelBg);
    }
    const t = this.indexToTime(idx);
    const d = new Date(t);
    let txt = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${pad(d.getDate())} ${MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`;
    if (this.barMs < 864e5) txt += `  ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    ctx.font = `12px ${FONT}`;
    const w = ctx.measureText(txt).width + 16;
    const lx = Math.min(Math.max(cx - w / 2, 0), this.plotW - w);
    ctx.fillStyle = this.theme.labelBg;
    roundRect(ctx, lx, this.H - TIME_AXIS_H + 2, w, TIME_AXIS_H - 4, 3);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, lx + w / 2, this.H - TIME_AXIS_H / 2);
  }

  /* ================================================================ legends */

  private updateLegends() {
    const idx = this.crossIdx ?? this.bars.length - 1;
    for (const pane of this.panes) {
      if (pane.id === 'main') {
        const b = this.displayBars[Math.max(0, Math.min(idx, this.displayBars.length - 1))];
        let html = `<div class="lg-row lg-title"><span class="lg-sym">${esc(this.title)}</span>`;
        if (b) {
          const prev = this.displayBars[Math.max(0, idx - 1)];
          const ch = b.close - (prev?.close ?? b.open);
          const pct = prev?.close ? (ch / prev.close) * 100 : 0;
          const col = b.close >= b.open ? this.colUp : this.colDown;
          html += `<span class="lg-ohlc" style="color:${col}"><i>O</i>${this.fmt(b.open)} <i>H</i>${this.fmt(b.high)} <i>L</i>${this.fmt(b.low)} <i>C</i>${this.fmt(b.close)} ${ch >= 0 ? '+' : ''}${this.fmt(ch)} (${ch >= 0 ? '+' : ''}${pct.toFixed(2)}%)</span>`;
        }
        html += '</div>';
        if (this.showVolume && b) {
          const raw = this.bars[Math.max(0, Math.min(idx, this.bars.length - 1))];
          html += `<div class="lg-row"><span class="lg-name">Vol</span><span style="color:${raw.close >= raw.open ? this.colUp : this.colDown}">${formatVolume(raw.volume)}</span></div>`;
        }
        for (const inst of this.indicators) if (indicatorDef(inst.defId)?.overlay) html += this.indicatorLegendRow(inst, idx);
        pane.legend.innerHTML = html;
      } else {
        const inst = this.indicators.find((i) => i.uid === pane.id);
        pane.legend.innerHTML = inst ? this.indicatorLegendRow(inst, idx) : '';
      }
    }
  }

  private indicatorLegendRow(inst: IndicatorInstance, idx: number): string {
    const def = indicatorDef(inst.defId)!;
    const vals = this.indValues.get(inst.uid) ?? [];
    const params = def.params.filter((p) => p.type !== 'source').map((p) => inst.params[p.key]).join(' ');
    const values = inst.visible
      ? def.plots
          .map((_, k) => {
            const ps = this.plotStyle(inst, k);
            if (!ps?.visible) return '';
            const s = vals[k];
            const v = s?.[Math.min(idx, (s?.length ?? 1) - 1)];
            return `<span style="color:${ps.color}">${v == null ? '∅' : def.overlay ? this.fmt(v) : formatIndicatorValue(v)}</span>`;
          })
          .join(' ')
      : '';
    return `<div class="lg-row lg-ind${inst.visible ? '' : ' lg-hidden'}" data-uid="${inst.uid}">` +
      `<span class="lg-name">${def.short}${params ? ' ' + params : ''}</span>${values}` +
      `<span class="lg-btns">` +
      `<button data-act="hide" title="${inst.visible ? 'Hide' : 'Show'}">${inst.visible ? eyeIcon : eyeOffIcon}</button>` +
      `<button data-act="settings" title="Settings">${gearIcon}</button>` +
      `<button data-act="remove" title="Remove">${closeIcon}</button></span></div>`;
  }

  /* ================================================================ events */

  private pos(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private pointAt(x: number, y: number): Point {
    const pane = this.panes[0];
    let idx = this.xToIndex(x);
    let price = this.yToPrice(y, pane);
    const ri = Math.round(idx);
    if (ri >= 0 && ri <= this.lastIdx) idx = ri;
    if (this.magnet && ri >= 0 && ri <= this.lastIdx) {
      const b = this.bars[ri];
      const cands = [b.open, b.high, b.low, b.close];
      let best = cands[0];
      for (const c of cands) if (Math.abs(this.priceToY(c, pane) - y) < Math.abs(this.priceToY(best, pane) - y)) best = c;
      if (Math.abs(this.priceToY(best, pane) - y) < 30) price = best;
    }
    return { t: this.indexToTime(idx), p: price };
  }

  private drawingAt(x: number, y: number) {
    const c = this.coords();
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      if (d.hidden) continue;
      const hit = hitTest(d, c, x, y, d === this.selected, this.bars);
      if (hit) return { d, h: hit };
    }
    return null;
  }

  private zoomAt(factor: number, anchorX: number) {
    anchorX = Math.max(0, Math.min(this.plotW, anchorX));
    const idxAt = this.xToIndex(anchorX);
    const ns = Math.max(MIN_SPACING, Math.min(MAX_SPACING, this.spacing * factor));
    if (ns === this.spacing) return;
    this.pushViewUndo();
    this.spacing = ns;
    this.rightOffset = idxAt - this.lastIdx - 0.5 + (this.plotW - anchorX) / this.spacing;
    this.clampOffset();
    this.invalidate();
    this.onViewChange?.();
  }

  private clampOffset() {
    const visibleBars = this.plotW / this.spacing;
    this.rightOffset = Math.max(-(this.bars.length - 5), Math.min(visibleBars - 5, this.rightOffset));
  }

  private finishCreate(d: Drawing) {
    this.drag = null;
    this.select(d);
    this.onChange?.();
    if (!this.stayInDrawMode) {
      this.tool = 'cursor';
      this.onToolReset?.();
    }
    this.invalidate();
  }

  private updateAddBtn(x: number, y: number) {
    const pane = this.paneAt(y);
    const show = !!pane && pane.id === 'main' && x <= this.plotW && x > this.plotW - 150 && y < this.H - TIME_AXIS_H && !this.drag && this.tool === 'cursor';
    this.addBtn.classList.toggle('hidden', !show);
    if (show) {
      this.addBtn.style.top = y + 'px';
      this.addBtn.style.left = this.plotW - 22 + 'px';
      this.addBtn.dataset.y = String(y);
    }
  }

  private bindEvents() {
    const cv = this.canvas;
    cv.style.cursor = 'crosshair';
    cv.style.touchAction = 'none';

    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null;
      if (!btn) return;
      const row = btn.closest('[data-uid]') as HTMLElement | null;
      if (row) this.onIndicatorAction?.(row.dataset.uid!, btn.dataset.act as any);
    });

    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const { x, y } = this.pos(e);
      const pane = this.paneAt(y);
      const hit = x <= this.plotW ? this.drawingAt(x, y) : null;
      if (hit) this.select(hit.d);
      this.onContext?.({
        x, y, clientX: e.clientX, clientY: e.clientY,
        price: pane ? this.yToPrice(y, pane) : null,
        paneId: pane?.id ?? null,
        drawing: hit?.d ?? null,
        alert: this.alertAt(x, y),
        onAxis: x > this.plotW && y < this.H - TIME_AXIS_H,
        onTimeAxis: y > this.H - TIME_AXIS_H,
      });
    });

    cv.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const { x } = this.pos(e);
        const rawDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const delta = e.deltaMode === 1 ? rawDelta * 16 : e.deltaMode === 2 ? rawDelta * this.H : rawDelta;
        const factor = Math.exp(Math.max(-0.25, Math.min(0.25, -delta * 0.001)));
        this.zoomAt(factor, x > this.plotW ? this.plotW : x);
      },
      { passive: false },
    );

    cv.addEventListener('dblclick', (e) => {
      e.preventDefault();
      const { x, y } = this.pos(e);
      if (x > this.plotW) {
        const pane = this.paneAt(y);
        if (pane) pane.autoScale = true;
      } else if (y > this.H - TIME_AXIS_H) this.resetView();
      else {
        const pane = this.paneAt(y);
        if (pane && pane.id !== 'main') this.toggleIndicator(pane.id);
        else {
          const hit = this.drawingAt(x, y);
          if (hit && hit.d.type === 'text') {
            const t = prompt('Text', hit.d.text ?? '');
            if (t !== null) {
              this.select(hit.d);
              this.updateSelected({ text: t });
            }
          } else {
            // double-click on the candles toggles the oscillator panes
            this.togglePanesCollapsed();
          }
        }
      }
      this.invalidate();
    });

    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const { x, y } = this.pos(e);
      cv.setPointerCapture(e.pointerId);
      this.addBtn.classList.add('hidden');

      if (this.drag?.kind === 'create') {
        if (this.drag.d.type === 'channel') {
          // stage 1: first click after the baseline drag sets the opposite side
          if (this.drag.stage === 1) {
            this.drag.d.pts[2] = this.pointAt(x, y);
            this.finishCreate(this.drag.d);
          }
          return;
        }
        this.finishCreate(this.drag.d);
        return;
      }

      const sep = this.separatorAt(y);
      if (sep >= 0 && x < this.plotW) {
        this.drag = { kind: 'separator', idx: sep, y, s1: this.panes[sep].stretch, s2: this.panes[sep + 1].stretch };
        return;
      }
      if (y > this.H - TIME_AXIS_H) {
        this.drag = { kind: 'timeScale', x, spacing: this.spacing };
        return;
      }
      const pane = this.paneAt(y);
      if (!pane) return;
      if (x > this.plotW) {
        pane.autoScale = false;
        this.drag = { kind: 'priceScale', y, pane, min: pane.min, max: pane.max };
        return;
      }

      if (this.tool !== 'cursor' && pane.id === 'main') {
        const type = this.tool as DrawingType;
        const pt = this.pointAt(x, y);
        this.pushUndo();
        if (type === 'text') {
          const text = prompt('Text', '');
          if (!text) {
            this.undoStack.pop();
            return;
          }
          const d = createDrawing(type, pt, this.coords());
          d.text = text;
          this.drawings.push(d);
          this.finishCreate(d);
          return;
        }
        const d = createDrawing(type, pt, this.coords(), this.drawingStyles[type]);
        this.drawings.push(d);
        if (TOOL_POINTS[type] === 0) this.drag = { kind: 'brush', d };
        else if (TOOL_POINTS[type] === 1) this.finishCreate(d);
        else this.drag = { kind: 'create', d, x, y, moved: false, ...(type === 'channel' ? { stage: 0 } : {}) };
        this.invalidate();
        return;
      }

      if (pane.id === 'main') {
        const al = this.alertAt(x, y);
        if (al) {
          this.drag = { kind: 'alert', a: al };
          return;
        }
        const hit = this.drawingAt(x, y);
        if (hit) {
          this.select(hit.d);
          if (!hit.d.locked) {
            this.pushUndo();
            if (hit.h.part === 'anchor') this.drag = { kind: 'drawAnchor', d: hit.d, idx: hit.h.idx };
            else this.drag = { kind: 'drawBody', d: hit.d, orig: JSON.parse(JSON.stringify(hit.d)), idx: this.xToIndex(x), price: this.yToPrice(y, pane) };
          }
          this.invalidate();
          return;
        }
      }
      this.select(null);
      this.pushViewUndo();
      this.drag = { kind: 'pan', x, y, offset: this.rightOffset, pane, min: pane.min, max: pane.max };
      cv.style.cursor = 'grabbing';
      this.invalidate();
    });

    cv.addEventListener('pointermove', (e) => {
      const { x, y } = this.pos(e);
      this.mouse = { x, y };
      const idx = Math.round(this.xToIndex(x));
      const ci = x <= this.plotW ? Math.max(0, Math.min(this.lastIdx, idx)) : null;
      if (ci !== this.crossIdx) {
        this.crossIdx = ci;
        this.updateLegends();
      }
      const dr = this.drag;
      if (dr) {
        switch (dr.kind) {
          case 'pan': {
            // content follows the cursor
            this.rightOffset = dr.offset - (x - dr.x) / this.spacing;
            this.clampOffset();
            if (!dr.pane.autoScale) {
              const dv = ((y - dr.y) / dr.pane.h) * (dr.max - dr.min);
              dr.pane.min = dr.min + dv;
              dr.pane.max = dr.max + dv;
            }
            break;
          }
          case 'priceScale': {
            const f = Math.exp((y - dr.y) * 0.006);
            const mid = (dr.min + dr.max) / 2;
            const half = ((dr.max - dr.min) / 2) * f;
            dr.pane.min = mid - half;
            dr.pane.max = mid + half;
            break;
          }
          case 'timeScale': {
            const f = Math.exp((x - dr.x) * 0.006);
            const target = Math.max(MIN_SPACING, Math.min(MAX_SPACING, dr.spacing * f));
            this.zoomAt(target / this.spacing, this.plotW);
            break;
          }
          case 'separator': {
            const a = this.panes[dr.idx];
            const b = this.panes[dr.idx + 1];
            const total = a.h + b.h;
            const sumS = dr.s1 + dr.s2;
            const ha = Math.max(40, Math.min(total - 40, (dr.s1 / sumS) * total + (y - dr.y)));
            a.stretch = (ha / total) * sumS;
            b.stretch = sumS - a.stretch;
            this.layoutPanes();
            break;
          }
          case 'drawBody': {
            const pane = this.panes[0];
            moveBody(dr.d, dr.orig, Math.round(this.xToIndex(x) - dr.idx), this.yToPrice(y, pane) - dr.price, this.coords());
            break;
          }
          case 'drawAnchor':
            moveAnchor(dr.d, dr.idx, this.pointAt(x, y));
            break;
          case 'create': {
            const point = this.pointAt(x, y);
            if (dr.d.type === 'channel' && dr.stage === 1) dr.d.pts[2] = point;
            else dr.d.pts[1] = point;
            if (Math.hypot(x - dr.x, y - dr.y) > 4) dr.moved = true;
            break;
          }
          case 'brush':
            dr.d.pts.push(this.pointAt(x, y));
            break;
          case 'alert':
            dr.a.price = this.yToPrice(y, this.panes[0]);
            break;
        }
        this.invalidate();
        return;
      }

      let cursor = 'crosshair';
      if (x > this.plotW) cursor = 'ns-resize';
      else if (y > this.H - TIME_AXIS_H) cursor = 'ew-resize';
      else if (this.separatorAt(y) >= 0) cursor = 'row-resize';
      else if (this.tool === 'cursor') {
        if (this.alertAt(x, y)) cursor = 'ns-resize';
        else {
          const hit = this.drawingAt(x, y);
          const hd = hit?.d ?? null;
          if (hd !== this.hovered) this.hovered = hd;
          if (hit) cursor = hit.h.part === 'anchor' ? 'move' : 'pointer';
        }
      }
      cv.style.cursor = cursor;
      this.updateAddBtn(x, y);
      this.invalidate();
    });

    const up = (e: PointerEvent) => {
      const dr = this.drag;
      if (!dr) return;
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
      if (dr.kind === 'create') {
        if (dr.d.type === 'channel') {
          if (dr.stage === 0) {
            if (dr.moved) dr.stage = 1;
            else {
              // click without a drag: discard the zero-width channel
              this.drawings = this.drawings.filter((d) => d !== dr.d);
              this.finishCreate(dr.d);
              return;
            }
          }
          return;
        }
        if (dr.moved) this.finishCreate(dr.d);
        return;
      }
      if (dr.kind === 'brush') {
        if (dr.d.pts.length < 2) this.drawings = this.drawings.filter((d) => d !== dr.d);
        this.finishCreate(dr.d);
        return;
      }
      if (dr.kind === 'alert') this.onMoveAlert?.(dr.a.id, dr.a.price);
      if (dr.kind === 'drawBody' || dr.kind === 'drawAnchor') this.onChange?.();
      if (dr.kind === 'separator') this.onChange?.();
      if (dr.kind === 'pan') this.onViewChange?.();
      this.drag = null;
      cv.style.cursor = 'crosshair';
      this.invalidate();
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => {
      if (this.drag) return;
      this.mouse = null;
      this.crossIdx = null;
      this.hovered = null;
      this.addBtn.classList.add('hidden');
      this.updateLegends();
      this.invalidate();
    });
  }
}

/* ------------------------------------------------------------------ misc */

function formatIndicatorValue(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return formatVolume(v);
  if (a >= 1) return v.toFixed(2);
  if (a >= 0.01) return v.toFixed(4);
  return v.toFixed(6);
}

function formatCountdown(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const hh = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${pad(hh)}h`;
  if (hh > 0) return `${pad(hh)}:${pad(m)}:${pad(sec)}`;
  return `${pad(m)}:${pad(sec)}`;
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

const eyeIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M9 4C5 4 2.3 7.1 1.4 8.6a.8.8 0 0 0 0 .8C2.3 10.9 5 14 9 14s6.7-3.1 7.6-4.6a.8.8 0 0 0 0-.8C15.7 7.1 13 4 9 4Zm0 8.5A3.5 3.5 0 1 1 9 5.5a3.5 3.5 0 0 1 0 7Zm0-5.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"/></svg>';
const eyeOffIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M2.3 2.3a.7.7 0 0 1 1 0l12.4 12.4a.7.7 0 1 1-1 1l-2.1-2.1A7.9 7.9 0 0 1 9 14c-4 0-6.7-3.1-7.6-4.6a.8.8 0 0 1 0-.8 12 12 0 0 1 2.8-3.1L2.3 3.3a.7.7 0 0 1 0-1Zm4 4A3.5 3.5 0 0 0 11 11L9.9 9.9A2 2 0 0 1 8 8.1L6.3 6.3ZM9 4c4 0 6.7 3.1 7.6 4.6a.8.8 0 0 1 0 .8c-.4.6-1 1.5-1.9 2.3l-2.2-2.2a3.5 3.5 0 0 0-4-4L7 4.2C7.6 4.1 8.3 4 9 4Z"/></svg>';
const gearIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M7.6 1.5h2.8l.4 2 1.4.8 1.9-.7 1.4 2.4-1.5 1.3v1.4l1.5 1.3-1.4 2.4-1.9-.7-1.4.8-.4 2H7.6l-.4-2-1.4-.8-1.9.7-1.4-2.4L4 9.7V8.3L2.5 7l1.4-2.4 1.9.7 1.4-.8.4-2ZM9 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z"/></svg>';
const closeIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M4.3 3.3 9 8l4.7-4.7 1 1L10 9l4.7 4.7-1 1L9 10l-4.7 4.7-1-1L8 9 3.3 4.3l1-1Z"/></svg>';
