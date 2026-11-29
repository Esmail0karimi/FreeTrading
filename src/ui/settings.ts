import { DARK_THEME, LIGHT_THEME, defaultLevelStyles, defaultPlotStyles, type Chart, type ChartStyle, type IndicatorInstance, type LevelStyle, type PlotStyle } from '../engine/chart';
import { indicatorDef, SOURCES, type LineStyle, type ParamValue, type PlotType } from '../engine/indicators';
import { checkRow, colorRow, h, numberRow, openModal, selectRow } from './dom';

/* ================================================================ chart settings */

const STYLE_PRESETS: Record<string, ChartStyle> = {
  Default: {},
  Classic: { upColor: '#26a69a', downColor: '#ef5350' },
  Mono: { upColor: '#d1d4dc', downColor: '#5d606b', borderUpColor: '#d1d4dc', borderDownColor: '#5d606b', wickUpColor: '#d1d4dc', wickDownColor: '#5d606b' },
  Ocean: { bg: '#0b1426', gridColor: 'rgba(40,62,100,0.5)', upColor: '#00bcd4', downColor: '#ff7043' },
  Midnight: { bg: '#000000', gridColor: 'rgba(40,40,40,0.8)', upColor: '#00e676', downColor: '#ff1744' },
  Paper: { bg: '#fbf8f1', gridColor: 'rgba(200,190,170,0.4)', textColor: '#3e3a33', upColor: '#2e7d32', downColor: '#c62828' },
};

