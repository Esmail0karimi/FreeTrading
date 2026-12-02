import { h, openModal, toast } from './dom';
import type { Alert } from './alerts';

const REPO = 'Esmail0karimi/FreeTrading';
const TOKEN_KEY = 'ft.serverToken';

export interface ServerState {
  topic: string;
  alerts: { id: string; symbol: string; price: number; cond: string; active: boolean; once: boolean; message: string; triggeredAt?: number }[];
  lastPrices: Record<string, number>;
}

export function serverToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
}

export function setServerToken(t: string) {
  try {
    const v = t.trim();
    if (v) localStorage.setItem(TOKEN_KEY, v);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

function b64ToUtf8(b64: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}

function utf8ToB64(s: string): string {
  return btoa(String.fromCharCode(...Array.from(new TextEncoder().encode(s))));
}

function api(path: string) {
  return `https://api.github.com/repos/${REPO}${path}`;
}

function headers(token?: string): Record<string, string> {
  const hd: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'FreeTrading' };
  if (token) hd.Authorization = `Bearer ${token}`;
  return hd;
}

/** fetch with a hard timeout so a blocked/slow network can never hang the UI */
async function fetchTimeout(url: string, init: RequestInit, ms = 20000): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function fetchServerState(): Promise<ServerState | null> {
  try {
    const r = await fetchTimeout(api('/contents/alerts-server.json'), { headers: headers() });
    if (!r.ok) return null;
    const d = await r.json();
    return JSON.parse(b64ToUtf8(d.content)) as ServerState;
  } catch {
    return null;
  }
}

export interface SyncResult {
  ok: boolean;
  error?: string;
}

/** push the local alert list to the repo (needs a saved PAT). */
export async function syncServerAlerts(alerts: Alert[], topic?: string): Promise<SyncResult> {
  const token = serverToken();
  if (!token) return { ok: false, error: 'no token saved' };
  try {
    const r = await fetchTimeout(api('/contents/alerts-server.json'), { headers: headers(token) });
    if (r.status === 401) return { ok: false, error: '401 — token invalid' };
    if (r.status === 403) return { ok: false, error: '403 — token lacks Contents: Read and write (or rate limit)' };
    if (!r.ok) return { ok: false, error: 'GitHub API ' + r.status };
    const d = await r.json();
    const state = JSON.parse(b64ToUtf8(d.content)) as ServerState;
    if (topic) state.topic = topic;
    state.alerts = alerts.map((a) => ({
      id: a.id, symbol: a.symbol, price: a.price, cond: a.cond, active: a.active,
      once: a.once, message: a.message, triggeredAt: a.triggeredAt,
    }));
    const w = await fetchTimeout(api('/contents/alerts-server.json'), {
      method: 'PUT',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'sync alerts from web app',
        content: utf8ToB64(JSON.stringify(state, null, 2)),
        sha: d.sha,
      }),
    });
    if (w.status === 409) return { ok: false, error: '409 — file changed meanwhile, try again' };
    if (!w.ok) return { ok: false, error: 'GitHub API ' + w.status };
    return { ok: true };
  } catch (e) {
    const msg = e instanceof DOMException && e.name === 'AbortError' ? 'timeout — api.github.com unreachable (20s)' : e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

export function openServerAlertsModal(getAlerts: () => Alert[]) {
  const tokenInp = h('input', { type: 'password', placeholder: 'ghp_… / github_pat_…', value: serverToken(), autocomplete: 'off' }) as HTMLInputElement;
  const status = h('small', { class: 'muted' }, serverToken() ? 'Token saved — auto-sync is on.' : 'No token saved. Save a token to enable 24/7 server checks.');
  const topicInp = h('input', { type: 'text', readonly: true }) as HTMLInputElement;
  const copyBtn = h('button', { class: 'btn small', onclick: () => { navigator.clipboard?.writeText(topicInp.value); toast('Topic copied'); } }, 'Copy');

  const syncNow = h('button', { class: 'btn primary', onclick: async () => {
    syncNow.textContent = 'Syncing…';
    const res = await syncServerAlerts(getAlerts());
    syncNow.textContent = 'Sync now';
    status.textContent = res.ok
      ? `Synced ${new Date().toLocaleTimeString()}`
      : `Sync failed — ${res.error ?? 'unknown error'}`;
    if (!res.ok) console.error('server alert sync failed:', res.error);
  } }, 'Sync now');

  const saveToken = h('button', { class: 'btn', onclick: () => {
    setServerToken(tokenInp.value);
    status.textContent = tokenInp.value.trim() ? 'Token saved — auto-sync is on.' : 'Token cleared — server checks disabled.';
  } }, 'Save token');

  const body = h('div', { class: 'form' },
    h('div', { class: 'form-section' }, 'How it works'),
    h('div', { class: 'ind-hint' }, 'A GitHub job checks your alert prices every ~5 minutes, 24/7 — even when this browser is closed or your PC is off. Triggered alerts are marked in the repo (they appear in the Triggered section next time you open the site) and pushed to your phone.'),
    h('div', { class: 'form-section' }, 'GitHub token (Fine-grained PAT)'),
    h('div', { class: 'form-hint' }, 'Create one at github.com → Settings → Developer settings → Fine-grained tokens. Repository access: only FreeTrading. Permissions: Contents — Read and write. Paste it below.'),
    h('div', { class: 'form-row' }, tokenInp, saveToken),
    h('div', { class: 'form-hint' }, status),
    h('div', { class: 'form-section' }, 'Phone (ntfy)'),
    h('div', { class: 'ind-hint' }, '1) Install the free "ntfy" app on your phone (Play Store / App Store / F-Droid).\n2) In ntfy: Subscribe → enter this topic code → OK. You will receive every triggered alert there.'),
    h('div', { class: 'form-row' }, topicInp, copyBtn),
    h('div', { class: 'form-row' }, syncNow),
  );
  openModal('Server alerts (phone)', body, { width: 500 });

  fetchServerState().then((st) => {
    if (st) {
      topicInp.value = st.topic ?? '';
      (topicInp as any).dataset.ready = '1';
    }
  });
}
