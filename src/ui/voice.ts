/* Spoken alerts. Two completely separate channels, each with its own settings:
   "price"  = the price alerts you place on the chart
   "agent"  = the Agent tab's candle-close warnings
   Ported from arcus-alert qfex (voice.tsx). Uses the device's built-in text-to-speech; if it has no
   voice for the chosen language the English text is spoken instead. */
import { getLang } from '../data/lang';
import { h } from './dom';

export type Chan = 'price' | 'agent';
export type VoiceCfg = { on: boolean; lang: 'auto' | 'fa' | 'en'; voice: string; rate: number; vol: number; chime: 'off' | 'soft' | 'double'; avatar: boolean };
export type Say = { en: string; fa: string };
const DEF: VoiceCfg = { on: true, lang: 'auto', voice: '', rate: 1, vol: 1, chime: 'soft', avatar: true };
const key = (c: Chan) => 'arcus.voice.' + c + '.v1';
export const getVoice = (c: Chan): VoiceCfg => {
  try {
    return { ...DEF, avatar: c === 'agent', ...(JSON.parse(localStorage.getItem(key(c)) || '{}') as Partial<VoiceCfg>) };
  } catch {
    return DEF;
  }
};
const setVoice = (c: Chan, v: VoiceCfg) => {
  try {
    localStorage.setItem(key(c), JSON.stringify(v));
  } catch {}
};

export const chime = (kind: 'soft' | 'double' | 'off', vol = 1) => {
  if (kind === 'off') return;
  try {
    const A = new (window.AudioContext || (window as any).webkitAudioContext)();
    const notes = kind === 'double' ? [880, 880] : [660, 880, 1100];
    notes.forEach((f, i) => {
      const o = A.createOscillator(), g = A.createGain(), t = A.currentTime + i * 0.2;
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25 * vol, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
      o.connect(g).connect(A.destination);
      o.start(t);
      o.stop(t + 0.19);
    });
  } catch {}
};

const voices = () => ('speechSynthesis' in window ? window.speechSynthesis.getVoices() : []);
const pick = (cfg: VoiceCfg, lang: 'fa' | 'en') => {
  const all = voices();
  const named = cfg.voice ? all.find((v) => v.name === cfg.voice) : undefined;
  if (named && named.lang.toLowerCase().startsWith(lang)) return named;
  return all.find((v) => v.lang.toLowerCase().startsWith(lang) && v.localService) || all.find((v) => v.lang.toLowerCase().startsWith(lang));
};
/** Speak a sentence on one channel (chime first, then the voice). Returns the language actually used, or "" if nothing was spoken. */
export function speak(c: Chan, say: Say, force = false): 'fa' | 'en' | '' {
  const cfg = getVoice(c);
  if (!cfg.on && !force) return '';
  chime(cfg.chime, cfg.vol);
  if (!('speechSynthesis' in window)) return '';
  const want: 'fa' | 'en' = cfg.lang === 'auto' ? getLang() : cfg.lang;
  let lang: 'fa' | 'en' = want;
  let v = pick(cfg, lang);
  if (!v && lang === 'fa') {
    lang = 'en';
    v = pick(cfg, 'en');
  }
  const u = new SpeechSynthesisUtterance(lang === 'fa' ? say.fa : say.en);
  if (v) {
    u.voice = v;
    u.lang = v.lang;
  } else u.lang = lang === 'fa' ? 'fa-IR' : 'en-US';
  const say1 = lang === 'fa' ? say.fa : say.en;
  u.onstart = () => window.dispatchEvent(new CustomEvent('arcus:speaking', { detail: { on: true, text: say1 } }));
  u.onboundary = () => window.dispatchEvent(new CustomEvent('arcus:speaking', { detail: { on: true, pulse: true } }));
  u.onend = u.onerror = () => window.dispatchEvent(new CustomEvent('arcus:speaking', { detail: { on: false } }));
  u.rate = cfg.rate;
  u.volume = cfg.vol;
  window.setTimeout(() => window.speechSynthesis.speak(u), cfg.chime === 'off' ? 0 : 700);
  return lang;
}

