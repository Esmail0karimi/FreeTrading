/** Drawing tools: model, rendering and hit-testing. Coordinates are converted through the Coords bridge. */

import type { Bar } from '../types';

export type DrawingType =
  | 'trend' | 'ray' | 'extended' | 'arrow' | 'hline' | 'hray' | 'vline' | 'cross'
  | 'rect' | 'fib' | 'channel' | 'brush' | 'text' | 'long' | 'short' | 'measure' | 'vrp';

export type ToolId = 'cursor' | DrawingType;

export interface Point {
  t: number; // time (ms)
  p: number; // price
}

export interface Drawing {
  id: string;
  type: DrawingType;
  pts: Point[];
  color: string;
  width: number;
  text?: string;
  locked?: boolean;
  fill?: boolean;
  hidden?: boolean;
}

export interface DrawingStyle {
  color: string;
  width: number;
  fill?: boolean;
}

export interface Coords {
  timeToX(t: number): number;
  priceToY(p: number): number;
  xToTime(x: number): number;
  yToPrice(y: number): number;
  timeToIndex(t: number): number;
  indexToTime(i: number): number;
  left: number;
  top: number;
  w: number;
  h: number;
  formatPrice(p: number): string;
  barMs: number;
}

export interface DrawTheme {
  text: string;
  bg: string;
  up: string;
  down: string;
  accent: string;
}

/** number of clicks/points needed to create a drawing; 1 = single click; 0 = freehand */
export const TOOL_POINTS: Record<DrawingType, number> = {
  trend: 2, ray: 2, extended: 2, arrow: 2, hline: 1, hray: 1, vline: 1, cross: 1,
  rect: 2, fib: 2, channel: 3, brush: 0, text: 1, long: 1, short: 1, measure: 2, vrp: 2,
};

export const TOOL_NAMES: Record<ToolId, string> = {
  cursor: 'Cross', trend: 'Trend Line', ray: 'Ray', extended: 'Extended Line', arrow: 'Arrow',
  hline: 'Horizontal Line', hray: 'Horizontal Ray', vline: 'Vertical Line', cross: 'Cross Line',
  rect: 'Rectangle', fib: 'Fib Retracement', channel: 'Parallel Channel', brush: 'Brush', text: 'Text',
  long: 'Long Position', short: 'Short Position', measure: 'Measure', vrp: 'Fixed Range Volume Profile',
};

export const FIB_LEVELS: { v: number; color: string }[] = [
  { v: 0, color: '#787b86' },
  { v: 0.236, color: '#f23645' },
  { v: 0.382, color: '#ff9800' },
  { v: 0.5, color: '#4caf50' },
  { v: 0.618, color: '#089981' },
  { v: 0.786, color: '#00bcd4' },
  { v: 1, color: '#787b86' },
  { v: 1.618, color: '#2962ff' },
];

export function defaultColor(type: DrawingType): string {
  switch (type) {
    case 'fib': return '#787b86';
    case 'rect': return '#9c27b0';
    case 'text': return '#2962ff';
    case 'brush': return '#f23645';
    case 'vrp': return '#00bcd4';
    default: return '#2962ff';
  }
}

/** Price range + volume bins for a fixed-range volume profile over bars[i0..i1]. */
export function vrpProfile(bars: Bar[], i0: number, i1: number): { pmin: number; pmax: number; vol: number[]; maxV: number; poc: number } | null {
  i0 = Math.max(0, Math.min(bars.length - 1, i0));
  i1 = Math.max(0, Math.min(bars.length - 1, i1));
  if (i1 < i0) [i0, i1] = [i1, i0];
  let pmin = Infinity, pmax = -Infinity;
  for (let i = i0; i <= i1; i++) {
    if (bars[i].low < pmin) pmin = bars[i].low;
    if (bars[i].high > pmax) pmax = bars[i].high;
  }
  if (!isFinite(pmin) || pmax <= pmin) return null;
  const bins = 48;
  const vol = new Array<number>(bins).fill(0);
  for (let i = i0; i <= i1; i++) {
    const b = bars[i];
    const v = b.volume ?? 0;
    if (!v) continue;
    const lo = (b.low - pmin) / (pmax - pmin);
    const hi = (b.high - pmin) / (pmax - pmin);
    const b0 = Math.max(0, Math.min(bins - 1, Math.floor(lo * bins)));
    const b1 = Math.max(b0, Math.min(bins - 1, Math.floor(hi * bins)));
    const span = b1 - b0 + 1;
    for (let k = b0; k <= b1; k++) vol[k] += v / span;
  }
  let maxV = 0, poc = 0;
  for (let k = 0; k < bins; k++) if (vol[k] > maxV) { maxV = vol[k]; poc = k; }
  return { pmin, pmax, vol, maxV, poc };
}