export function openChartSettings(chart: Chart, isDark: boolean, tab: 'symbol' | 'canvas' | 'scales' = 'symbol') {
  const base = isDark ? DARK_THEME : LIGHT_THEME;
  const s: ChartStyle = chart.getStyle();
  const live = (patch: ChartStyle) => {
    Object.assign(s, patch);
    chart.setStyle(patch, false);
  };
  const orig = chart.getStyle();
  const v = <K extends keyof ChartStyle>(k: K, fb: NonNullable<ChartStyle[K]>) => (s[k] ?? fb) as NonNullable<ChartStyle[K]>;

  const tabs = h('div', { class: 'tabs' });
  const content = h('div', { class: 'tab-content form' });
  const sections: Record<string, () => HTMLElement[]> = {
    symbol: () => [
      h('div', { class: 'form-section' }, 'Candles'),
      colorRow('Body up', v('upColor', base.up), (c) => live({ upColor: c })),
      colorRow('Body down', v('downColor', base.down), (c) => live({ downColor: c })),
      checkRow('Borders', v('borders', true), (b) => live({ borders: b })),
      colorRow('Border up', v('borderUpColor', v('upColor', base.up)), (c) => live({ borderUpColor: c })),
      colorRow('Border down', v('borderDownColor', v('downColor', base.down)), (c) => live({ borderDownColor: c })),
      checkRow('Wicks', v('wicks', true), (b) => live({ wicks: b })),
      colorRow('Wick up', v('wickUpColor', v('upColor', base.up)), (c) => live({ wickUpColor: c })),
      colorRow('Wick down', v('wickDownColor', v('downColor', base.down)), (c) => live({ wickDownColor: c })),
      h('div', { class: 'form-section' }, 'Line / Area'),
      colorRow('Line color', v('lineColor', base.accent), (c) => live({ lineColor: c })),
      numberRow('Line width', v('lineWidth', 2), (n) => live({ lineWidth: Math.max(1, Math.min(6, n)) }), { min: 1, max: 6 }),
      colorRow('Area fill', v('areaColor', v('lineColor', base.accent)), (c) => live({ areaColor: c })),
      h('div', { class: 'form-section' }, 'Volume'),
      colorRow('Volume up', v('volUpColor', v('upColor', base.up)), (c) => live({ volUpColor: c })),
      colorRow('Volume down', v('volDownColor', v('downColor', base.down)), (c) => live({ volDownColor: c })),
      numberRow('Volume opacity %', Math.round(v('volOpacity', 0.35) * 100), (n) => live({ volOpacity: Math.max(5, Math.min(100, n)) / 100 }), { min: 5, max: 100 }),
      numberRow('Volume height %', Math.round(v('volHeight', 0.2) * 100), (n) => live({ volHeight: Math.max(5, Math.min(60, n)) / 100 }), { min: 5, max: 60 }),
    ],
    canvas: () => {
      const presets = h('div', { class: 'presets' });
      for (const [name, p] of Object.entries(STYLE_PRESETS)) {
        presets.append(h('button', { class: 'chip', onclick: () => {
          chart.setStyle({ ...Object.fromEntries(Object.keys(s).map((k) => [k, undefined])), ...p }, false);
          Object.keys(s).forEach((k) => delete (s as any)[k]);
          Object.assign(s, p);
          render('canvas');
        } }, name));
      }
      return [
        h('div', { class: 'form-section' }, 'Presets'),
        presets,
        h('div', { class: 'form-section' }, 'Background'),
        colorRow('Background', v('bg', base.bg), (c) => live({ bg: c })),
        colorRow('Text', v('textColor', base.text), (c) => live({ textColor: c })),
        h('div', { class: 'form-section' }, 'Grid'),
        checkRow('Vertical grid lines', v('gridVert', true), (b) => live({ gridVert: b })),
        checkRow('Horizontal grid lines', v('gridHorz', true), (b) => live({ gridHorz: b })),
        colorRow('Grid color', toHex(v('gridColor', base.grid)), (c) => live({ gridColor: c })),
        h('div', { class: 'form-section' }, 'Crosshair'),
        colorRow('Crosshair', toHex(v('crosshairColor', base.crosshair)), (c) => live({ crosshairColor: c })),
        h('div', { class: 'form-section' }, 'Elements'),
        checkRow('Symbol watermark', v('watermark', true), (b) => live({ watermark: b })),
      ];
    },
    scales: () => [
      h('div', { class: 'form-section' }, 'Price scale'),
      checkRow('Last price line', v('lastPriceLine', true), (b) => live({ lastPriceLine: b })),
      checkRow('Countdown to bar close', v('countdown', true), (b) => live({ countdown: b })),
      checkRow('Logarithmic scale', chart.isLogScale(), (b) => chart.setLogScale(b)),
      checkRow('Show volume', chart.isVolumeVisible(), (b) => chart.setVolumeVisible(b)),
    ],
  };
  const tabNames: Record<string, string> = { symbol: 'Symbol', canvas: 'Canvas', scales: 'Scales' };
  const render = (t: string) => {
    tabs.innerHTML = '';
    for (const k of Object.keys(sections)) tabs.append(h('button', { class: 'tab' + (k === t ? ' active' : ''), onclick: () => render(k) }, tabNames[k]));
    content.innerHTML = '';
    content.append(...sections[t]());
  };
  render(tab);

  let committed = false;
  const footer = h('div', { class: 'modal-foot' },
    h('button', { class: 'btn', onclick: () => { chart.resetStyle(); Object.keys(s).forEach((k) => delete (s as any)[k]); render('symbol'); } }, 'Reset to defaults'),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
    h('button', { class: 'btn primary', onclick: () => { committed = true; chart.setStyle({ ...orig }, false); chart.setStyle({ ...s }, true); m.close(); } }, 'Ok'),
  );
  const m = openModal('Chart settings', h('div', { class: 'settings-wrap' }, tabs, content), {
    width: 460, footer,
    onClose: () => {
      if (!committed) {
        // revert preview
        const clear = Object.fromEntries(Object.keys(s).map((k) => [k, undefined])) as ChartStyle;
        chart.setStyle({ ...clear, ...orig }, false);
      }
    },
  });
}

function toHex(c: string): string {
  if (c.startsWith('#')) return c.slice(0, 7);
  const m = c.match(/\d+(\.\d+)?/g);
  if (!m) return '#888888';
  return '#' + m.slice(0, 3).map((x) => (+x).toString(16).padStart(2, '0')).join('');
}

