/* Agent tab — multi-market momentum scanner (Dow theory + price action).
   Stage 1: live prices keep the watchlist and the open signals up to date.
   Stage 2: after each 15-minute candle closes, every symbol of the switched-on exchanges is re-analysed on CLOSED candles only
   (1D trend/levels -> 4H structure/zones -> 1H trigger -> 15M confirmation). The rules live in engine.ts.
   Ported from arcus-alert qfex (agenttab.tsx, React) to vanilla TypeScript + the DOM helper. */
import { FA_NAME, TF_SEC } from "../data/agent";
import type { Bi } from "../data/agent";
import { ACTIVE, DEF_CFG, STRATS, analyzeSymbol, closedRows, trendTxt } from "../data/engine";
import type { Candles, Cfg, Sig2, StratId, SymInfo } from "../data/engine";
import { getLang, setLang } from "../data/lang";
import type { AgSym } from "../data/agentfeed";
import type { QCandle } from "../data/qy";
import { speak, VoiceControl } from "./voice";
import { ZonesPanel } from "./zonespanel";
import { h } from "./dom";

export type SetupLines = { base: string; tf: string; side: "long" | "short"; sid: string; entry: number; stop: number; t: number[]; labels?: string[]; sig?: { strats: { name: Bi; basis: Bi }[]; why: Bi[]; grade: string; score: number; rr: number | null; closed: string } };
export type AgentTabProps = {
  priceOf?: (symbol: string) => number | undefined;
  syms: AgSym[];
  mySyms?: string[];
  extra?: { ready: Sig2[]; watch: Sig2[] };
  fetchCandles: (symbol: string, tf: string, signal: AbortSignal) => Promise<QCandle[]>;
  onOpenChart: (symbol: string, tf: string, setup: SetupLines | null) => void;
  makeAnalysis?: (host: HTMLElement) => () => void;
};
type Hist = { scalp?: boolean; key: string; symbol: string; base: string; side: "long" | "short"; strat: StratId; tf: string; entry: number; stop: number; tp: number; rr: number; score: number; time: number; candleTime: number; st: "open" | "win" | "loss" | "exp"; r: number; auto?: boolean };
type Toast = { id: number; text: string; side?: "long" | "short" };
type View = "ready" | "watch" | "long" | "short" | "zones" | "market" | "history" | "settings" | "analysis";
const jget = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
const jset = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
const sendNotification = (title: string, body: string, tag: string) => {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const opt: any = { body, tag, requireInteraction: true, renotify: true };
    const fall = () => {
      try {
        new Notification(title, opt);
      } catch {}
    };
    if ("serviceWorker" in navigator) navigator.serviceWorker.getRegistration().then((r) => (r ? r.showNotification(title, opt) : fall())).catch(fall);
    else fall();
  } catch {}
};
const fmt = (v: number) => (v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(3) : v.toPrecision(4));
const keyOf = (s: Sig2) => [s.symbol, s.strat, s.side, s.tf, s.candleTime].join("|");
const clampRisk = (v: number) => (Number.isFinite(v) ? Math.max(0.1, Math.min(5, v)) : 1);
const TFS: ("1d" | "4h" | "1h" | "15m")[] = ["1d", "4h", "1h", "15m"];
const SVGNS = "http://www.w3.org/2000/svg";
const svgEl = (tag: string, attrs: Record<string, string> = {}): SVGElement => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

function Ladder(s: Sig2, live: number): SVGElement {
  const vals = [s.stop, s.entry, s.tp, live];
  const lo = Math.min(...vals), hi = Math.max(...vals), W = 300, H = 46, x = (v: number) => 8 + ((v - lo) / (hi - lo || 1)) * (W - 16);
  const Lg = s.side === "long";
  const svg = svgEl("svg", { class: "sx-lad", viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });
  svg.append(
    svgEl("rect", { x: String(Math.min(x(s.stop), x(s.entry))), y: "16", width: String(Math.abs(x(s.entry) - x(s.stop))), height: "10", rx: "3", fill: "rgba(255,92,92,.28)" }),
    svgEl("rect", { x: String(Math.min(x(s.entry), x(s.tp))), y: "16", width: String(Math.abs(x(s.tp) - x(s.entry))), height: "10", rx: "3", fill: "rgba(61,220,151,.28)" }),
  );
  ([[s.stop, "#ff5c5c", "SL"], [s.entry, "#00dcd2", "E"], [s.tp, "#3ddc97", "TP"]] as [number, string, string][]).forEach(([v, c, t]) => {
    const g = svgEl("g");
    const tx = svgEl("text", { x: String(x(v)), y: "8", textAnchor: "middle", fontSize: "9", fontWeight: "700", fill: c });
    tx.textContent = t;
    g.append(svgEl("line", { x1: String(x(v)), x2: String(x(v)), y1: "10", y2: "32", stroke: c, strokeWidth: "2" }), tx);
    svg.append(g);
  });
  svg.append(svgEl("path", { d: `M${x(live)} 44 l-5 -8 h10 z`, fill: "#fff" }));
  const lt = svgEl("text", { x: String(x(live)), y: String(H - 1), textAnchor: "middle", fontSize: "8", fill: "#9fb5cf", style: "display: none" });
  lt.textContent = Lg ? "▲" : "▼";
  svg.append(lt);
  return svg;
}

