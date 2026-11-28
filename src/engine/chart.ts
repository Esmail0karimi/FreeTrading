import type { Bar, ChartType } from '../types';
import { heikinAshi, indicatorDef, type Series } from './indicators';
import {
  anchors, createDrawing, hitTest, moveAnchor, moveBody, renderDrawing, roundRect, TOOL_POINTS,
  type Coords, type Drawing, type DrawingType, type Point, type ToolId,
} from './drawings';

/* ------------------------------------------------------------------ public types */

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
  bg: '#ffffff', grid: 'rgba(240,243,250,1)', text: '#131722', textMuted: '#787b86', border: '#e0e3eb',
  crosshair: '#9598a1', up: '#089981', down: '#f23645', accent: '#2962ff', labelBg: '#131722',
  watermark: 'rgba(120,123,134,0.10)', volUp: 'rgba(8,153,129,0.30)', volDown: 'rgba(242,54,69,0.30)',
};

export interface IndicatorInstance {
  uid: string;
  defId: string;
  params: Record<string, number>;
  visible: boolean;
  colors?: string[];
}

export interface ChartState {
  drawings: Drawing[];
  indicators: IndicatorInstance[];
}

interface Pane {
  id: string; // 'main' or indicator uid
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
  | { kind: 'create'; d: Drawing; x: number; y: number; moved: boolean }
  | { kind: 'brush'; d: Drawing };

const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
const TIME_AXIS_H = 28;
const MIN_SPACING = 0.5;
const MAX_SPACING = 60;

/* ------------------------------------------------------------------ helpers */

function niceStep(range: number, target: number): number {
  const raw = range / Math.max(target, 1);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => (n < 10 ? '0' + n : '' + n);

export function formatVolume(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
  return v.toFixed(a < 10 ? 2 : 0);
}

export function priceDecimals(p: number): number {
  const a = Math.abs(p);
  if (a >= 1000) return 2;
  if (a >= 10) return 2;
  if (a >= 1) return 4;
  if (a >= 0.01) return 5;
  if (a >= 0.0001) return 7;
  return 8;
}

/* ------------------------------------------------------------------ chart */

export class Chart {
  readonly root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private W = 0;
  private H = 0;
  private axisW = 64;

  private bars: Bar[] = [];
  private displayBars: Bar[] = [];
  private barMs = 60_000;
  private chartType: ChartType = 'candles';
  private theme: ChartTheme = DARK_THEME;
  private decimals = 2;
  private watermark = '';
  private title = '';

  private spacing = 8;
  private rightOffset = 8;

  private panes: Pane[] = [];
  private indicators: IndicatorInstance[] = [];
  private indValues = new Map<string, Series[]>();
  private showVolume = true;
  private logScale = false;

  drawings: Drawing[] = [];
  private tool: ToolId = 'cursor';
  private magnet = false;
  private selected: Drawing | null = null;
  private hovered: Drawing | null = null;
  private drag: DragState | null = null;
  private stayInDrawMode = false;

  private mouse: { x: number; y: number } | null = null;
  private crossIdx: number | null = null;
  private dirty = true;
  private raf = 0;
  private historyLoading = false;
  private noMoreHistory = false;

  private undoStack: string[] = [];
  private redoStack: string[] = [];

  /* callbacks */
  onNeedHistory: ((firstTime: number) => void) | null = null;
  onChange: (() => void) | null = null;
  onToolReset: (() => void) | null = null;
  onIndicatorAction: ((uid: string, action: 'hide' | 'settings' | 'remove') => void) | null = null;
  onSelectionChange: ((d: Drawing | null) => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'chart-root';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'chart-canvas';
    this.root.appendChild(this.canvas);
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
    // countdown refresh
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

  setChartType(t: ChartType) {
    this.chartType = t;
    this.recomputeDisplay();
    this.invalidate();
  }

  setWatermark(text: string, title: string) {
    this.watermark = text;
    this.title = title;
    this.updateLegends();
    this.invalidate();
  }

  setVolumeVisible(v: boolean) {
    this.showVolume = v;
    this.invalidate();
  }
  isVolumeVisible() {
    return this.showVolume;
  }

  setLogScale(v: boolean) {
    this.logScale = v;
    this.panes[0].autoScale = true;
    this.invalidate();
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
      this.drawings = this.drawings.filter((d) => d !== (this.drag as any).d);
      this.drag = null;
    }
    this.canvas.style.cursor = 'crosshair';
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

  /** realtime update: replaces the last bar or appends a new one */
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
    this.spacing = Math.max(4, Math.min(10, (this.W - this.axisW) / 140));
    this.rightOffset = 8;
    this.panes.forEach((p) => (p.autoScale = true));
    this.invalidate();
  }

  zoom(factor: number) {
    this.zoomAt(factor, this.W - this.axisW);
  }

  scrollToRealtime() {
    this.rightOffset = 8;
    this.invalidate();
  }

  screenshot(): string {
    return this.canvas.toDataURL('image/png');
  }

  /* ---------- indicators ---------- */

  getIndicators() {
    return this.indicators;
  }

  addIndicator(defId: string, params?: Record<string, number>, record = true): IndicatorInstance | null {
    const def = indicatorDef(defId);
    if (!def) return null;
    if (record) this.pushUndo();
    const p: Record<string, number> = {};
    def.params.forEach((x) => (p[x.key] = params?.[x.key] ?? x.def));
    const inst: IndicatorInstance = { uid: 'i' + Math.random().toString(36).slice(2, 9), defId, params: p, visible: true };
    this.indicators.push(inst);
    if (!def.overlay) this.panes.push(this.makePane(inst.uid, 1));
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

  updateIndicator(uid: string, params: Record<string, number>, colors?: string[]) {
    const inst = this.indicators.find((i) => i.uid === uid);
    if (!inst) return;
    this.pushUndo();
    inst.params = { ...inst.params, ...params };
    if (colors) inst.colors = colors;
    this.computeIndicator(inst);
    this.updateLegends();
    this.invalidate();
    this.onChange?.();
  }

  toggleIndicator(uid: string) {
    const inst = this.indicators.find((i) => i.uid === uid);
    if (!inst) return;
    inst.visible = !inst.visible;
    this.updateLegends();
    this.invalidate();
    this.onChange?.();
  }

  /* ---------- drawings / state ---------- */

  getState(): ChartState {
    return { drawings: JSON.parse(JSON.stringify(this.drawings)), indicators: JSON.parse(JSON.stringify(this.indicators)) };
  }

  setState(s: ChartState, record = false) {
    if (record) this.pushUndo();
    this.drawings = (s.drawings ?? []).map((d) => ({ ...d, pts: d.pts.map((p) => ({ ...p })) }));
    // rebuild indicators + panes
    this.panes.slice(1).forEach((p) => p.legend.remove());
    this.panes = [this.panes[0]];
    this.indicators = [];
    this.indValues.clear();
    for (const i of s.indicators ?? []) {
      const def = indicatorDef(i.defId);
      if (!def) continue;
      const inst: IndicatorInstance = { ...i, params: { ...i.params } };
      this.indicators.push(inst);
      if (!def.overlay) this.panes.push(this.makePane(inst.uid, 1));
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

  updateSelected(patch: Partial<Drawing>) {
    if (!this.selected) return;
    this.pushUndo();
    Object.assign(this.selected, patch);
    this.invalidate();
    this.onChange?.();
  }

  getSelected() {
    return this.selected;
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(JSON.stringify(this.getState()));
    this.setState(JSON.parse(s));
    this.onChange?.();
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(JSON.stringify(this.getState()));
    this.setState(JSON.parse(s));
    this.onChange?.();
  }

  canUndo() {
    return this.undoStack.length > 0;
  }
  canRedo() {
    return this.redoStack.length > 0;
  }

  private pushUndo() {
    this.undoStack.push(JSON.stringify(this.getState()));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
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
    this.indValues.set(inst.uid, def.compute(this.bars, inst.params));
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
    const v = pane.min + (1 - (y - pane.top) / pane.h) * (pane.max - pane.min);
    return this.itf(v, pane);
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
      left: 0,
      top: pane.top,
      w: this.plotW,
      h: pane.h,
      formatPrice: (p) => this.fmt(p),
      barMs: this.barMs,
    };
  }

  fmt(p: number): string {
    return p.toFixed(this.decimals);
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
    const sum = this.panes.reduce((a, p) => a + p.stretch, 0);
    let y = 0;
    this.panes.forEach((p, i) => {
      const h = i === this.panes.length - 1 ? total - y : Math.round((p.stretch / sum) * total);
      p.top = y;
      p.h = Math.max(30, h - (i < this.panes.length - 1 ? 1 : 0));
      p.legend.style.top = y + 6 + 'px';
      y += h;
    });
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
        for (const s of this.indValues.get(inst.uid) ?? []) for (let i = from; i <= to; i++) take(s[i]);
      }
    } else {
      const inst = this.indicators.find((i) => i.uid === pane.id);
      const def = inst && indicatorDef(inst.defId);
      for (const s of this.indValues.get(pane.id) ?? []) for (let i = from; i <= to; i++) take(s[i]);
      def?.levels?.forEach((l) => take(l.value));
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
    const bottomMargin = pane.id === 'main' && this.showVolume ? 0.12 : 0.08;
    pane.max = hi + span * 0.1;
    pane.min = lo - span * bottomMargin;
  }

  /* ================================================================ render */

  private render() {
    const ctx = this.ctx;
    const th = this.theme;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this.W, this.H);

    // axis width depends on price labels
    const last = this.bars[this.bars.length - 1];
    ctx.font = `12px ${FONT}`;
    const sample = last ? this.fmt(last.high * 1.1) : '0000.00';
    const need = Math.ceil(ctx.measureText(sample).width) + 22;
    if (Math.abs(need - this.axisW) > 2) {
      this.axisW = Math.max(56, need);
    }

    const [from, to] = this.visibleRange();
    for (const p of this.panes) if (p.autoScale) this.autoscale(p, from, to);

    // lazy history
    if (this.bars.length && this.xToIndex(0) < 30 && !this.historyLoading && !this.noMoreHistory && this.onNeedHistory) {
      this.historyLoading = true;
      this.onNeedHistory(this.bars[0].time);
    }

    this.drawTimeGrid(from, to);
    for (const p of this.panes) this.drawPane(p, from, to);
    this.drawDrawings();
    this.drawTimeAxis(from, to);
    for (const p of this.panes) this.drawPriceAxis(p);
    this.drawCrosshair();

    // separators
    ctx.fillStyle = th.border;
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
    ctx.fillStyle = this.theme.grid;
    for (const t of this.timeTicks(from, to)) {
      const x = Math.round(this.indexToX(t.i));
      ctx.fillRect(x, 0, 1, this.H - TIME_AXIS_H);
    }
  }

  private drawTimeAxis(from: number, to: number) {
    const ctx = this.ctx;
    const y0 = this.H - TIME_AXIS_H;
    ctx.fillStyle = this.theme.bg;
    ctx.fillRect(0, y0, this.W, TIME_AXIS_H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.timeTicks(from, to)) {
      const x = this.indexToX(t.i);
      if (x < 20 || x > this.plotW - 20) continue;
      ctx.font = `${t.major ? '600 ' : ''}12px ${FONT}`;
      ctx.fillStyle = this.theme.text;
      ctx.fillText(t.label, x, y0 + TIME_AXIS_H / 2);
    }
  }

  /* ---------- panes ---------- */

  private priceTicks(pane: Pane): number[] {
    const n = Math.max(2, Math.floor(pane.h / 48));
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
    const th = this.theme;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, this.plotW, pane.h);
    ctx.clip();

    // horizontal grid
    ctx.fillStyle = th.grid;
    for (const v of this.priceTicks(pane)) {
      const y = Math.round(this.priceToY(v, pane));
      ctx.fillRect(0, y, this.plotW, 1);
    }

    if (pane.id === 'main') {
      if (this.watermark) {
        ctx.fillStyle = th.watermark;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const fs = Math.min(96, this.plotW / Math.max(4, this.watermark.length) * 1.4);
        ctx.font = `600 ${fs}px ${FONT}`;
        ctx.fillText(this.watermark, this.plotW / 2, pane.top + pane.h / 2);
      }
      if (this.showVolume) this.drawVolume(pane, from, to);
      this.drawSeries(pane, from, to);
      for (const inst of this.indicators) {
        const def = indicatorDef(inst.defId);
        if (def?.overlay && inst.visible) this.drawIndicator(inst, pane, from, to);
      }
      this.drawLastPriceLine(pane);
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
    const hMax = pane.h * 0.2;
    const bottom = pane.top + pane.h;
    const w = Math.max(1, this.spacing * 0.8);
    for (let i = from; i <= to; i++) {
      const b = this.bars[i];
      const x = this.indexToX(i);
      const h = (b.volume / maxV) * hMax;
      ctx.fillStyle = b.close >= b.open ? this.theme.volUp : this.theme.volDown;
      ctx.fillRect(Math.round(x - w / 2), bottom - h, Math.max(1, Math.round(w)), h);
    }
  }

  private drawSeries(pane: Pane, from: number, to: number) {
    const ctx = this.ctx;
    const th = this.theme;
    const bars = this.displayBars;
    const type = this.chartType;
    if (!bars.length) return;

    if (type === 'line' || type === 'area') {
      ctx.beginPath();
      const s = Math.max(0, from - 1);
      const e = Math.min(bars.length - 1, to + 1);
      for (let i = s; i <= e; i++) {
        const x = this.indexToX(i);
        const y = this.priceToY(bars[i].close, pane);
        i === s ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.strokeStyle = th.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (type === 'area') {
        ctx.lineTo(this.indexToX(e), pane.top + pane.h);
        ctx.lineTo(this.indexToX(s), pane.top + pane.h);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, pane.top, 0, pane.top + pane.h);
        g.addColorStop(0, 'rgba(41,98,255,0.35)');
        g.addColorStop(1, 'rgba(41,98,255,0.02)');
        ctx.fillStyle = g;
        ctx.fill();
      }
      return;
    }

    const bodyW = Math.max(1, Math.floor(this.spacing * 0.7));
    const half = Math.floor(bodyW / 2);
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      const up = b.close >= b.open;
      const col = up ? th.up : th.down;
      const x = Math.round(this.indexToX(i));
      const yO = this.priceToY(b.open, pane);
      const yC = this.priceToY(b.close, pane);
      const yH = Math.round(this.priceToY(b.high, pane));
      const yL = Math.round(this.priceToY(b.low, pane));
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      if (type === 'bars') {
        const t = Math.max(1, Math.floor(this.spacing / 6));
        ctx.fillRect(x - Math.floor(t / 2), yH, t, Math.max(1, yL - yH));
        const tick = Math.max(1, half);
        ctx.fillRect(x - tick, Math.round(yO) - Math.floor(t / 2), tick, t);
        ctx.fillRect(x, Math.round(yC) - Math.floor(t / 2), tick + 1, t);
        continue;
      }
      // wick
      ctx.fillRect(x, yH, 1, Math.max(1, yL - yH));
      const top = Math.round(Math.min(yO, yC));
      const h = Math.max(1, Math.round(Math.abs(yC - yO)));
      if (type === 'hollow' && up) {
        ctx.fillStyle = th.bg;
        ctx.fillRect(x - half, top, bodyW, h);
        if (bodyW > 2) {
          ctx.lineWidth = 1;
          ctx.strokeRect(x - half + 0.5, top + 0.5, bodyW - 1, Math.max(0, h - 1));
        }
      } else {
        ctx.fillRect(x - half, top, bodyW, h);
      }
    }
  }

  private drawLastPriceLine(pane: Pane) {
    const b = this.bars[this.bars.length - 1];
    if (!b) return;
    const ctx = this.ctx;
    const y = Math.round(this.priceToY(b.close, pane)) + 0.5;
    ctx.strokeStyle = b.close >= b.open ? this.theme.up : this.theme.down;
    ctx.setLineDash([1, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(this.plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private plotColor(inst: IndicatorInstance, k: number): string {
    return inst.colors?.[k] ?? indicatorDef(inst.defId)!.plots[k].color;
  }

  private drawIndicator(inst: IndicatorInstance, pane: Pane, from: number, to: number) {
    const def = indicatorDef(inst.defId);
    const vals = this.indValues.get(inst.uid);
    if (!def || !vals) return;
    const ctx = this.ctx;

    if (def.levels) {
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      for (const l of def.levels) {
        const y = Math.round(this.priceToY(l.value, pane)) + 0.5;
        ctx.strokeStyle = l.color;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(this.plotW, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (def.id === 'rsi' || def.id === 'stoch') {
        const y1 = this.priceToY(def.levels[0].value, pane);
        const y2 = this.priceToY(def.levels[1].value, pane);
        ctx.fillStyle = 'rgba(126,87,194,0.08)';
        ctx.fillRect(0, Math.min(y1, y2), this.plotW, Math.abs(y2 - y1));
      }
    }

    // band fill (Bollinger)
    const bandIdx = def.plots.map((p, k) => (p.kind === 'band' ? k : -1)).filter((k) => k >= 0);
    if (bandIdx.length === 2) {
      const [a, b] = bandIdx.map((k) => vals[k]);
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
      ctx.fillStyle = 'rgba(41,98,255,0.06)';
      ctx.fill();
    }

    def.plots.forEach((pd, k) => {
      const s = vals[k];
      const color = this.plotColor(inst, k);
      if (pd.kind === 'histogram') {
        const zero = this.priceToY(0, pane);
        const w = Math.max(1, this.spacing * 0.6);
        for (let i = from; i <= to; i++) {
          const v = s[i];
          if (v == null) continue;
          const prev = s[i - 1] ?? v;
          const rising = v >= (prev as number);
          ctx.fillStyle = v >= 0 ? (rising ? '#26a69a' : '#b2dfdb') : rising ? '#ffcdd2' : '#ff5252';
          const y = this.priceToY(v, pane);
          ctx.fillRect(this.indexToX(i) - w / 2, Math.min(y, zero), w, Math.max(1, Math.abs(zero - y)));
        }
        return;
      }
      ctx.beginPath();
      let started = false;
      for (let i = Math.max(0, from - 1); i <= Math.min(to + 1, s.length - 1); i++) {
        const v = s[i];
        if (v == null) {
          started = false;
          continue;
        }
        const x = this.indexToX(i);
        const y = this.priceToY(v, pane);
        started ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        started = true;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = pd.width ?? 1.5;
      ctx.stroke();
    });
  }

  /* ---------- price axis ---------- */

  private axisLabel(y: number, text: string, bg: string, fg = '#fff') {
    const ctx = this.ctx;
    const h = 20;
    ctx.fillStyle = bg;
    roundRect(ctx, this.plotW + 1, y - h / 2, this.axisW - 2, h, 3);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, this.plotW + 8, y);
  }

  private drawPriceAxis(pane: Pane) {
    const ctx = this.ctx;
    const th = this.theme;
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.plotW, pane.top, this.axisW, pane.h);
    ctx.clip();
    ctx.fillStyle = th.bg;
    ctx.fillRect(this.plotW, pane.top, this.axisW, pane.h);
    ctx.fillStyle = th.text;
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const isMain = pane.id === 'main';
    const dec = isMain ? this.decimals : 2;
    for (const v of this.priceTicks(pane)) {
      const y = this.priceToY(v, pane);
      if (y < pane.top + 8 || y > pane.top + pane.h - 8) continue;
      ctx.fillText(isMain ? v.toFixed(dec) : formatIndicatorValue(v), this.plotW + 8, y);
    }

    if (isMain) {
      const b = this.bars[this.bars.length - 1];
      if (b) {
        const y = this.priceToY(b.close, pane);
        const col = b.close >= b.open ? th.up : th.down;
        const remain = b.time + this.barMs - Date.now();
        if (remain > 0 && this.barMs <= 864e5 * 7) {
          const h = 34;
          ctx.fillStyle = col;
          roundRect(ctx, this.plotW + 1, y - 10, this.axisW - 2, h, 3);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.fillText(this.fmt(b.close), this.plotW + 8, y);
          ctx.font = `11px ${FONT}`;
          ctx.fillText(formatCountdown(remain), this.plotW + 8, y + 15);
        } else this.axisLabel(y, this.fmt(b.close), col);
      }
      // horizontal line drawings label
      for (const d of this.drawings) {
        if (d.type === 'hline' || d.type === 'hray') this.axisLabel(this.priceToY(d.pts[0].p, pane), this.fmt(d.pts[0].p), d.color);
      }
    } else {
      // last value labels for indicator plots
      const inst = this.indicators.find((i) => i.uid === pane.id);
      const vals = this.indValues.get(pane.id);
      if (inst && vals && inst.visible) {
        indicatorDef(inst.defId)!.plots.forEach((pd, k) => {
          if (pd.kind === 'histogram') return;
          const s = vals[k];
          const v = s[s.length - 1];
          if (v != null) this.axisLabel(this.priceToY(v, pane), formatIndicatorValue(v), this.plotColor(inst, k));
        });
      }
    }
    if (!pane.autoScale) {
      ctx.fillStyle = th.textMuted;
      ctx.font = `10px ${FONT}`;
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
    const th = { text: this.theme.text, bg: this.theme.bg, up: this.theme.up, down: this.theme.down, accent: this.theme.accent };
    for (const d of this.drawings) renderDrawing(ctx, d, c, th, d === this.selected, d === this.hovered);
    ctx.restore();
  }

  private drawCrosshair() {
    if (!this.mouse) return;
    const { x, y } = this.mouse;
    if (x > this.plotW || y > this.H - TIME_AXIS_H) return;
    const ctx = this.ctx;
    const th = this.theme;
    const idx = Math.round(this.xToIndex(x));
    const cx = Math.round(this.indexToX(idx)) + 0.5;
    ctx.strokeStyle = th.crosshair;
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
      this.axisLabel(y, pane.id === 'main' ? this.fmt(p) : formatIndicatorValue(p), th.labelBg);
    }
    // time label
    const t = this.indexToTime(idx);
    const d = new Date(t);
    let txt = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${pad(d.getDate())} ${MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`;
    if (this.barMs < 864e5) txt += `  ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    ctx.font = `12px ${FONT}`;
    const w = ctx.measureText(txt).width + 16;
    const lx = Math.min(Math.max(cx - w / 2, 0), this.plotW - w);
    ctx.fillStyle = th.labelBg;
    roundRect(ctx, lx, this.H - TIME_AXIS_H + 2, w, TIME_AXIS_H - 4, 3);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, lx + w / 2, this.H - TIME_AXIS_H / 2);
  }

  /* ================================================================ legends (DOM) */

  private updateLegends() {
    const idx = this.crossIdx ?? this.bars.length - 1;
    const th = this.theme;
    for (const pane of this.panes) {
      if (pane.id === 'main') {
        const b = this.displayBars[Math.max(0, Math.min(idx, this.displayBars.length - 1))];
        let html = `<div class="lg-row lg-title"><span class="lg-sym">${esc(this.title)}</span>`;
        if (b) {
          const prev = this.displayBars[Math.max(0, idx - 1)];
          const ch = b.close - (prev?.close ?? b.open);
          const pct = prev ? (ch / prev.close) * 100 : 0;
          const col = b.close >= b.open ? th.up : th.down;
          html += `<span class="lg-ohlc" style="color:${col}">` +
            `<i>O</i>${this.fmt(b.open)} <i>H</i>${this.fmt(b.high)} <i>L</i>${this.fmt(b.low)} <i>C</i>${this.fmt(b.close)} ` +
            `${ch >= 0 ? '+' : ''}${this.fmt(ch)} (${ch >= 0 ? '+' : ''}${pct.toFixed(2)}%)</span>`;
        }
        html += '</div>';
        if (this.showVolume && b) {
          const raw = this.bars[Math.max(0, Math.min(idx, this.bars.length - 1))];
          html += `<div class="lg-row"><span class="lg-name">Vol</span><span style="color:${raw.close >= raw.open ? th.up : th.down}">${formatVolume(raw.volume)}</span></div>`;
        }
        for (const inst of this.indicators) {
          const def = indicatorDef(inst.defId);
          if (def?.overlay) html += this.indicatorLegendRow(inst, idx);
        }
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
    const params = def.params.map((p) => inst.params[p.key]).join(' ');
    const values = inst.visible
      ? def.plots
          .map((pd, k) => {
            const v = vals[k]?.[Math.min(idx, (vals[k]?.length ?? 1) - 1)];
            return `<span style="color:${this.plotColor(inst, k)}">${v == null ? '∅' : def.overlay ? this.fmt(v) : formatIndicatorValue(v)}</span>`;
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
      const h = hitTest(d, c, x, y, d === this.selected);
      if (h) return { d, h };
    }
    return null;
  }

  private zoomAt(factor: number, anchorX: number) {
    const idxAt = this.xToIndex(anchorX);
    const ns = Math.max(MIN_SPACING, Math.min(MAX_SPACING, this.spacing * factor));
    if (ns === this.spacing) return;
    this.spacing = ns;
    // keep idxAt under anchorX
    this.rightOffset = this.lastIdx + 0.5 - idxAt - (this.plotW - anchorX) / this.spacing;
    this.clampOffset();
    this.invalidate();
  }

  private clampOffset() {
    const visibleBars = this.plotW / this.spacing;
    const maxRight = visibleBars - 5;
    const minRight = -(this.bars.length - 5);
    this.rightOffset = Math.max(minRight, Math.min(maxRight, this.rightOffset));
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

    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { x, y } = this.pos(e);
      if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
        this.zoomAt(factor, x > this.plotW ? this.plotW : x);
      } else {
        this.rightOffset -= e.deltaX / this.spacing;
        this.clampOffset();
        this.invalidate();
      }
      void y;
    }, { passive: false });

    cv.addEventListener('dblclick', (e) => {
      const { x, y } = this.pos(e);
      if (x > this.plotW) {
        const pane = this.paneAt(y);
        if (pane) pane.autoScale = true;
      } else if (y > this.H - TIME_AXIS_H) this.resetView();
      else {
        const hit = this.drawingAt(x, y);
        if (hit && hit.d.type === 'text') {
          const t = prompt('Text', hit.d.text ?? '');
          if (t !== null) {
            this.select(hit.d);
            this.updateSelected({ text: t });
          }
        }
      }
      this.invalidate();
    });

    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const { x, y } = this.pos(e);
      cv.setPointerCapture(e.pointerId);

      // second click of a click-click creation
      if (this.drag?.kind === 'create') {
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

      // drawing tools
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
        const d = createDrawing(type, pt, this.coords());
        this.drawings.push(d);
        if (TOOL_POINTS[type] === 0) {
          this.drag = { kind: 'brush', d };
        } else if (TOOL_POINTS[type] === 1) {
          this.finishCreate(d);
        } else {
          this.drag = { kind: 'create', d, x, y, moved: false };
        }
        this.invalidate();
        return;
      }

      if (pane.id === 'main') {
        const hit = this.drawingAt(x, y);
        if (hit) {
          this.select(hit.d);
          if (!hit.d.locked) {
            this.pushUndo();
            if (hit.h.part === 'anchor') this.drag = { kind: 'drawAnchor', d: hit.d, idx: hit.h.idx };
            else
              this.drag = {
                kind: 'drawBody', d: hit.d, orig: JSON.parse(JSON.stringify(hit.d)),
                idx: this.xToIndex(x), price: this.yToPrice(y, pane),
              };
          }
          this.invalidate();
          return;
        }
      }
      this.select(null);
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
            this.rightOffset = dr.offset + (x - dr.x) / this.spacing;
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
            const dy = y - dr.y;
            const ha = Math.max(40, Math.min(total - 40, (dr.s1 / sumS) * total + dy));
            a.stretch = (ha / total) * sumS;
            b.stretch = sumS - a.stretch;
            this.layoutPanes();
            break;
          }
          case 'drawBody': {
            const pane = this.panes[0];
            const dIdx = Math.round(this.xToIndex(x) - dr.idx);
            const dp = this.yToPrice(y, pane) - dr.price;
            moveBody(dr.d, dr.orig, dIdx, dp, this.coords());
            break;
          }
          case 'drawAnchor':
            moveAnchor(dr.d, dr.idx, this.pointAt(x, y));
            break;
          case 'create': {
            const pt = this.pointAt(x, y);
            dr.d.pts[dr.d.pts.length - 1] = pt;
            if (Math.hypot(x - dr.x, y - dr.y) > 4) dr.moved = true;
            break;
          }
          case 'brush':
            dr.d.pts.push(this.pointAt(x, y));
            break;
        }
        this.invalidate();
        return;
      }
      // hover feedback
      let cursor = 'crosshair';
      if (x > this.plotW) cursor = 'ns-resize';
      else if (y > this.H - TIME_AXIS_H) cursor = 'ew-resize';
      else if (this.separatorAt(y) >= 0) cursor = 'row-resize';
      else if (this.tool === 'cursor') {
        const hit = this.drawingAt(x, y);
        const hd = hit?.d ?? null;
        if (hd !== this.hovered) this.hovered = hd;
        if (hit) cursor = hit.h.part === 'anchor' ? 'move' : 'pointer';
      }
      cv.style.cursor = cursor;
      this.invalidate();
    });

    const up = (e: PointerEvent) => {
      const dr = this.drag;
      if (!dr) return;
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
      if (dr.kind === 'create') {
        if (dr.moved) this.finishCreate(dr.d);
        return; // wait for second click
      }
      if (dr.kind === 'brush') {
        if (dr.d.pts.length < 2) this.drawings = this.drawings.filter((d) => d !== dr.d);
        this.finishCreate(dr.d);
        return;
      }
      if (dr.kind === 'drawBody' || dr.kind === 'drawAnchor') this.onChange?.();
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
      this.updateLegends();
      this.invalidate();
    });
    void anchors;
  }
}