/* ================================================================ indicator settings */

const PLOT_TYPES: PlotType[] = ['line', 'step', 'area', 'histogram', 'columns', 'circles', 'cross'];
const LINE_STYLES: LineStyle[] = ['solid', 'dashed', 'dotted'];

export function openIndicatorSettings(chart: Chart, uid: string) {
  const inst = chart.getIndicators().find((i) => i.uid === uid);
  const def = inst && indicatorDef(inst.defId);
  if (!inst || !def) return;

  const params: Record<string, ParamValue> = { ...inst.params };
  const plots: PlotStyle[] = (inst.plotStyles ?? defaultPlotStyles(inst.defId)).map((p) => ({ ...p }));
  const levels: LevelStyle[] = (inst.levelStyles ?? defaultLevelStyles(inst.defId)).map((l) => ({ ...l }));
  let fillColor = inst.fillColor ?? def.fill?.color ?? '#2962ff';
  let fillOpacity = inst.fillOpacity ?? def.fill?.opacity ?? 0.1;
  let fillVisible = inst.fillVisible ?? true;
  const original: Partial<IndicatorInstance> = JSON.parse(JSON.stringify({ params: inst.params, plotStyles: plots, levelStyles: levels, fillColor, fillOpacity, fillVisible }));

  const preview = () => {
    Object.assign(inst, { params: { ...params }, plotStyles: plots.map((p) => ({ ...p })), levelStyles: levels.map((l) => ({ ...l })), fillColor, fillOpacity, fillVisible });
    chart.refreshIndicator(uid);
  };

  const tabs = h('div', { class: 'tabs' });
  const content = h('div', { class: 'tab-content form' });

  const inputsTab = () => {
    const out: HTMLElement[] = [];
    if (!def.params.length) out.push(h('div', { class: 'ind-hint' }, 'This indicator has no inputs.'));
    for (const p of def.params) {
      if (p.type === 'source') {
        out.push(selectRow(p.label, String(params[p.key] ?? p.def), SOURCES, (val) => { params[p.key] = val; preview(); }));
      } else {
        out.push(numberRow(p.label, Number(params[p.key] ?? p.def), (val) => {
          let x = val;
          if (p.min !== undefined) x = Math.max(p.min, x);
          if (p.max !== undefined) x = Math.min(p.max, x);
          params[p.key] = x;
          preview();
        }, { min: p.min, max: p.max, step: p.step }));
      }
    }
    return out;
  };

  const styleTab = () => {
    const out: HTMLElement[] = [];
    def.plots.forEach((pd, k) => {
      const ps = plots[k];
      const head = h('div', { class: 'style-plot' });
      const vis = h('input', { type: 'checkbox', onchange: () => { ps.visible = vis.checked; preview(); } }) as HTMLInputElement;
      vis.checked = ps.visible;
      const col = h('input', { type: 'color', value: ps.color, oninput: () => { ps.color = col.value; preview(); } }) as HTMLInputElement;
      const col2 = ps.color2 !== undefined || pd.kind === 'histogram'
        ? (h('input', { type: 'color', value: ps.color2 ?? ps.color, title: 'Negative color', oninput: () => { ps.color2 = (col2 as HTMLInputElement).value; preview(); } }) as HTMLInputElement)
        : null;
      const width = h('select', { onchange: () => { ps.width = +width.value; preview(); } }, ...[1, 1.5, 2, 3, 4].map((w) => h('option', { value: w }, `${w}px`))) as HTMLSelectElement;
      width.value = String(ps.width);
      const type = h('select', { onchange: () => { ps.type = type.value as PlotType; preview(); } }, ...PLOT_TYPES.map((t) => h('option', { value: t }, cap(t)))) as HTMLSelectElement;
      type.value = ps.type;
      const ls = h('select', { onchange: () => { ps.lineStyle = ls.value as LineStyle; preview(); } }, ...LINE_STYLES.map((t) => h('option', { value: t }, cap(t)))) as HTMLSelectElement;
      ls.value = ps.lineStyle;
      head.append(h('label', { class: 'sp-name' }, vis, pd.name), h('div', { class: 'sp-ctrls' }, col, col2, width, type, ls));
      out.push(head);
    });
    if (def.fill) {
      out.push(h('div', { class: 'form-section' }, 'Background fill'));
      out.push(checkRow('Show background fill', fillVisible, (v) => { fillVisible = v; preview(); }));
      out.push(colorRow('Fill color', fillColor, (c) => { fillColor = c; preview(); }));
      out.push(numberRow('Fill opacity %', Math.round(fillOpacity * 100), (n) => { fillOpacity = Math.max(0, Math.min(100, n)) / 100; preview(); }, { min: 0, max: 100 }));
    }
    if (levels.length) {
      out.push(h('div', { class: 'form-section' }, 'Levels'));
      levels.forEach((l) => {
        const vis = h('input', { type: 'checkbox', onchange: () => { l.visible = vis.checked; preview(); } }) as HTMLInputElement;
        vis.checked = l.visible;
        const val = h('input', { type: 'number', value: String(l.value), step: 'any', class: 'lvl-val', oninput: () => { const x = parseFloat(val.value); if (!isNaN(x)) { l.value = x; preview(); } } }) as HTMLInputElement;
        const col = h('input', { type: 'color', value: l.color, oninput: () => { l.color = col.value; preview(); } }) as HTMLInputElement;
        const ls = h('select', { onchange: () => { l.lineStyle = ls.value as LineStyle; preview(); } }, ...LINE_STYLES.map((t) => h('option', { value: t }, cap(t)))) as HTMLSelectElement;
        ls.value = l.lineStyle;
        out.push(h('div', { class: 'style-plot' }, h('label', { class: 'sp-name' }, vis, val), h('div', { class: 'sp-ctrls' }, col, ls)));
      });
    }
    return out;
  };

  const visibilityTab = () => [
    checkRow('Visible', inst.visible, (b) => chart.updateIndicator(uid, { visible: b })),
    h('div', { class: 'ind-hint' }, 'Tip: hover the indicator name on the chart to quickly hide, configure or remove it.'),
  ];

  const sections: Record<string, () => HTMLElement[]> = { Inputs: inputsTab, Style: styleTab, Visibility: visibilityTab };
  const render = (t: string) => {
    tabs.innerHTML = '';
    for (const k of Object.keys(sections)) tabs.append(h('button', { class: 'tab' + (k === t ? ' active' : ''), onclick: () => render(k) }, k));
    content.innerHTML = '';
    content.append(...sections[t]());
  };
  render(def.params.length ? 'Inputs' : 'Style');

  let committed = false;
  const footer = h('div', { class: 'modal-foot' },
    h('button', { class: 'btn', onclick: () => {
      def.params.forEach((p) => (params[p.key] = p.def));
      plots.splice(0, plots.length, ...defaultPlotStyles(inst.defId));
      levels.splice(0, levels.length, ...defaultLevelStyles(inst.defId));
      fillColor = def.fill?.color ?? fillColor;
      fillOpacity = def.fill?.opacity ?? fillOpacity;
      preview();
      render('Inputs');
    } }, 'Defaults'),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
    h('button', { class: 'btn primary', onclick: () => {
      committed = true;
      const final = { params: { ...params }, plotStyles: plots.map((p) => ({ ...p })), levelStyles: levels.map((l) => ({ ...l })), fillColor, fillOpacity, fillVisible };
      Object.assign(inst, original);
      chart.updateIndicator(uid, final);
      m.close();
    } }, 'Ok'),
  );
  const m = openModal(def.name, h('div', { class: 'settings-wrap' }, tabs, content), {
    width: 520, footer,
    onClose: () => {
      if (!committed) {
        Object.assign(inst, JSON.parse(JSON.stringify(original)));
        chart.refreshIndicator(uid);
      }
    },
  });
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