export function AgentTab(p: AgentTabProps): { el: HTMLElement; dispose: () => void } {
  /* ---------- language ---------- */
  let fa = getLang() === "fa";
  const T = (en: string, f: string) => (fa ? f : en);
  const L = (x: Bi) => (fa ? x.fa : x.en);
  const L2 = (id: StratId, f: boolean) => (f ? STRATS[id].name.fa : STRATS[id].name.en);

  /* ---------- state ---------- */
  let on = jget("arcus.ag3.on", false);
  let cfg: Cfg = (() => {
    const st = jget<Partial<Cfg> & { ver?: number }>("arcus.ag3.cfg", {});
    const keep = st.ver === 2;
    return { ...DEF_CFG, ...(keep ? st : {}), on: { ...DEF_CFG.on, ...(keep ? st.on || {} : {}) }, minRR: 2, minScore: 70 };
  })();
  let acct = jget("arcus.ag3.acct", 1000);
  let riskPct = jget("arcus.ag3.risk", 1);
  let soundOn = jget("arcus.ag3.sound", true);
  let notifOn = jget("arcus.ag3.notif", true);
  let scalp = jget("arcus.ag3.scalp", false);
  let scope: "mine" | "all" = jget("arcus.ag3.scope", "mine");
  let rrScalp = jget("arcus.ag3.rrs", 1);
  let view: View = "ready";
  let readyAll = jget<Sig2[]>("arcus.ag3.ready", []);
  let watchAll = jget<Sig2[]>("arcus.ag3.watch", []);
  let infos: SymInfo[] = [];
  let meta: { at: number; n: number; ms: number; failed: number } | null = jget("arcus.ag3.meta", null);
  let hist: Hist[] = jget("arcus.ag3.hist", []);
  let prog: { done: number; total: number } | null = null;
  let toasts: Toast[] = [];
  let openId: string | null = null;
  let now = Date.now();
  let perm: string = "Notification" in window ? Notification.permission : "unsupported";
  let msg = "";
  let autoJ = jget("arcus.ag3.autoj", true);

  /* ---------- refs / caches ---------- */
  const cache = new Map<string, { rows: QCandle[] | null; until: number }>();
  let busy = false;
  let ctl: AbortController | null = null;
  let lastKey = jget("arcus.ag3.lastKey", 0);
  let lastExtra: { ready: Sig2[]; watch: Sig2[] } | undefined;
  let zonesPanel: { el: HTMLElement; dispose: () => void } | null = null;
  let zonesPane: HTMLElement | null = null;
  let analysisHost: HTMLElement | null = null;
  let analysisUnmount: (() => void) | null = null;
  let settingsPane: HTMLElement | null = null;
  let settingsSig = "";
  let voiceCleanup: (() => void) | null = null;

  const root = h("div", { class: "sg sx", dir: fa ? "rtl" : "ltr" });

  /* ---------- persistence + setters ---------- */
  function setOn(v: boolean) { on = v; jset("arcus.ag3.on", v); stage2(); render(); }
  function setCfgState(c: Cfg) { cfg = c; jset("arcus.ag3.cfg", { ...cfg, ver: 2 }); render(); }
  function setAcct(v: number) { acct = v; jset("arcus.ag3.acct", v); render(); }
  function setRiskPct(v: number) { riskPct = v; jset("arcus.ag3.risk", v); render(); }
  function setSoundOn(v: boolean) { soundOn = v; jset("arcus.ag3.sound", v); render(); }
  function setNotifOn(v: boolean) { notifOn = v; jset("arcus.ag3.notif", v); render(); }
  function setScalp(v: boolean) { scalp = v; jset("arcus.ag3.scalp", v); jset("arcus.ag3.scope", scope); jset("arcus.ag3.rrs", rrScalp); stage2(); render(); }
  function setScope(v: "mine" | "all") { scope = v; jset("arcus.ag3.scalp", scalp); jset("arcus.ag3.scope", v); jset("arcus.ag3.rrs", rrScalp); render(); }
  function setRrScalp(v: number) { rrScalp = v; jset("arcus.ag3.scalp", scalp); jset("arcus.ag3.scope", scope); jset("arcus.ag3.rrs", v); render(); }
  function setAutoJ(v: boolean) { autoJ = v; jset("arcus.ag3.autoj", v); render(); }

  /* ---------- candle cache ---------- */
  async function getRows(sym: string, tf: string, sig: AbortSignal): Promise<QCandle[] | null> {
    const k = sym + "|" + tf, t = Date.now(), hit = cache.get(k);
    if (hit && hit.until > t) return hit.rows;
    const sec = TF_SEC[tf];
    try {
      const rows = await p.fetchCandles(sym, tf, sig);
      const until = (Math.floor(t / 1000 / sec) + 1) * sec * 1000 + 3000;
      cache.set(k, { rows, until });
      return rows;
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      cache.set(k, { rows: null, until: t + 60000 });
      return null;
    }
  }

  /* ---------- toasts / progress ---------- */
  function pushToasts(add: Toast[]) { toasts = toasts.concat(add).slice(-6); render(); }
  function setProgV(v: { done: number; total: number } | null) { prog = v; render(); }

  /* ---------- derived lists ---------- */
  const ready = () => readyAll.filter((x) => !!x.scalp === scalp).concat(scalp ? [] : p.extra?.ready || []);
  const watch = () => watchAll.filter((x) => !!x.scalp === scalp).concat(scalp ? [] : p.extra?.watch || []);
  function liveOf(s: Sig2): number {
    const lp = p.priceOf?.(s.symbol);
    return lp && lp > 0 && Math.abs(lp - s.entry) / s.entry < 0.2 ? lp : s.price;
  }
  function alive(s: Sig2): boolean {
    const lp = liveOf(s), Lg = s.side === "long";
    return !(Lg ? lp <= s.stop || lp >= s.tp : lp >= s.stop || lp <= s.tp);
  }
  const readyLive = () => ready().filter(alive);
  const longs = () => readyLive().filter((x) => x.side === "long");
  const shorts = () => readyLive().filter((x) => x.side === "short");
  const sizeOf = (s: Sig2) => {
    const risk$ = (acct * Math.min(5, riskPct)) / 100, qty = risk$ / Math.max(1e-12, Math.abs(s.entry - s.stop));
    return { risk$, qty, notional: qty * s.entry };
  };

  /* ---------- journal ---------- */
  const inJ = (x: Sig2) => hist.some((hh) => hh.key === keyOf(x));
  function addJ(x: Sig2) {
    if (x.status2 || inJ(x)) return;
    hist = hist.concat({ key: keyOf(x), symbol: x.symbol, base: x.base, side: x.side, strat: x.strat, tf: x.tf, entry: x.entry, stop: x.stop, tp: x.tp, rr: x.rr, score: x.score, time: x.time, candleTime: x.candleTime, st: "open", r: 0, scalp: !!x.scalp }).slice(-300);
    jset("arcus.ag3.hist", hist);
    render();
  }
  function delJ(k: string) {
    hist = hist.filter((hh) => hh.key !== k);
    jset("arcus.ag3.hist", hist);
    render();
  }
  async function askPerm() {
    if (!("Notification" in window)) { perm = "unsupported"; render(); return; }
    perm = await Notification.requestPermission();
    render();
  }
  function openChart(s: Sig2) {
    const sec = TF_SEC[s.tf] || 3600;
    const setup: SetupLines = {
      base: s.base, tf: s.tf, side: s.side, sid: "sig", entry: s.entry, stop: s.stop, t: [s.tp], labels: ["TP"],
      sig: { strats: [{ name: STRATS[s.strat].name, basis: STRATS[s.strat].basis }], why: s.why, grade: String(s.score), score: s.score, rr: s.rr, closed: new Date((s.candleTime + sec) * 1000).toLocaleTimeString() },
    };
    p.onOpenChart(s.symbol, s.tf, setup);
    msg = "";
    render();
  }

  /* ---------- Stage 2 schedule: once after every 15-minute candle close ---------- */
  function stage2() {
    if (!on || scalp || !p.syms.length || busy) return;
    const t = Date.now(), lastClose = Math.floor(t / 1000 / 900) * 900 * 1000;
    if (lastKey !== lastClose && (t - lastClose >= 8000 || lastKey === 0)) {
      lastKey = lastClose;
      jset("arcus.ag3.lastKey", lastKey);
      runScan();
    }
  }

  /* ---------- the scan ---------- */
  async function runScan() {
    if (busy) return;
    const sc = scalp;
    let list = p.syms;
    if (sc && scope === "mine" && p.mySyms && p.mySyms.length) {
      const mine = new Set(p.mySyms);
      list = list.filter((x) => mine.has(x.symbol));
    }
    if (!list.length) return;
    busy = true;
    const c = (ctl = new AbortController());
    const t0 = Date.now();
    const cf: Cfg = { ...cfg, scalp: sc, minRRScalp: rrScalp };
    const TR = sc ? ["1h", "15m", "5m", "1m"] : ["1d", "4h", "1h", "15m"];
    const allSigs: Sig2[] = [], allInfo: SymInfo[] = [];
    let i = 0, done = 0, failed = 0;
    const open: Hist[] = hist.map((hh) => ({ ...hh }));
    setProgV({ done: 0, total: list.length });
    const worker = async () => {
      while (!c.signal.aborted) {
        const k = i++;
        if (k >= list.length) return;
        const s = list[k];
        try {
          const [d1, h4, h1] = await Promise.all([getRows(s.symbol, TR[0], c.signal), getRows(s.symbol, TR[1], c.signal), getRows(s.symbol, TR[2], c.signal)]);
          const data: Candles = {};
          if (d1) data["1d"] = d1;
          if (h4) data["4h"] = h4;
          if (h1) data["1h"] = h1;
          let r = analyzeSymbol(s, data, Date.now(), cf);
          if (r.sigs.length || r.info.need15) {
            const m15 = await getRows(s.symbol, TR[3], c.signal);
            if (m15) {
              data["15m"] = m15;
              r = analyzeSymbol(s, data, Date.now(), cf);
            }
          }
          if (!d1 || !h4 || !h1) failed++;
          allInfo.push(r.info);
          allSigs.push(...r.sigs);
          // resolve outcomes of signals already in the history with the freshly closed 1H candles
          if (h1) {
            for (const e of open) {
              if (e.st !== "open" || e.symbol !== s.symbol || !!e.scalp !== sc) continue;
              const sec = TF_SEC[e.tf] || 3600, R = Math.abs(e.entry - e.stop) || 1, dir = e.side === "long" ? 1 : -1;
              let q = 0;
              for (const cd of closedRows(h1, TR[2], Date.now())) {
                if (cd.time < e.candleTime + sec) continue;
                q++;
                const sh = dir > 0 ? cd.low <= e.stop : cd.high >= e.stop, th = dir > 0 ? cd.high >= e.tp : cd.low <= e.tp;
                if (sh) { e.st = "loss"; e.r = -1; break; }
                if (th) { e.st = "win"; e.r = e.rr; break; }
                if (q >= 48) { e.st = "exp"; e.r = Math.max(-1, Math.min(e.rr, ((cd.close - e.entry) / R) * dir)); break; }
              }
            }
          }
        } catch (e: any) {
          if (e?.name === "AbortError") return;
          failed++;
        }
        done++;
        if (done % 4 === 0 || done === list.length) setProgV({ done, total: list.length });
      }
    };
    try {
      await Promise.all(Array.from({ length: 8 }, worker));
    } finally {
      busy = false;
      setProgV(null);
    }
    if (c.signal.aborted) return;
    const rd0 = allSigs.filter((x) => x.status === "ready");
    const wt = allSigs.filter((x) => x.status === "watch").sort((a, b) => b.score - a.score);
    // A READY signal is a state, not a one-candle event: keep earlier ones (up to 6h) until the stop or target is hit,
    // unless this scan produced the same setup again (as ready or watch).
    const seenNow = new Set(allSigs.map((x) => x.symbol + "|" + x.strat + "|" + x.side));
    const nowMs = Date.now();
    const kept = readyAll
      .filter((x) => !!x.scalp === sc && !seenNow.has(x.symbol + "|" + x.strat + "|" + x.side) && nowMs - x.time < 6 * 3600 * 1000)
      .filter((x) => {
        const lp = p.priceOf?.(x.symbol);
        if (!lp || !(lp > 0) || Math.abs(lp - x.entry) / x.entry > 0.2) return true;
        return x.side === "long" ? lp > x.stop && lp < x.tp : lp < x.stop && lp > x.tp;
      })
      .map((x) => ({ ...x, kept: true }));
    const rd = rd0.concat(kept).sort((a, b) => b.score - a.score);
    // the other mode keeps its own results untouched
    const readyOut = readyAll.filter((x) => !!x.scalp !== sc).concat(rd.slice(0, 120));
    const watchOut = watchAll.filter((x) => !!x.scalp !== sc).concat(wt.slice(0, 120));
    readyAll = readyOut;
    watchAll = watchOut;
    infos = allInfo;
    const mt = { at: Date.now(), n: list.length, ms: Date.now() - t0, failed };
    meta = mt;
    jset("arcus.ag3.ready", readyOut);
    jset("arcus.ag3.watch", watchOut);
    jset("arcus.ag3.meta", mt);
    // new READY signals (never seen before) -> history + alerts. The same candle never alerts twice.
    const seen = new Set<string>(jget<string[]>("arcus.ag3.seen", []));
    const fresh = rd.filter((x) => !seen.has(keyOf(x)));
    fresh.forEach((x) => seen.add(keyOf(x)));
    jset("arcus.ag3.seen", Array.from(seen).slice(-600));
    // READY signals go into the journal automatically (switchable in Settings) so their outcome is tracked; watch items never do
    if (autoJ) {
      const have = new Set(open.map((hh) => hh.key));
      for (const x of rd) if (!have.has(keyOf(x))) open.push({ key: keyOf(x), symbol: x.symbol, base: x.base, side: x.side, strat: x.strat, tf: x.tf, entry: x.entry, stop: x.stop, tp: x.tp, rr: x.rr, score: x.score, time: x.time, candleTime: x.candleTime, st: "open", r: 0, auto: true, scalp: sc });
    }
    hist = open.slice(-300);
    jset("arcus.ag3.hist", hist);
    if (fresh.length) {
      const f = fa;
      const nm = (x: Sig2) => (f ? FA_NAME[x.base] || x.base : x.base);
      const line = fresh.slice(0, 4).map((x) => `${nm(x)} ${x.side === "long" ? (f ? "خرید" : "LONG") : f ? "فروش" : "SHORT"} (${x.score})`).join(" · ");
      pushToasts(fresh.slice(0, 4).map((x, q) => ({ id: Date.now() + q, text: `${nm(x)} ${x.side === "long" ? "LONG" : "SHORT"} · ${L2(x.strat, f)} · ${x.score}/100 · R:R ${x.rr.toFixed(1)}`, side: x.side })));
      // READY alarm is unconditional: sound + notification every time, whatever the switches say
      speak("agent", { en: `${fresh.length} new ready ${fresh.length === 1 ? "signal" : "signals"}.`, fa: `${fresh.length} سیگنال آماده‌ی معامله‌ی جدید.` }, true);
      sendNotification(f ? "✅ سیگنال آماده‌ی معامله" : "✅ Ready to trade", line, "ag3-" + Date.now());
    }
    // WATCHLIST alarm: one alarm per scan when new coins entered the watchlist (stable key, no candle time => no repeats)
    {
      const rdKeys = new Set(rd.map((x) => x.symbol + "|" + x.strat + "|" + x.side));
      const wk = (x: Sig2) => [x.symbol, x.strat, x.side, x.tf].join("|");
      const sw = new Set<string>(jget<string[]>("arcus.ag3.seenw", []));
      const freshW = wt.filter((x) => !sw.has(wk(x)) && !rdKeys.has(x.symbol + "|" + x.strat + "|" + x.side));
      wt.forEach((x) => sw.add(wk(x)));
      jset("arcus.ag3.seenw", Array.from(sw).slice(-1500));
      const names = Array.from(new Set(freshW.map((x) => x.base)));
      if (freshW.length && !fresh.length) {
        const f = fa;
        const n = names.length;
        const list2 = names.slice(0, 6).map((b) => (f ? FA_NAME[b] || b : b)).join("، ");
        pushToasts([{ id: Date.now() + 99, text: f ? `👁 ${n} ارز وارد واچ‌لیست شد: ${list2}` : `👁 ${n} coins entered the watchlist: ${list2}` }]);
        speak("agent", { en: `${n} ${n === 1 ? "coin is" : "coins are"} in the watchlist.`, fa: `${n} ارز در واچ‌لیست قرار گرفت.` }, true);
        sendNotification(f ? "👁 واچ‌لیست" : "👁 Watchlist", f ? `${n} ارز در واچ‌لیست: ${list2}` : `${n} coins in watchlist: ${list2}`, "ag3w-" + Date.now());
      }
    }
  }

  /* ---------- signals that arrive from the Analysis tab's auto-scan (Momentum Burst / Analysis Pro):
     same alarms as the Agent's own (sound + notification + toast), once per new signal ---------- */
  function handleExtra() {
    const ex = p.extra;
    if (!ex) return;
    lastExtra = ex;
    const sr = new Set<string>(jget<string[]>("arcus.ag3.xseen", [])), sw = new Set<string>(jget<string[]>("arcus.ag3.xseenw", []));
    const fr = ex.ready.filter((x) => !sr.has(keyOf(x))), fw = ex.watch.filter((x) => !sw.has([x.symbol, x.strat].join("|")) && !ex.ready.some((r) => r.symbol === x.symbol && r.strat === x.strat));
    ex.ready.forEach((x) => sr.add(keyOf(x)));
    ex.watch.forEach((x) => sw.add([x.symbol, x.strat].join("|")));
    jset("arcus.ag3.xseen", Array.from(sr).slice(-400));
    jset("arcus.ag3.xseenw", Array.from(sw).slice(-800));
    const f = fa, tg = (x: Sig2) => (x.tag ? (f ? x.tag.fa : x.tag.en) : "");
    if (fr.length) {
      const line = fr.slice(0, 4).map((x) => `${x.base} (${tg(x)})`).join(" · ");
      pushToasts(fr.slice(0, 4).map((x, q) => ({ id: Date.now() + 200 + q, text: `${x.base} LONG · ${tg(x)} · ${x.score}/100 · R:R ${x.rr.toFixed(1)}`, side: x.side })));
      speak("agent", { en: `${fr.length} new ready ${fr.length === 1 ? "signal" : "signals"} from analysis.`, fa: `${fr.length} سیگنال آماده‌ی جدید از بخش آنالیز.` }, true);
      sendNotification(f ? "✅ سیگنال آماده‌ی معامله" : "✅ Ready to trade", line, "ag3x-" + Date.now());
    } else if (fw.length) {
      const names = Array.from(new Set(fw.map((x) => x.base)));
      const line = names.slice(0, 6).join(", ");
      pushToasts([{ id: Date.now() + 299, text: f ? `👁 ${names.length} ارز/سهم وارد واچ‌لیست شد: ${line}` : `👁 ${names.length} symbols entered the watchlist: ${line}` }]);
      speak("agent", { en: `${names.length} ${names.length === 1 ? "symbol is" : "symbols are"} in the watchlist.`, fa: `${names.length} نماد در واچ‌لیست قرار گرفت.` }, true);
      sendNotification(f ? "👁 واچ‌لیست" : "👁 Watchlist", line, "ag3xw-" + Date.now());
    }
  }

  /* ---------- view switching (tears down persistent sub-views) ---------- */
  function setView(v: View) {
    if (v === view) return;
    if (view === "zones" && zonesPanel) { zonesPanel.dispose(); zonesPanel = null; zonesPane = null; }
    if (view === "analysis" && analysisUnmount) { analysisUnmount(); analysisUnmount = null; analysisHost = null; }
    if (view === "settings" && voiceCleanup) { voiceCleanup(); voiceCleanup = null; }
    if (view === "settings") { settingsPane = null; settingsSig = ""; }
    view = v;
    render();
  }

  /* ---------- top bar ---------- */
  function buildBar(): HTMLElement {
    const next15 = (Math.floor(now / 1000 / 900) + 1) * 900 * 1000;
    const mm = Math.max(0, next15 - now), cd = `${Math.floor(mm / 60000)}:${String(Math.floor((mm % 60000) / 1000)).padStart(2, "0")}`;
    const bar = h("div", { class: "sg-bar" + (on ? " on" : "") });
    bar.append(h("span", { class: "sg-chips sx-mode" },
      h("button", { type: "button", class: !scalp ? "on" : "", onclick: () => setScalp(false), title: T("1D/4H/1H/15M — scans by itself after each 15-minute close", "۱D/۴H/۱H/۱۵M — بعد از هر کلوز ۱۵ دقیقه خودش اسکن می‌کند") }, T("Swing", "سوینگ")),
      h("button", { type: "button", class: scalp ? "on" : "", onclick: () => setScalp(true), title: T("1H/15M/5M/1M — you press Scan", "۱H/۱۵M/۵M/۱M — خودت اسکن می‌زنی") }, "⚡ " + T("Scalp", "اسکالپ")),
    ));
    if (!scalp) bar.append(h("button", { type: "button", role: "switch", "aria-checked": String(on), class: "sg-sw" + (on ? " on" : ""), onclick: () => setOn(!on), title: T("Turn the scanner on or off", "روشن / خاموش کردن اسکنر") }, h("i")));
    bar.append(h("b", { class: "sg-t" }, scalp ? "⚡ " + T("Scalp — manual scan", "اسکالپ — اسکن دستی") : "🧠 " + (on ? T("Scanner on", "اسکنر روشن") : T("Scanner off", "اسکنر خاموش"))));
    if (on && !scalp) bar.append(h("span", { class: "sg-cd", title: T("Next 15-minute close (scan time)", "بسته‌شدن بعدی کندل ۱۵ دقیقه (زمان اسکن)") }, "⏱ 15m · " + cd));
    if (meta) bar.append(h("span", { class: "sx-last" }, T("Last scan", "آخرین اسکن") + " " + new Date(meta.at).toLocaleTimeString() + " · " + meta.n + " " + T("symbols", "نماد") + " · " + (meta.ms / 1000).toFixed(0) + "s" + (meta.failed ? ` · ${meta.failed} ${T("with missing data", "با داده‌ی ناقص")}` : "")));
    bar.append(h("span", { class: "sg-sp" }));
    bar.append(h("button", { type: "button", class: "sg-go", disabled: !!prog, onclick: () => runScan() }, prog ? "…" : "🔍 " + (scalp ? T("Scan 1M now", "اسکن ۱ دقیقه") : T("Scan now", "اسکن همین حالا"))));
    bar.append(h("button", { type: "button", class: "sg-lang", onclick: () => setLang(fa ? "en" : "fa") }, fa ? "EN" : "فا"));
    return bar;
  }

  function buildProg(): HTMLElement {
    const pr = prog!;
    return h("div", { class: "sg-prog", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(pr.total), "aria-valuenow": String(pr.done) },
      h("i", { style: { width: (pr.done / Math.max(1, pr.total)) * 100 + "%" } }),
      h("span", {}, `${T("Scanning", "در حال اسکن")} ${pr.done}/${pr.total}`));
  }

  function buildToasts(): HTMLElement {
    const el = h("div", { class: "sx-toasts", role: "status" });
    for (const t of toasts) {
      el.append(h("div", { class: t.side || "" },
        h("span", {}, `🔔 ${t.text}`),
        h("button", { type: "button", "aria-label": "dismiss", onclick: () => { toasts = toasts.filter((x) => x.id !== t.id); render(); } }, "✕")));
    }
    return el;
  }

  function buildTabs(): HTMLElement {
    const tabs: [View, string, string, number | null][] = [
      ["ready", "✅", T("Ready", "آماده"), readyLive().length],
      ["watch", "👁", T("Watchlist", "مراقبت"), watch().length],
      ["long", "▲", "LONG", longs().length],
      ["short", "▼", "SHORT", shorts().length],
      ["zones", "🧭", T("Zones", "انباشت/توزیع"), null],
      ["market", "🌐", T("Market", "بازار"), null],
      ["history", "📒", T("Journal", "دفتر"), hist.length || null],
      ["analysis", "🔬", T("Analysis", "آنالیز"), null],
      ["settings", "⚙", T("Settings", "تنظیمات"), null],
    ];
    const el = h("div", { class: "sg-tabs sx-tabs", role: "tablist" });
    for (const [k, ic, nm, n] of tabs) {
      const kids: (Node | string | null)[] = [ic, " ", h("span", {}, nm)];
      if (n) kids.push(h("b", {}, String(n)));
      el.append(h("button", { type: "button", role: "tab", "aria-selected": String(view === k), class: view === k ? "on" : "", onclick: () => setView(k) }, ...kids));
    }
    return el;
  }

  /* ---------- signal card ---------- */
  function buildRow(s: Sig2): HTMLElement {
    const id = s.id, o = openId === id, lp = liveOf(s), z = sizeOf(s);
    const Lg = s.side === "long";
    const toTrig = s.trig ? ((lp - s.trig) / s.trig) * 100 : null;
    const card = h("article", { class: "sx-card " + (Lg ? "up" : "dn") + (o ? " open" : "") + (s.grade === "excellent" ? " exc" : "") });
    const header = h("header", {
      role: "button", tabindex: 0, "aria-expanded": String(o),
      onclick: () => { openId = o ? null : id; render(); },
      onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openId = o ? null : id; render(); } },
    });
    header.append(h("span", { class: "sx-score " + s.grade, title: T("Quality score", "امتیاز کیفیت") }, s.status2 ? "—" : String(s.score)));
    header.append(h("div", { class: "sx-id" }, h("b", {}, fa ? FA_NAME[s.base] || s.base : s.base), h("span", { class: "sx-mk" }, s.market)));
    if (s.status === "watch") {
      header.append(h("span", { class: "sg-side ghost " + s.side, title: T("Not a signal yet — this is the side to take IF the trigger happens", "هنوز سیگنال نیست — سمتی که اگر ماشه بخورد باید گرفت") },
        s.trig ? `👁 ${T("close", "کلوز")} ${Lg ? ">" : "<"} ${fmt(s.trig)} → ` : `👁 ${T("if confirmed → ", "اگر تأیید شد → ")}${Lg ? "LONG" : "SHORT"}`));
    } else {
      header.append(h("span", { class: "sg-side " + s.side }, Lg ? "▲ LONG" : "▼ SHORT"));
    }
    header.append(h("span", { class: "sx-tag" }, L(STRATS[s.strat].name) + (s.status2 ? " · " + L(s.status2) : "")));
    if (s.tag) header.append(h("span", { class: "sx-tag bx" }, L(s.tag)));
    header.append(h("span", { class: "sg-tfc" }, s.tf));
    if (!s.status2) header.append(h("span", { class: "sx-rr " + (s.rr >= 3 ? "g" : ""), title: T("Net reward-to-risk after costs", "نسبت سود به ریسک خالص پس از هزینه") }, "R:R " + s.rr.toFixed(1)));
    header.append(h("span", { class: "sx-px" }, fmt(lp)));
    header.append(h("i", { class: "sg-chev" }, o ? "▴" : "▾"));
    card.append(header);
    if (o) {
      const more = h("div", { class: "sx-more" });
      if (s.kept) more.append(h("p", { class: "sx-wait" }, `⏱ ${T("Kept from an earlier scan — still valid until the stop or target is hit.", "از اسکن قبلی نگه داشته شده — تا برخورد حد ضرر یا حد سود معتبر است.")}`));
      if (s.status === "watch" && s.wait) more.append(h("p", { class: "sx-wait" }, `⏳ ${L(s.wait)}` + (toTrig != null ? ` · ${T("distance to trigger", "فاصله تا ماشه")} ${toTrig >= 0 ? "+" : ""}${toTrig.toFixed(2)}%` : "")));
      if (!s.status2) more.append(Ladder(s, lp));
      const grid = h("dl", { class: "sx-grid" });
      const row2 = (label: string, cls: string | null, ...dd: (Node | string)[]) => {
        const d = h("dd");
        for (const c of dd) d.append(c);
        grid.append(h("div", cls ? { class: cls } : {}, h("dt", {}, label), d));
      };
      row2(T("Symbol", "نماد"), null, s.symbol.replace(/^[A-Z]+:/, "") + " ", h("small", {}, s.ex));
      row2(T("Market", "بازار"), null, s.market);
      row2(T("Direction", "جهت"), s.side, Lg ? "LONG" : "SHORT");
      row2(T("Strategy", "استراتژی"), null, L(STRATS[s.strat].name));
      row2(scalp ? T("1H trend", "روند ۱ ساعته") : T("Daily trend", "روند روزانه"), null, L(trendTxt(s.d1)));
      row2(scalp ? T("15M structure", "ساختار ۱۵ دقیقه") : T("4H trend", "روند ۴ ساعته"), null, L(trendTxt(s.h4)));
      row2(scalp ? T("5M structure", "ساختار ۵ دقیقه") : T("1H structure", "ساختار ۱ ساعته"), null, L(trendTxt(s.h1)));
      row2(scalp ? T("1M confirmation", "تأیید ۱ دقیقه") : T("15M confirmation", "تأیید ۱۵ دقیقه"), s.m15.ok ? "g" : s.m15.ok === false ? "w" : null, L(s.m15.text));
      if (!s.status2) {
        row2(T("Entry", "ورود"), null, fmt(s.entry) + " ", h("small", {}, s.method === "retest" ? T("retest", "ریتست") : s.method === "immediate" ? T("immediate", "فوری") : T("planned", "برنامه‌ای")));
        row2(T("Stop loss", "حد ضرر"), "r", fmt(s.stop) + " ", h("small", {}, ((Math.abs(s.entry - s.stop) / s.entry) * 100).toFixed(2) + "%"));
        row2(T("Take profit", "حد سود"), "g", fmt(s.tp) + " ", h("small", {}, L(s.tpNote)));
        row2(T("Risk / reward", "ریسک به ریوارد"), null, "1 : " + s.rr.toFixed(2) + " ", h("small", {}, `${T("net of costs", "پس از هزینه")} · ${T("gross", "ناخالص")} ${s.rrGross.toFixed(2)}`));
        row2(T("Position size", "حجم پوزیشن"), null, `${fmt(z.qty)} ${s.base} `, h("small", {}, `≈ $${z.notional.toFixed(0)}`));
        row2(T("Risk", "ریسک"), null, `${Math.min(5, riskPct)}% `, h("small", {}, `$${z.risk$.toFixed(2)} ${T("of", "از")} ${acct}`));
      }
      row2(T("Quality score", "امتیاز کیفیت"), null, s.status2 ? "—" : s.score + " / 100", " ", h("small", {}, s.grade === "excellent" ? T("Excellent", "عالی") : s.grade === "good" ? T("Good", "خوب") : T("Watchlist only", "فقط مراقبت")));
      row2(T("Signal time", "زمان سیگنال"), null, new Date(s.time).toLocaleString() + " ", h("small", {}, `${T("closed", "بسته‌شده")} ${s.tf} ${T("candle", "کندل")}`));
      more.append(grid);
      if (!s.status2) {
        const parts = h("div", { class: "sx-parts", "aria-label": "score breakdown" });
        const partDefs: [keyof Sig2["parts"], number, string][] = [
          ["structure", 20, T("Structure", "ساختار")], ["setup", 20, T("Setup", "ستاپ")], ["pa", 20, T("Price action", "پرایس اکشن")], ["vol", 10, T("Volume", "حجم")],
          ["rsi", 7, "RSI"], ["macd", 7, "MACD"], ["entryQ", 8, T("Entry", "ورود")], ["rr", 8, "R:R"],
        ];
        for (const [k, mx, nm] of partDefs) {
          const pv = s.parts[k];
          parts.append(h("div", {}, h("span", {}, nm), h("i", {}, h("u", { style: { width: Math.min(100, (pv / mx) * 100) + "%" } })), h("em", {}, Math.round(pv) + "/" + mx)));
        }
        more.append(parts);
      }
      more.append(h("h5", {}, T("Technical explanation", "توضیح تکنیکال")));
      const why = h("ul", { class: "sx-why" });
      for (const w of s.why) why.append(h("li", {}, L(w)));
      more.append(why);
      if (s.missing.length > 0) more.append(h("p", { class: "sx-miss" }, `⚠ ${T("Missing / incomplete data", "داده‌ی ناقص یا موجود‌نبودن")}: ` + s.missing.join(", ")));
      if (!s.status2) {
        const inj = inJ(s);
        more.append(h("button", { type: "button", class: "sg-open", disabled: inj, onclick: () => addJ(s) }, inj ? "📒 " + T("In journal", "در دفتر است") : "📒 " + T("Add to journal", "افزودن به دفتر")));
      }
      more.append(h("button", { type: "button", class: "sg-open", onclick: () => openChart(s) }, `📈 ${T("Open chart & analysis", "باز کردن چارت و تحلیل")}`));
      card.append(more);
    }
    return card;
  }

  function buildList(arr: Sig2[], empty: string): HTMLElement {
    if (!arr.length) return h("p", { class: "sg-empty" }, empty);
    const list = h("div", { class: "sx-list" });
    for (const s of arr) list.append(buildRow(s));
    return list;
  }

  /* ---------- market overview ---------- */
  function buildMarketPane(): HTMLElement {
    const pane = h("div", { class: "sg-pane" });
    if (!infos.length) {
      pane.append(h("p", { class: "sg-empty" }, T("Run a scan to see the market overview.", "برای دیدن نمای بازار یک اسکن بزن.")));
      return pane;
    }
    const cnt = (k: "d1" | "h4" | "h1") => ({ up: infos.filter((x) => x[k] === "up").length, down: infos.filter((x) => x[k] === "down").length, range: infos.filter((x) => x[k] === "range").length });
    const by: Record<string, number> = {};
    infos.forEach((x) => { by[x.market + " · " + x.ex] = (by[x.market + " · " + x.ex] || 0) + 1; });
    const stale = infos.filter((x) => x.stale);
    const missing = infos.filter((x) => x.issues.filter((q) => q !== "stale").length);
    const rej = infos.flatMap((x) => (x.rejects || []).map((msg) => ({ base: x.base, msg })));
    const ov = h("div", { class: "sx-ov" });
    (["d1", "h4", "h1"] as const).forEach((k) => {
      const o = cnt(k), tot = Math.max(1, o.up + o.down + o.range);
      ov.append(h("div", { class: "sx-ovc" },
        h("h5", {}, k === "d1" ? T("Daily trend (Dow)", "روند روزانه (داو)") : k === "h4" ? T("4H trend", "روند ۴ ساعته") : T("1H structure", "ساختار ۱ ساعته")),
        h("div", { class: "sx-bar" }, h("i", { class: "u", style: { width: (o.up / tot) * 100 + "%" } }), h("i", { class: "r", style: { width: (o.range / tot) * 100 + "%" } }), h("i", { class: "d", style: { width: (o.down / tot) * 100 + "%" } })),
        h("small", {}, `▲ ${o.up} · ▬ ${o.range} · ▼ ${o.down}`),
      ));
    });
    pane.append(ov);
    const cov = h("p", {});
    for (const [k, n] of Object.entries(by)) cov.append(h("em", {}, `${k} ${n}`));
    pane.append(h("div", { class: "sx-ovc wide" }, h("h5", {}, T("Coverage", "پوشش")), cov));
    pane.append(h("div", { class: "sx-ovc wide" }, h("h5", {}, T("Signals now", "سیگنال‌های فعلی")),
      h("p", {},
        h("em", {}, `✅ ${readyLive().length}`),
        h("em", {}, `👁 ${watch().length}`),
        h("em", { class: "up" }, `▲ ${longs().length}`),
        h("em", { class: "dn" }, `▼ ${shorts().length}`))));
    const di = h("div", { class: "sx-ovc wide" },
      h("h5", {}, T("Data integrity", "صحت داده")),
      h("p", {}, T("Only closed candles confirm signals. Symbols without enough 1D/4H/1H history are skipped, never guessed.", "فقط کندل بسته‌شده سیگنال را تأیید می‌کند. نمادهای بدون تاریخچه‌ی کافی ۱D/۴H/۱H رد می‌شوند، نه حدس.")));
    if (rej.length > 0) di.append(h("p", { class: "sx-miss" }, `🚫 ${T("Triggered but rejected (so no signal):", "ماشه خورد ولی رد شد (پس سیگنال نیست):")} ` + rej.slice(0, 12).map((x) => x.base + " — " + x.msg).join(" · ")));
    if (stale.length > 0) di.append(h("p", { class: "sx-miss" }, `⏸ ${T("Stale / market closed", "داده‌ی کهنه / بازار بسته")}: ` + stale.length + " — " + stale.slice(0, 10).map((x) => x.base).join(", ") + (stale.length > 10 ? "…" : "")));
    if (missing.length > 0) di.append(h("p", { class: "sx-miss" }, `⚠ ${T("Incomplete data", "داده‌ی ناقص")}: ` + missing.length + " — " + missing.slice(0, 10).map((x) => x.base + " (" + x.issues.filter((q) => q !== "stale").join("/") + ")").join(", ") + (missing.length > 10 ? "…" : "")));
    pane.append(di);
    return pane;
  }

  /* ---------- journal ---------- */
  function buildHistPane(): HTMLElement {
    const closed = hist.filter((hh) => hh.st !== "open");
    const wins = closed.filter((hh) => hh.r > 0).length;
    const stats = { n: closed.length, w: wins, avg: closed.length ? closed.reduce((a, hh) => a + hh.r, 0) / closed.length : 0, open: hist.length - closed.length };
    const pane = h("div", { class: "sg-pane" });
    pane.append(h("div", { class: "sx-stats" },
      h("div", {}, h("b", {}, String(hist.length)), h("span", {}, T("Entries", "ورودی"))),
      h("div", {}, h("b", {}, stats.n ? Math.round((stats.w / stats.n) * 100) + "%" : "—"), h("span", {}, T("Win rate", "درصد برد"))),
      h("div", {}, h("b", { class: stats.avg >= 0 ? "g" : "r" }, stats.n ? stats.avg.toFixed(2) : "—"), h("span", {}, T("Avg R", "میانگین R"))),
      h("div", {}, h("b", {}, String(stats.open)), h("span", {}, T("Open", "باز"))),
    ));
    pane.append(h("p", { class: "sx-hint" }, T("Win = target reached before the stop; loss = stop first (both in one candle counts as a loss); expires after 48 candles. Small samples mean little — wait for 30+.", "برد = رسیدن به حد سود پیش از حد ضرر؛ باخت = اول حد ضرر (اگر هر دو در یک کندل باشند باخت حساب می‌شود)؛ بعد از ۴۸ کندل منقضی می‌شود. نمونه‌ی کم معنا ندارد — منتظر ۳۰+ بمان.")));
    const box = h("div", { class: "sx-hist" });
    for (const hh of hist.slice().reverse()) {
      box.append(h("div", { class: hh.st },
        h("b", {}, fa ? FA_NAME[hh.base] || hh.base : hh.base),
        h("span", { class: "sg-side " + hh.side }, hh.side === "long" ? "LONG" : "SHORT"),
        h("span", {}, L(STRATS[hh.strat as StratId].name) + (hh.scalp ? " · ⚡" : "") + (hh.auto ? " · " + T("auto", "خودکار") : "")),
        h("span", {}, `${fmt(hh.entry)} → ${fmt(hh.tp)}`),
        h("span", {}, String(hh.score)),
        h("small", {}, new Date(hh.time).toLocaleString()),
        h("button", { type: "button", "aria-label": "remove", class: "sx-del", onclick: () => delJ(hh.key) }, "✕"),
        h("em", {}, hh.st === "open" ? "⏳" : hh.st === "win" ? "✅ +" + hh.r.toFixed(1) + "R" : hh.st === "loss" ? "🛑 −1R" : "⌛ " + hh.r.toFixed(1) + "R"),
      ));
    }
    if (!hist.length) box.append(h("p", { class: "sg-empty" }, T("The journal is empty. New READY signals are added automatically (Settings → Journal); you can also add one by hand from its card.", "دفتر خالی است. سیگنال‌های آماده‌ی جدید خودکار اضافه می‌شوند (تنظیمات ← دفتر)؛ از روی کارت هم می‌توانی دستی اضافه کنی.")));
    pane.append(box);
    if (hist.length > 0) pane.append(h("button", { type: "button", class: "sg-go", onclick: () => { if (confirm(T("Clear the history?", "تاریخچه پاک شود؟"))) { hist = []; jset("arcus.ag3.hist", []); render(); } } }, T("Clear history", "پاک کردن تاریخچه")));
    return pane;
  }

  /* ---------- settings (persistent pane; inputs are uncontrolled so typing keeps focus) ---------- */
  function buildSettingsPane(): HTMLElement {
    const pane = h("div", { class: "sg-pane" });
    const sec = (title: string, ...body: (Node | null)[]) => {
      const s = h("section", { class: "sx-set" }, h("h5", {}, title));
      for (const b of body) if (b) s.append(b);
      pane.append(s);
    };
    const riskForm = h("div", { class: "sg-form" });
    {
      const inp = h("input", { type: "number", min: 0, value: String(acct), oninput: () => setAcct(Math.max(0, Number((inp as HTMLInputElement).value))) }) as HTMLInputElement;
      riskForm.append(h("label", {}, T("Account size ($)", "اندازه‌ی حساب ($)"), inp));
      const inp2 = h("input", { type: "number", min: 0.1, max: 5, step: 0.1, value: String(riskPct), oninput: () => setRiskPct(clampRisk(Number((inp2 as HTMLInputElement).value))) }) as HTMLInputElement;
      riskForm.append(h("label", {}, T("Risk per trade (%) — absolute max 5", "ریسک هر معامله (٪) — سقف مطلق ۵"), inp2));
      const inp3 = h("input", { type: "number", min: 0, max: 2, step: 0.05, value: String(cfg.costPct), oninput: () => setCfgState({ ...cfg, costPct: Math.max(0, Number((inp3 as HTMLInputElement).value)) }) }) as HTMLInputElement;
      riskForm.append(h("label", {}, T("Fees + spread + slippage (% round trip)", "کارمزد + اسپرد + لغزش (٪ رفت‌وبرگشت)"), inp3));
      riskForm.append(h("label", {}, T("Minimum R:R — swing (fixed)", "حداقل R:R — سوینگ (ثابت)"), h("input", { value: "1 : 2", disabled: true })));
      const inp4 = h("input", { type: "number", min: 0.5, max: 3, step: 0.5, value: String(rrScalp), oninput: () => setRrScalp(Math.max(0.5, Math.min(3, Number((inp4 as HTMLInputElement).value) || 1))) }) as HTMLInputElement;
      riskForm.append(h("label", {}, T("Minimum R:R — scalp (1 = 1:1)", "حداقل R:R — اسکالپ (۱ = ۱:۱)"), inp4));
    }
    sec(T("Risk & costs", "ریسک و هزینه"), riskForm);
    const trigChips = h("span", { class: "sg-chips" });
    (["1h", "4h"] as const).forEach((t) => {
      trigChips.append(h("button", {
        type: "button", class: cfg.triggers.includes(t) ? "on" : "",
        onclick: () => {
          cfg = { ...cfg, triggers: cfg.triggers.includes(t) ? (cfg.triggers.length > 1 ? cfg.triggers.filter((x) => x !== t) : cfg.triggers) : [...cfg.triggers, t] };
          jset("arcus.ag3.cfg", { ...cfg, ver: 2 });
          render();
        },
      }, t === "1h" ? "1H (15M confirms)" : "4H (1H confirms)"));
    });
    sec(T("Trigger timeframe", "تایم‌فریم ماشه"), trigChips,
      h("p", { class: "sx-hint" }, T("1D = trend & major levels · 4H = structure, BOS/CHoCH, zones · trigger = the setup · confirmation = precise entry.", "۱D = روند و سطوح اصلی · ۴H = ساختار، BOS/CHoCH، نواحی · ماشه = ستاپ · تأیید = ورود دقیق.")));
    const stratList = h("div", { class: "sg-set-list" });
    for (const id of (Object.keys(STRATS) as StratId[]).filter((id) => ACTIVE.includes(id))) {
      const cb = h("input", {
        type: "checkbox",
        onchange: () => {
          cfg = { ...cfg, on: { ...cfg.on, [id]: !cfg.on[id] } };
          jset("arcus.ag3.cfg", { ...cfg, ver: 2 });
        },
      }) as HTMLInputElement;
      cb.checked = cfg.on[id];
      stratList.append(h("label", { class: "sg-set-row" }, cb, h("span", {}, h("b", {}, L(STRATS[id].name)), h("small", {}, L(STRATS[id].basis)))));
    }
    sec(T("Strategies", "استراتژی‌ها"), stratList);
    const scopeChips = h("span", { class: "sg-chips" });
    scopeChips.append(h("button", { type: "button", class: scope === "mine" ? "on" : "", onclick: () => setScope("mine") }, T(`My lists (${(p.mySyms || []).length})`, `لیست‌های من (${(p.mySyms || []).length})`)));
    scopeChips.append(h("button", { type: "button", class: scope === "all" ? "on" : "", onclick: () => setScope("all") }, T(`All symbols (${p.syms.length})`, `همه‌ی نمادها (${p.syms.length})`)));
    sec("⚡ " + T("Scalp scan scope", "محدوده‌ی اسکن اسکالپ"), scopeChips,
      h("p", { class: "sx-hint" }, T("Scalp uses 4 timeframes per symbol, so scanning everything means thousands of requests and may hit exchange rate limits. “My lists” = Favorites + your watchlists. If those are empty, all symbols are scanned.", "اسکالپ برای هر نماد ۴ تایم‌فریم می‌خواهد؛ اسکن همه‌ی نمادها هزاران درخواست است و ممکن است به محدودیت سرعت صرافی بخورد. «لیست‌های من» = علاقه‌مندی‌ها + واچ‌لیست‌های خودت. اگر خالی باشند همه‌ی نمادها اسکن می‌شوند.")));
    const jCb = h("input", { type: "checkbox", onchange: () => setAutoJ((jCb as HTMLInputElement).checked) }) as HTMLInputElement;
    jCb.checked = autoJ;
    sec(T("Journal", "دفتر"),
      h("label", { class: "sg-nt" }, jCb, " 📒 " + T("Add every new READY signal to the journal automatically (to track its result)", "هر سیگنال آماده‌ی جدید خودکار وارد دفتر شود (برای پیگیری نتیجه)")),
      h("p", { class: "sx-hint" }, T("Watchlist items are never added automatically. You can still add or remove entries by hand.", "موارد مراقبت هیچ‌وقت خودکار اضافه نمی‌شوند. دستی هم می‌توانی اضافه یا حذف کنی.")));
    const sCb = h("input", { type: "checkbox", onchange: () => setSoundOn((sCb as HTMLInputElement).checked) }) as HTMLInputElement;
    sCb.checked = soundOn;
    const nCb = h("input", { type: "checkbox", onchange: () => setNotifOn((nCb as HTMLInputElement).checked) }) as HTMLInputElement;
    nCb.checked = notifOn;
    const alertKids: (Node | null)[] = [
      h("label", { class: "sg-nt" }, sCb, " 🔊 " + T("Sound alert for a new Ready signal", "هشدار صوتی برای سیگنال آماده‌ی جدید")),
      h("label", { class: "sg-nt" }, nCb, " 🔔 " + T("Browser notification", "اعلان مرورگر")),
    ];
    if (notifOn && perm === "default") alertKids.push(h("button", { type: "button", class: "sg-perm", onclick: () => askPerm() }, `🔔 ${T("Allow notifications", "اجازه‌ی اعلان")}`));
    if (notifOn && perm === "denied") alertKids.push(h("p", { class: "sx-miss" }, T("Notifications are blocked in this browser.", "اعلان‌ها در این مرورگر مسدود است.")));
    if (perm === "unsupported") alertKids.push(h("p", { class: "sx-miss" }, T("This browser has no notification support.", "این مرورگر اعلان را پشتیبانی نمی‌کند.")));
    const voiceHost = h("div");
    alertKids.push(voiceHost, h("p", { class: "sx-hint" }, T("Alerts work while the app is open. No Telegram messages are sent.", "هشدارها تا وقتی برنامه باز است کار می‌کنند. هیچ پیام تلگرامی فرستاده نمی‌شود.")));
    sec(T("Alerts", "هشدارها"), ...alertKids);
    voiceCleanup = VoiceControl(voiceHost, { chan: "agent", label: T("Voice & sound", "صدا"), sample: { en: "2 new ready signals.", fa: "۲ سیگنال آماده‌ی معامله‌ی جدید." }, appFa: () => fa });
    sec(T("Coverage & data", "پوشش و داده"),
      h("p", { class: "sx-hint" }, T(`Scans every symbol of the exchanges switched on at the top of the app (${p.syms.length} now). Candles come from each exchange's public data; nothing is invented. Live prices refresh the watchlist between scans; confirmation always waits for a closed candle. Forex and indices appear only if the connected exchanges list them.`, `همه‌ی نمادهای صرافی‌هایی که بالای برنامه روشن‌اند را اسکن می‌کند (الان ${p.syms.length} نماد). کندل‌ها از داده‌ی عمومی هر صرافی می‌آیند و چیزی ساخته نمی‌شود. قیمت زنده بین اسکن‌ها لیست مراقبت را به‌روز نگه می‌دارد؛ تأیید همیشه منتظر کندل بسته‌شده است. فارکس و شاخص‌ها فقط اگر صرافی‌های وصل‌شده فهرستشان کنند می‌آیند.`)));
    return pane;
  }

  /* ---------- render ---------- */
  function render() {
    const kids: (Node | null)[] = [];
    kids.push(buildBar());
    if (prog) kids.push(buildProg());
    if (toasts.length) kids.push(buildToasts());
    kids.push(buildTabs());
    if (msg) kids.push(h("p", { class: "sg-msg" }, msg));
    if (view === "ready") {
      const rl = readyLive(), dn = ready().length - rl.length;
      const pane = h("div", { class: "sg-pane" });
      pane.append(h("p", { class: "sx-hint" }, scalp
        ? T(`SCALP (1H trend · 15M structure · 5M trigger · 1M confirm) · closed candles · net R:R ≥ 1:${rrScalp} · score ≥ 70 · risk ≤ 5%. Press Scan when you want fresh results.`, `اسکالپ (روند ۱H · ساختار ۱۵M · ماشه ۵M · تأیید ۱M) · کندل بسته‌شده · R:R خالص ≥ ۱:${rrScalp} · امتیاز ≥ ۷۰ · ریسک ≤ ۵٪. هر وقت نتیجه‌ی تازه خواستی اسکن بزن.`)
        : T("Confirmed on a CLOSED candle · stop is structural · net R:R ≥ 1:2 · score ≥ 70 · risk ≤ 5%.", "تأییدشده با کندل بسته‌شده · حد ضرر ساختاری · R:R خالص ≥ ۱:۲ · امتیاز ≥ ۷۰ · ریسک ≤ ۵٪.")));
      if (dn > 0) pane.append(h("p", { class: "sg-drop" }, `🧹 ${T(`${dn} signal(s) hidden: the live price already reached the stop or the target.`, `${dn} سیگنال پنهان شد: قیمت زنده به حد ضرر یا حد سود رسیده.`)}`));
      pane.append(buildList(rl, meta ? T("No confirmed signal right now. The scanner is selective on purpose — the goal is the best setups, not the most.", "فعلاً سیگنال تأییدشده‌ای نیست. اسکنر عمداً سخت‌گیر است — هدف بهترین ستاپ‌هاست نه بیشترین.") : T("Turn the scanner on or press Scan now.", "اسکنر را روشن کن یا اسکن بزن.")));
      kids.push(pane);
    } else if (view === "watch") {
      const pane = h("div", { class: "sg-pane" });
      pane.append(h("p", { class: "sx-hint" }, T("Developing setups — NOT entry signals. Each one says what must happen first.", "ستاپ‌های در حال شکل‌گیری — سیگنال ورود نیستند. هرکدام می‌گوید اول چه باید رخ دهد.")));
      pane.append(buildList(watch(), T("Nothing developing right now.", "فعلاً چیزی در حال شکل‌گیری نیست.")));
      kids.push(pane);
    } else if (view === "long") {
      kids.push(h("div", { class: "sg-pane" }, buildList(longs(), T("No confirmed LONG signal.", "سیگنال خرید تأییدشده‌ای نیست."))));
    } else if (view === "short") {
      kids.push(h("div", { class: "sg-pane" }, buildList(shorts(), T("No confirmed SHORT signal.", "سیگنال فروش تأییدشده‌ای نیست."))));
    } else if (view === "zones") {
      if (!zonesPane) {
        zonesPane = h("div", { class: "sg-pane" });
        zonesPanel = ZonesPanel({ syms: p.syms, fetchCandles: p.fetchCandles, onOpenChart: (sym, tf) => { p.onOpenChart(sym, tf, null); return false; } });
        zonesPane.append(zonesPanel.el);
      }
      kids.push(zonesPane);
    } else if (view === "market") {
      kids.push(buildMarketPane());
    } else if (view === "history") {
      kids.push(buildHistPane());
    } else if (view === "analysis") {
      if (!analysisHost) {
        analysisHost = h("div", { style: { display: "block" } });
        if (p.makeAnalysis) {
          analysisUnmount = p.makeAnalysis(analysisHost);
        } else {
          analysisHost.append(h("p", { class: "sg-empty" }, T("The analysis module is not wired into this build.", "ماژول آنالیز در این نسخه موجود نیست.")));
        }
      }
      kids.push(analysisHost);
    } else if (view === "settings") {
      const sig = [fa, perm, notifOn, scope, cfg.triggers.join(","), p.syms.length, (p.mySyms || []).length].join("|");
      if (!settingsPane || settingsSig !== sig) {
        if (settingsPane && voiceCleanup) { voiceCleanup(); voiceCleanup = null; }
        settingsPane = buildSettingsPane();
        settingsSig = sig;
      }
      kids.push(settingsPane);
    }
    kids.push(h("p", { class: "sg-note" }, T("Rule-based analysis for review, not financial advice. Scores and thresholds are heuristics — verify results in the History tab before trusting them.", "تحلیل قاعده‌محور برای بررسی است، نه توصیه‌ی مالی. امتیازها و آستانه‌ها ابتکاری‌اند — پیش از اعتماد، نتیجه را در تاریخچه بسنج.")));
    root.replaceChildren(...kids.filter((x): x is Node => x !== null));
    root.setAttribute("dir", fa ? "rtl" : "ltr");
  }

  /* ---------- init ---------- */
  handleExtra();
  render();
  stage2();
  const tickId = window.setInterval(() => {
    now = Date.now();
    if (p.extra && p.extra !== lastExtra) handleExtra();
    stage2();
    render();
  }, 1000);
  const onLang = () => {
    fa = getLang() === "fa";
    if (view === "analysis" && !p.makeAnalysis && analysisHost) { analysisHost = null; }
    render();
  };
  window.addEventListener("arcus:lang", onLang);

  const dispose = () => {
    window.clearInterval(tickId);
    window.removeEventListener("arcus:lang", onLang);
    if (ctl) ctl.abort();
    if (zonesPanel) { zonesPanel.dispose(); zonesPanel = null; zonesPane = null; }
    if (analysisUnmount) { analysisUnmount(); analysisUnmount = null; analysisHost = null; }
    if (voiceCleanup) { voiceCleanup(); voiceCleanup = null; }
    settingsPane = null;
    root.remove();
  };
  return { el: root, dispose };
}