/* ------------------------------------------------------------------ misc */

function formatIndicatorValue(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return formatVolume(v);
  if (a >= 100) return v.toFixed(2);
  if (a >= 1) return v.toFixed(2);
  if (a >= 0.01) return v.toFixed(4);
  return v.toFixed(6);
}

function formatCountdown(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${pad(h)}h`;
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(sec)}`;
  return `${pad(m)}:${pad(sec)}`;
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

const eyeIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M9 4C5 4 2.3 7.1 1.4 8.6a.8.8 0 0 0 0 .8C2.3 10.9 5 14 9 14s6.7-3.1 7.6-4.6a.8.8 0 0 0 0-.8C15.7 7.1 13 4 9 4Zm0 8.5A3.5 3.5 0 1 1 9 5.5a3.5 3.5 0 0 1 0 7Zm0-5.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"/></svg>';
const eyeOffIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M2.3 2.3a.7.7 0 0 1 1 0l12.4 12.4a.7.7 0 1 1-1 1l-2.1-2.1A7.9 7.9 0 0 1 9 14c-4 0-6.7-3.1-7.6-4.6a.8.8 0 0 1 0-.8 12 12 0 0 1 2.8-3.1L2.3 3.3a.7.7 0 0 1 0-1Zm4 4A3.5 3.5 0 0 0 11 11L9.9 9.9A2 2 0 0 1 8 8.1L6.3 6.3ZM9 4c4 0 6.7 3.1 7.6 4.6a.8.8 0 0 1 0 .8c-.4.6-1 1.5-1.9 2.3l-2.2-2.2a3.5 3.5 0 0 0-4-4L7 4.2C7.6 4.1 8.3 4 9 4Z"/></svg>';
const gearIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M7.6 1.5h2.8l.4 2 1.4.8 1.9-.7 1.4 2.4-1.5 1.3v1.4l1.5 1.3-1.4 2.4-1.9-.7-1.4.8-.4 2H7.6l-.4-2-1.4-.8-1.9.7-1.4-2.4L4 9.7V8.3L2.5 7l1.4-2.4 1.9.7 1.4-.8.4-2ZM9 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z"/></svg>';
const closeIcon = '<svg viewBox="0 0 18 18" width="16" height="16"><path fill="currentColor" d="M4.3 3.3 9 8l4.7-4.7 1 1L10 9l4.7 4.7-1 1L9 10l-4.7 4.7-1-1L8 9 3.3 4.3l1-1Z"/></svg>';
