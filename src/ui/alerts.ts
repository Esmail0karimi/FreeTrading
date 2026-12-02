import { fmtPrice, h, openModal, toast } from './dom';
import { customSounds, ensureNotificationPermission, playSound, removeCustomSound, saveCustomSound, SOUNDS } from './sound';

export interface Alert {
  id: string;
  /** canonical symbol id "EX:SYM" */
  symbol: string;
  price: number;
  cond: 'above' | 'below' | 'cross';
  active: boolean;
  created: number;
  message: string;
  sound: string;
  volume: number;
  repeat: number;
  notify: boolean;
  popup: boolean;
  once: boolean;
  triggeredAt?: number;
}

export const COND_LABEL: Record<Alert['cond'], string> = {
  cross: 'Crossing',
  above: 'Crossing up',
  below: 'Crossing down',
};

export interface AlertDefaults {
  sound: string;
  volume: number;
  repeat: number;
  notify: boolean;
  popup: boolean;
}

export function openAlertDialog(opts: {
  symbol: string;
  symbolLabel: string;
  price: number;
  last: number;
  defaults: AlertDefaults;
  existing?: Alert;
  onSave: (a: Alert, defaults: AlertDefaults) => void;
}) {
  const ex = opts.existing;
  const a: Alert = ex
    ? { ...ex }
    : {
        id: Math.random().toString(36).slice(2, 10), symbol: opts.symbol, price: opts.price,
        cond: opts.price >= opts.last ? 'above' : 'below', active: true, created: Date.now(), message: '',
        sound: opts.defaults.sound, volume: opts.defaults.volume, repeat: opts.defaults.repeat,
        notify: opts.defaults.notify, popup: opts.defaults.popup, once: true,
      };

  const cond = h('select', { onchange: () => (a.cond = cond.value as Alert['cond']) },
    ...(['cross', 'above', 'below'] as const).map((c) => h('option', { value: c }, COND_LABEL[c]))) as HTMLSelectElement;
  cond.value = a.cond;

  const price = h('input', { type: 'number', step: 'any', value: String(+a.price.toPrecision(10)) }) as HTMLInputElement;
  const pctHint = h('small', { class: 'muted' });
  const updHint = () => {
    const p = parseFloat(price.value);
    if (!isFinite(p) || !opts.last) return (pctHint.textContent = '');
    const d = ((p - opts.last) / opts.last) * 100;
    pctHint.textContent = `${d >= 0 ? '+' : ''}${d.toFixed(2)}% from last price ${fmtPrice(opts.last)}`;
  };
  price.addEventListener('input', updHint);
  updHint();

  const trig = h('select', { onchange: () => (a.once = trig.value === 'once') },
    h('option', { value: 'once' }, 'Only once'), h('option', { value: 'every' }, 'Every time')) as HTMLSelectElement;
  trig.value = a.once ? 'once' : 'every';

  const msg = h('textarea', { rows: 2, placeholder: `${opts.symbolLabel} ${COND_LABEL[a.cond]} {price}` }) as HTMLTextAreaElement;
  msg.value = a.message;

  // notifications
  const popup = h('input', { type: 'checkbox' }) as HTMLInputElement;
  popup.checked = a.popup;
  const notif = h('input', { type: 'checkbox' }) as HTMLInputElement;
  notif.checked = a.notify;
  const notifState = h('small', { class: 'muted' });
  const showNotifState = () => {
    const p = 'Notification' in window ? Notification.permission : 'unsupported';
    notifState.textContent = p === 'granted' ? 'Allowed' : p === 'denied' ? 'Blocked by browser – allow in site settings' : p === 'unsupported' ? 'Not supported' : 'Permission will be requested';
  };
  showNotifState();
  notif.addEventListener('change', async () => {
    if (notif.checked) {
      const ok = await ensureNotificationPermission();
      if (!ok) toast('Browser notifications are blocked for this site');
    }
    showNotifState();
  });

  const sound = h('select', {}, ...Object.entries(SOUNDS).map(([k, v]) => h('option', { value: k }, v)),
    ...customSounds().map(([k, v]) => h('option', { value: k }, v))) as HTMLSelectElement;
  sound.value = a.sound;
  if (![...sound.options].some((o) => o.value === a.sound)) sound.value = 'chime';
  const audioFile = h('input', { type: 'file', accept: 'audio/*', class: 'audio-file' }) as HTMLInputElement;
  const pickAudio = h('button', { class: 'btn small', onclick: () => audioFile.click() }, 'Choose audio…');
  const fileLabel = h('small', { class: 'muted audio-name' }, sound.selectedOptions[0]?.textContent ?? '');
  audioFile.addEventListener('change', async () => {
    const file = audioFile.files?.[0];
    if (!file) return;
    try {
      const key = await saveCustomSound(file.name, file);
      sound.append(h('option', { value: key }, file.name));
      sound.value = key;
      fileLabel.textContent = file.name;
      toast('Custom alert sound saved');
    } catch {
      toast('Could not save this audio file');
    }
  });
  sound.addEventListener('change', () => { fileLabel.textContent = sound.selectedOptions[0]?.textContent ?? ''; });
  const vol = h('input', { type: 'range', min: 0, max: 100, value: String(Math.round(a.volume * 100)) }) as HTMLInputElement;
  const repeat = h('select', {}, ...[1, 2, 3, 5, 10].map((n) => h('option', { value: n }, `${n}×`))) as HTMLSelectElement;
  repeat.value = String(a.repeat);
  const test = h('button', { class: 'btn small', onclick: () => playSound(sound.value, +vol.value / 100, 1) }, '▶ Test');
  const removeSound = h('button', { class: 'btn small', onclick: async () => {
    if (!sound.value.startsWith('file:')) return;
    const key = sound.value;
    const selected = sound.selectedOptions[0];
    const label = selected?.textContent ?? 'Custom sound';
    try {
      await removeCustomSound(key);
      selected?.remove();
      sound.value = 'chime';
      fileLabel.textContent = sound.selectedOptions[0]?.textContent ?? '';
      toast(`Removed ${label}`);
    } catch {
      toast('Could not remove the audio file');
    }
  } }, 'Remove file');
  const asDefault = h('input', { type: 'checkbox' }) as HTMLInputElement;

  const row = (label: string, ...ctrls: (HTMLElement | null)[]) => h('div', { class: 'form-row' }, h('span', {}, label), h('span', { class: 'form-ctrls' }, ...ctrls));

  const body = h('div', { class: 'form' },
    h('div', { class: 'form-section' }, 'Condition'),
    row('Symbol', h('b', {}, opts.symbolLabel)),
    row('Condition', cond),
    row('Price', price),
    h('div', { class: 'form-hint' }, pctHint),
    row('Trigger', trig),
    h('div', { class: 'form-section' }, 'Message'),
    msg,
    h('div', { class: 'form-section' }, 'Notifications'),
    h('label', { class: 'form-row check' }, popup, h('span', {}, 'Show pop-up on the page')),
    h('label', { class: 'form-row check' }, notif, h('span', {}, 'Browser / desktop notification'), notifState),
    row('Sound', sound, test, removeSound),
    row('From your device', pickAudio, audioFile, fileLabel),
    row('Volume', vol),
    row('Repeat sound', repeat),
    h('label', { class: 'form-row check' }, asDefault, h('span', {}, 'Use these notification settings as default')),
    h('div', { class: 'ind-hint' }, 'In-browser alerts evaluate while this page is open. For 24/7 checks and phone push (even with the browser closed), enable "Server alerts (phone)" in the Alerts menu (⋯).'),
  );

  const save = () => {
    const p = parseFloat(price.value);
    if (!isFinite(p) || p <= 0) {
      toast('Enter a valid price');
      return;
    }
    a.price = p;
    a.message = msg.value.trim();
    a.popup = popup.checked;
    a.notify = notif.checked;
    a.sound = sound.value;
    a.volume = +vol.value / 100;
    a.repeat = +repeat.value;
    a.active = true;
    a.triggeredAt = undefined;
    const defaults = asDefault.checked ? { sound: a.sound, volume: a.volume, repeat: a.repeat, notify: a.notify, popup: a.popup } : opts.defaults;
    opts.onSave(a, defaults);
    m.close();
  };
  const footer = h('div', { class: 'modal-foot' }, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, ex ? 'Save' : 'Create'));
  const m = openModal(ex ? 'Edit alert' : 'Create alert', body, { width: 440, footer });
  setTimeout(() => price.focus());
}