let idSeq = 0;
export function newId(): string {
  return Date.now().toString(36) + (idSeq++).toString(36) + Math.random().toString(36).slice(2, 6);
}

/* ------------------------------------------------------------------ geometry helpers */

function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function extend(x1: number, y1: number, x2: number, y2: number, both: boolean): [number, number, number, number] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const k = 20000 / len;
  return [both ? x1 - dx * k : x1, both ? y1 - dy * k : y1, x2 + dx * k, y2 + dy * k];
}

function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string, fg = '#fff', align: CanvasTextAlign = 'center') {
  ctx.font = '12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
  const lines = text.split('\n');
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12;
  const h = lines.length * 16 + 6;
  let bx = x - w / 2;
  if (align === 'left') bx = x;
  if (align === 'right') bx = x - w;
  ctx.fillStyle = bg;
  roundRect(ctx, bx, y - h / 2, w, h, 4);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, bx + w / 2, y - h / 2 + 3 + 8 + i * 16));
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fmtDuration(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60 ? (m % 60) + 'm' : ''}`.trim();
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24 ? (h % 24) + 'h' : ''}`.trim();
}

/* ------------------------------------------------------------------ anchors */

export function anchors(d: Drawing, c: Coords): { x: number; y: number }[] {
  const P = d.pts.map((p) => ({ x: c.timeToX(p.t), y: c.priceToY(p.p) }));
  switch (d.type) {
    case 'hline':
      return [{ x: c.left + c.w / 2, y: P[0].y }];
    case 'vline':
      return [{ x: P[0].x, y: c.top + c.h / 2 }];
    case 'brush':
      return P.length ? [P[0], P[P.length - 1]] : [];
    case 'long':
    case 'short': {
      const [e, tg, st] = P;
      return [e, { x: e.x, y: tg.y }, { x: e.x, y: st.y }, { x: tg.x, y: e.y }];
    }
    case 'rect': {
      const [a, b] = P;
      return [a, b, { x: a.x, y: b.y }, { x: b.x, y: a.y }];
    }
    default:
      return P;
  }
}

/** Apply anchor drag. `pt` is the new point under the cursor. */
export function moveAnchor(d: Drawing, idx: number, pt: Point) {
  switch (d.type) {
    case 'brush':
      return;
    case 'long':
    case 'short':
      if (idx === 0) d.pts[0] = { ...pt };
      else if (idx === 1) d.pts[1].p = pt.p;
      else if (idx === 2) d.pts[2].p = pt.p;
      else if (idx === 3) {
        d.pts[1].t = pt.t;
        d.pts[2].t = pt.t;
      }
      return;
    case 'channel': {
      d.pts[idx] = { ...pt };
      return;
    }
    case 'rect':
      if (idx < 2) d.pts[idx] = { ...pt };
      else if (idx === 2) {
        d.pts[0].t = pt.t;
        d.pts[1].p = pt.p;
      } else {
        d.pts[1].t = pt.t;
        d.pts[0].p = pt.p;
      }
      return;
    default:
      d.pts[idx] = { ...pt };
  }
}

/** Move the whole drawing by deltas in bar-index and price space, relative to the original copy. */
export function moveBody(d: Drawing, orig: Drawing, dIdx: number, dPrice: number, c: Coords) {
  d.pts = orig.pts.map((p) => ({
    t: d.type === 'hline' ? p.t : c.indexToTime(c.timeToIndex(p.t) + dIdx),
    p: d.type === 'vline' || d.type === 'vrp' ? p.p : p.p + dPrice,
  }));
}

/* ------------------------------------------------------------------ hit test */

export type Hit = { part: 'body' } | { part: 'anchor'; idx: number };