/** The "Voice & sound" settings control (a button that opens a popup). Returns a cleanup function. */
export function VoiceControl(host: HTMLElement, p: { chan: Chan; label: string; sample: Say; appFa: () => boolean }): () => void {
  const T = (en: string, f: string) => (p.appFa() ? f : en);
  const box = h('div', { class: 'vx', dir: p.appFa() ? 'rtl' : 'ltr' });
  host.append(box);
  let cfg: VoiceCfg = getVoice(p.chan);
  let open = false;
  let used: '' | 'fa' | 'en' = '';
  let list: SpeechSynthesisVoice[] = [];
  let pop: HTMLElement | null = null;
  const load = () => {
    list = voices();
    if (pop) renderPop();
  };
  load();
  if ('speechSynthesis' in window) window.speechSynthesis.addEventListener?.('voiceschanged', load);
  const btn = h('button', { class: 'vx-btn' + (cfg.on ? ' on' : ''), title: p.label, 'aria-expanded': 'false' });
  const emoji = h('span', {}, cfg.on ? '🗣' : '🔇');
  btn.append(emoji, h('span', {}, p.label));
  box.append(btn);
  const syncBtn = () => {
    btn.className = 'vx-btn' + (cfg.on ? ' on' : '');
    emoji.textContent = cfg.on ? '🗣' : '🔇';
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => {
    open = !open;
    if (open) {
      pop = h('div', { class: 'vx-pop', role: 'dialog', 'aria-label': p.label });
      box.append(pop);
      renderPop();
    } else {
      pop?.remove();
      pop = null;
    }
    syncBtn();
  });

  const renderPop = () => {
    if (!pop) return;
    pop.innerHTML = '';
    const hasFa = list.some((v) => v.lang.toLowerCase().startsWith('fa'));
    const want = cfg.lang === 'auto' ? (p.appFa() ? 'fa' : 'en') : cfg.lang;
    const shown = list.filter((v) => v.lang.toLowerCase().startsWith(want));
    pop.append(
      h('h4', {}, p.label),
      (() => {
        const c = h('input', { type: 'checkbox', onchange: (e: Event) => set({ on: (e.target as HTMLInputElement).checked }) }) as HTMLInputElement;
        c.checked = cfg.on;
        return h('label', { class: 'vx-row' }, c, ' ' + T('Speak the alert aloud', 'هشدار را با صدا بخوان'));
      })(),
      (() => {
        const sel = h('select', { onchange: (e: Event) => set({ lang: (e.target as HTMLSelectElement).value as VoiceCfg['lang'], voice: '' }) },
          h('option', { value: 'auto' }, T('Same as app', 'مثل زبان اپ')),
          h('option', { value: 'fa' }, 'فارسی'),
          h('option', { value: 'en' }, 'English'));
        sel.value = cfg.lang;
        return h('label', { class: 'vx-row' }, T('Language', 'زبان'), sel);
      })(),
      (() => {
        const sel = h('select', { onchange: (e: Event) => set({ voice: (e.target as HTMLSelectElement).value }) }, h('option', { value: '' }, T('Automatic', 'خودکار')));
        shown.forEach((v) => sel.append(h('option', { value: v.name }, v.name + ' (' + v.lang + ')')));
        sel.value = cfg.voice;
        return h('label', { class: 'vx-row' }, T('Voice', 'صدا'), sel);
      })(),
      (() => {
        const rng = h('input', { type: 'range', min: '0.6', max: '1.5', step: '0.05', value: String(cfg.rate), oninput: (e: Event) => set({ rate: Number((e.target as HTMLInputElement).value) }) }) as HTMLInputElement;
        return h('label', { class: 'vx-row' }, T('Speed', 'سرعت'), rng);
      })(),
      (() => {
        const rng = h('input', { type: 'range', min: '0.2', max: '1', step: '0.05', value: String(cfg.vol), oninput: (e: Event) => set({ vol: Number((e.target as HTMLInputElement).value) }) }) as HTMLInputElement;
        return h('label', { class: 'vx-row' }, T('Volume', 'بلندی'), rng);
      })(),
      (() => {
        const sel = h('select', { onchange: (e: Event) => set({ chime: (e.target as HTMLSelectElement).value as VoiceCfg['chime'] }) },
          h('option', { value: 'soft' }, T('Rising 3 notes', 'سه نت صعودی')),
          h('option', { value: 'double' }, T('Double beep', 'بوق دوتایی')),
          h('option', { value: 'off' }, T('None', 'بدون صدا')));
        sel.value = cfg.chime;
        return h('label', { class: 'vx-row' }, T('Sound before speech', 'صدای پیش از گفتار'), sel);
      })(),
      h('button', { class: 'secondary', onclick: () => { used = speak(p.chan, p.sample, true); renderPop(); } }, '▶ ' + T('Test', 'آزمایش')),
    );
    if (used === 'en' && want === 'fa') pop.append(h('p', { class: 'vx-note' }, T('This device has no Persian voice, so it spoke English.', 'این دستگاه صدای فارسی ندارد، پس انگلیسی خواند.')));
    if (!hasFa && list.length > 0 && want === 'fa' && used === '') pop.append(h('p', { class: 'vx-note' }, T('No Persian voice found on this device; English will be spoken.', 'صدای فارسی روی این دستگاه پیدا نشد؛ انگلیسی خوانده می‌شود.')));
    pop.append(h('p', { class: 'vx-note' }, p.chan === 'price' ? T('These settings are only for the price alerts you set on the chart.', 'این تنظیمات فقط برای هشدار قیمتی است که روی چارت می‌گذاری.') : T('These settings are only for the Agent\'s candle warnings, separate from your price alerts.', 'این تنظیمات فقط برای هشدار کندل ایجنت است و از هشدار قیمت جداست.')));
  };
  const set = (v: Partial<VoiceCfg>) => {
    cfg = { ...cfg, ...v };
    setVoice(p.chan, cfg);
    syncBtn();
    if (open) renderPop();
  };
  const off = (e: MouseEvent) => {
    if (open && !box.contains(e.target as Node)) {
      open = false;
      pop?.remove();
      pop = null;
      syncBtn();
    }
  };
  document.addEventListener('mousedown', off);
  return () => {
    document.removeEventListener('mousedown', off);
    box.remove();
  };
}