export function hitTest(d: Drawing, c: Coords, x: number, y: number, selected: boolean, bars?: Bar[]): Hit | null {
  const tol = 6;
  if (selected) {
    const an = anchors(d, c);
    for (let i = 0; i < an.length; i++) if (Math.hypot(an[i].x - x, an[i].y - y) <= 7) return { part: 'anchor', idx: i };
  }
  const P = d.pts.map((p) => ({ x: c.timeToX(p.t), y: c.priceToY(p.p) }));
  const right = c.left + c.w;
  switch (d.type) {
    case 'vrp': {
      const prof = bars ? vrpProfile(bars, c.timeToIndex(d.pts[0].t), c.timeToIndex(d.pts[1].t)) : null;
      const x1 = Math.min(P[0].x, P[1].x) - tol, x2 = Math.max(P[0].x, P[1].x) + tol;
      if (prof) {
        const y1 = c.priceToY(prof.pmax) - tol, y2 = c.priceToY(prof.pmin) + tol;
        return x >= x1 && x <= x2 && y >= y1 && y <= y2 ? { part: 'body' } : null;
      }
      const y1 = Math.min(P[0].y, P[1].y) - tol, y2 = Math.max(P[0].y, P[1].y) + tol;
      return x >= x1 && x <= x2 && y >= y1 && y <= y2 ? { part: 'body' } : null;
    }
    case 'trend':
    case 'arrow':
      return distToSeg(x, y, P[0].x, P[0].y, P[1].x, P[1].y) <= tol ? { part: 'body' } : null;
    case 'ray':
    case 'extended': {
      const [a, b, e, f] = extend(P[0].x, P[0].y, P[1].x, P[1].y, d.type === 'extended');
      return distToSeg(x, y, a, b, e, f) <= tol ? { part: 'body' } : null;
    }
    case 'hline':
      return Math.abs(y - P[0].y) <= tol ? { part: 'body' } : null;
    case 'hray':
      return Math.abs(y - P[0].y) <= tol && x >= P[0].x - tol ? { part: 'body' } : null;
    case 'vline':
      return Math.abs(x - P[0].x) <= tol ? { part: 'body' } : null;
    case 'cross':
      return Math.abs(x - P[0].x) <= tol || Math.abs(y - P[0].y) <= tol ? { part: 'body' } : null;
    case 'rect':
    case 'measure': {
      const x1 = Math.min(P[0].x, P[1].x) - tol, x2 = Math.max(P[0].x, P[1].x) + tol;
      const y1 = Math.min(P[0].y, P[1].y) - tol, y2 = Math.max(P[0].y, P[1].y) + tol;
      return x >= x1 && x <= x2 && y >= y1 && y <= y2 ? { part: 'body' } : null;
    }
    case 'fib': {
      const x1 = Math.min(P[0].x, P[1].x);
      if (distToSeg(x, y, P[0].x, P[0].y, P[1].x, P[1].y) <= tol) return { part: 'body' };
      for (const l of FIB_LEVELS) {
        const ly = c.priceToY(d.pts[1].p + (d.pts[0].p - d.pts[1].p) * l.v);
        if (Math.abs(y - ly) <= tol && x >= x1 - tol && x <= right) return { part: 'body' };
      }
      return null;
    }
    case 'channel': {
      const [a, b, c0] = P;
      const dx = c0.x - b.x, dy = c0.y - b.y;
      return distToSeg(x, y, a.x, a.y, b.x, b.y) <= tol ||
        distToSeg(x, y, a.x + dx, a.y + dy, b.x + dx, b.y + dy) <= tol ||
        distToSeg(x, y, b.x, b.y, c0.x, c0.y) <= tol ? { part: 'body' } : null;
    }
    case 'brush':
      for (let i = 1; i < P.length; i++) if (distToSeg(x, y, P[i - 1].x, P[i - 1].y, P[i].x, P[i].y) <= tol) return { part: 'body' };
      return null;
    case 'text': {
      const w = Math.max(20, (d.text ?? '').length * 8);
      return x >= P[0].x - 4 && x <= P[0].x + w + 4 && y >= P[0].y - 20 && y <= P[0].y + 6 ? { part: 'body' } : null;
    }
    case 'long':
    case 'short': {
      const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x);
      const ys = [P[0].y, P[1].y, P[2].y];
      return x >= x1 && x <= x2 && y >= Math.min(...ys) && y <= Math.max(...ys) ? { part: 'body' } : null;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ render */

export function renderDrawing(ctx: CanvasRenderingContext2D, d: Drawing, c: Coords, th: DrawTheme, selected: boolean, hovered: boolean, bars?: Bar[]) {
  const P = d.pts.map((p) => ({ x: c.timeToX(p.t), y: c.priceToY(p.p) }));
  if (!P.length) return;
  const right = c.left + c.w;
  ctx.save();
  ctx.lineWidth = d.width;
  ctx.strokeStyle = d.color;
  ctx.fillStyle = d.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };

  switch (d.type) {
    case 'trend':
      line(P[0].x, P[0].y, P[1].x, P[1].y);
      break;
    case 'arrow': {
      line(P[0].x, P[0].y, P[1].x, P[1].y);
      const ang = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x);
      const s = 8 + d.width * 2;
      ctx.beginPath();
      ctx.moveTo(P[1].x, P[1].y);
      ctx.lineTo(P[1].x - s * Math.cos(ang - 0.45), P[1].y - s * Math.sin(ang - 0.45));
      ctx.lineTo(P[1].x - s * Math.cos(ang + 0.45), P[1].y - s * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'ray':
    case 'extended': {
      const [a, b, e, f] = extend(P[0].x, P[0].y, P[1].x, P[1].y, d.type === 'extended');
      line(a, b, e, f);
      break;
    }
    case 'hline':
      line(c.left, P[0].y, right, P[0].y);
      label(ctx, c.formatPrice(d.pts[0].p), right - 40, P[0].y - 12, d.color);
      break;
    case 'hray':
      line(P[0].x, P[0].y, right, P[0].y);
      break;
    case 'vline':
      line(P[0].x, c.top, P[0].x, c.top + c.h);
      break;
    case 'cross':
      line(c.left, P[0].y, right, P[0].y);
      line(P[0].x, c.top, P[0].x, c.top + c.h);
      break;
    case 'rect': {
      const x = Math.min(P[0].x, P[1].x), y = Math.min(P[0].y, P[1].y);
      const w = Math.abs(P[1].x - P[0].x), h = Math.abs(P[1].y - P[0].y);
      if (d.fill !== false) {
        ctx.fillStyle = hexA(d.color, 0.18);
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeRect(x, y, w, h);
      break;
    }
    case 'fib': {
      const x1 = Math.min(P[0].x, P[1].x);
      const range = d.pts[0].p - d.pts[1].p;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = hexA(th.text, 0.5);
      line(P[0].x, P[0].y, P[1].x, P[1].y);
      ctx.setLineDash([]);
      let prevY: number | null = null;
      FIB_LEVELS.forEach((l) => {
        const price = d.pts[1].p + range * l.v;
        const y = c.priceToY(price);
        if (prevY !== null && d.fill !== false) {
          ctx.fillStyle = hexA(l.color, 0.12);
          ctx.fillRect(x1, Math.min(prevY, y), right - x1, Math.abs(y - prevY));
        }
        prevY = y;
        ctx.strokeStyle = l.color;
        ctx.lineWidth = d.width;
        line(x1, y, right, y);
        ctx.font = '11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif';
        ctx.fillStyle = l.color;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${l.v} (${c.formatPrice(price)})`, x1 - 4, y + 5);
      });
      break;
    }
    case 'channel': {
      const [a, b, edge] = P;
      const dx = edge.x - b.x, dy = edge.y - b.y;
      if (d.fill !== false) {
        ctx.fillStyle = hexA(d.color, 0.12);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(b.x + dx, b.y + dy);
        ctx.lineTo(a.x + dx, a.y + dy);
        ctx.closePath();
        ctx.fill();
      }
      line(a.x, a.y, b.x, b.y);
      line(a.x + dx, a.y + dy, b.x + dx, b.y + dy);
      line(b.x, b.y, edge.x, edge.y);
      break;
    }
    case 'brush':
      ctx.beginPath();
      P.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      break;
    case 'text':
      ctx.font = `${12 + d.width * 2}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(d.text || 'Text', P[0].x, P[0].y);
      break;
    case 'measure': {
      const up = d.pts[1].p >= d.pts[0].p;
      const col = up ? th.accent : th.down;
      const x = Math.min(P[0].x, P[1].x), y = Math.min(P[0].y, P[1].y);
      const w = Math.abs(P[1].x - P[0].x), h = Math.abs(P[1].y - P[0].y);
      ctx.fillStyle = hexA(col, 0.18);
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      line(x + w / 2, P[0].y, x + w / 2, P[1].y);
      line(P[0].x, y + h / 2, P[1].x, y + h / 2);
      const dp = d.pts[1].p - d.pts[0].p;
      const pct = (dp / d.pts[0].p) * 100;
      const bars = Math.round(c.timeToIndex(d.pts[1].t) - c.timeToIndex(d.pts[0].t));
      const txt = `${c.formatPrice(dp)} (${pct.toFixed(2)}%)\n${bars} bars, ${fmtDuration(d.pts[1].t - d.pts[0].t)}`;
      label(ctx, txt, x + w / 2, up ? y - 26 : y + h + 26, col);
      break;
    }
    case 'vrp': {
      const prof = bars ? vrpProfile(bars, c.timeToIndex(d.pts[0].t), c.timeToIndex(d.pts[1].t)) : null;
      if (prof) {
        const x0 = Math.min(P[0].x, P[1].x), x1 = Math.max(P[0].x, P[1].x);
        const yTop = c.priceToY(prof.pmax), yBot = c.priceToY(prof.pmin);
        const bins = prof.vol.length;
        const binH = (yBot - yTop) / bins;
        ctx.strokeStyle = hexA(d.color, 0.6);
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        line(x0, yTop, x0, yBot);
        line(x1, yTop, x1, yBot);
        ctx.setLineDash([]);
        const maxBar = Math.max(30, Math.min(170, Math.max(40, c.left + c.w - x1) * 0.35));
        ctx.fillStyle = hexA(d.color, d.fill === false ? 0.25 : 0.5);
        for (let k = 0; k < bins; k++) {
          if (!prof.vol[k]) continue;
          ctx.fillRect(x1 + 2, yTop + k * binH + 0.5, (prof.vol[k] / prof.maxV) * maxBar, Math.max(1, binH - 1));
        }
        const pocY = yTop + prof.poc * binH + binH / 2;
        ctx.strokeStyle = d.color;
        ctx.lineWidth = d.width + 1;
        line(x1, pocY, x1 + maxBar + 2, pocY);
        const pocPrice = prof.pmax - ((prof.poc + 0.5) / bins) * (prof.pmax - prof.pmin);
        label(ctx, `POC ${c.formatPrice(pocPrice)}`, x1 + maxBar / 2 + 2, pocY - 11, hexA(d.color, 0.9), th.bg);
      }
      break;
    }
    case 'long':
    case 'short': {
      const [e, tg, st] = P;
      const x1 = Math.min(e.x, tg.x), w = Math.abs(tg.x - e.x);
      ctx.fillStyle = hexA(th.up, 0.2);
      ctx.fillRect(x1, Math.min(e.y, tg.y), w, Math.abs(tg.y - e.y));
      ctx.fillStyle = hexA(th.down, 0.2);
      ctx.fillRect(x1, Math.min(e.y, st.y), w, Math.abs(st.y - e.y));
      ctx.strokeStyle = hexA(th.text, 0.6);
      ctx.lineWidth = 1;
      line(x1, e.y, x1 + w, e.y);
      const entry = d.pts[0].p, target = d.pts[1].p, stop = d.pts[2].p;
      const reward = Math.abs(target - entry), risk = Math.abs(entry - stop);
      const rr = risk ? (reward / risk).toFixed(2) : '∞';
      const tpPct = ((target - entry) / entry) * 100;
      const slPct = ((stop - entry) / entry) * 100;
      label(ctx, `Target: ${c.formatPrice(target)} (${tpPct.toFixed(2)}%)`, x1 + w / 2, tg.y + (tg.y < e.y ? -12 : 12), th.up);
      label(ctx, `Stop: ${c.formatPrice(stop)} (${slPct.toFixed(2)}%)`, x1 + w / 2, st.y + (st.y > e.y ? 12 : -12), th.down);
      label(ctx, `${d.type === 'long' ? 'Long' : 'Short'} · R:R ${rr}`, x1 + w / 2, e.y, hexA(th.text, 0.75), th.bg);
      break;
    }
  }

  if (selected || hovered) {
    const an = anchors(d, c);
    for (const a of an) {
      ctx.beginPath();
      ctx.arc(a.x, a.y, selected ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = th.bg;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = th.accent;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Create the initial drawing for a tool at a point. */
export function createDrawing(type: DrawingType, pt: Point, c: Coords, style?: Partial<DrawingStyle>): Drawing {
  const base: Drawing = {
    id: newId(), type, pts: [], color: style?.color ?? defaultColor(type), width: style?.width ?? (type === 'brush' ? 2 : 1),
    fill: style?.fill ?? type !== 'fib',
  };
  if (type === 'long' || type === 'short') {
    const span = (c.yToPrice(c.top) - c.yToPrice(c.top + c.h)) || pt.p * 0.02;
    const dir = type === 'long' ? 1 : -1;
    const end = c.indexToTime(c.timeToIndex(pt.t) + 25);
    base.pts = [{ ...pt }, { t: end, p: pt.p + dir * span * 0.12 }, { t: end, p: pt.p - dir * span * 0.06 }];
    return base;
  }
  if (type === 'text') base.width = 1;
  const n = TOOL_POINTS[type];
  base.pts = n === 3 ? [{ ...pt }, { ...pt }, { ...pt }] : n === 2 ? [{ ...pt }, { ...pt }] : [{ ...pt }];
  return base;
}
