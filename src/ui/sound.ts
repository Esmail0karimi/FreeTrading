/** Alert sounds synthesized with WebAudio or chosen by the user. */

const SOUND_DB = 'freetrading-audio';
const SOUND_STORE = 'files';
const FILE_PREFIX = 'file:';

function openSoundDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SOUND_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(SOUND_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function storeAudio(key: string, blob: Blob): Promise<void> {
  const db = await openSoundDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SOUND_STORE, 'readwrite');
    tx.objectStore(SOUND_STORE).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function loadAudio(key: string): Promise<Blob | undefined> {
  const db = await openSoundDb();
  const blob = await new Promise<Blob | undefined>((resolve, reject) => {
    const req = db.transaction(SOUND_STORE).objectStore(SOUND_STORE).get(key);
    req.onsuccess = () => resolve(req.result as Blob | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return blob;
}

export async function saveCustomSound(name: string, file: File): Promise<string> {
  const key = FILE_PREFIX + crypto.randomUUID();
  await storeAudio(key, file);
  localStorage.setItem(key, name);
  return key;
}

export function customSounds(): [string, string][] {
  return Object.keys(localStorage).filter((key) => key.startsWith(FILE_PREFIX)).map((key) => [key, localStorage.getItem(key) ?? 'Custom sound']);
}

export async function removeCustomSound(key: string) {
  const db = await openSoundDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SOUND_STORE, 'readwrite');
    tx.objectStore(SOUND_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  localStorage.removeItem(key);
}

export const SOUNDS: Record<string, string> = {
  beep: 'Beep',
  chime: 'Chime',
  bell: 'Bell',
  alarm: 'Alarm clock',
  ping: 'Ping',
  siren: 'Siren',
  none: 'No sound',
};

let ac: AudioContext | null = null;
function ctx(): AudioContext | null {
  try {
    ac ??= new AudioContext();
    if (ac.state === 'suspended') ac.resume();
    return ac;
  } catch {
    return null;
  }
}

function tone(a: AudioContext, freq: number, start: number, dur: number, vol: number, type: OscillatorType = 'sine') {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, a.currentTime + start);
  g.gain.setValueAtTime(0.0001, a.currentTime + start);
  g.gain.exponentialRampToValueAtTime(vol, a.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start);
  o.stop(a.currentTime + start + dur + 0.05);
  return o;
}

export function playSound(name: string, volume = 0.6, repeat = 1): () => void {
  let stopped = false;
  let loopTimer: number | undefined;
  const activeOscillators: OscillatorNode[] = [];
  let currentAudio: HTMLAudioElement | null = null;
  let audioUrl: string | null = null;
  const stop = () => {
    stopped = true;
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.currentTime = 0;
      activeAudio.delete(currentAudio);
      currentAudio = null;
    }
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      audioUrl = null;
    }
    activeOscillators.forEach((o) => {
      try { o.stop(); } catch { /* already stopped */ }
    });
  };
  if (name.startsWith(FILE_PREFIX)) {
    void loadAudio(name).then((blob) => {
      if (!blob || stopped) return;
      const audio = new Audio(URL.createObjectURL(blob));
      currentAudio = audio;
      audio.volume = Math.max(0, Math.min(1, volume));
      const url = audio.src;
      audioUrl = url;
      let remaining = repeat < 0 ? Infinity : Math.max(1, repeat);
      activeAudio.add(audio);
      audio.addEventListener('ended', () => {
        if (stopped) return;
        if (--remaining > 0) {
          audio.currentTime = 0;
          void audio.play();
        } else {
          activeAudio.delete(audio);
          URL.revokeObjectURL(url);
          audioUrl = null;
          currentAudio = null;
        }
      });
      audio.addEventListener('pause', () => { if (stopped) { activeAudio.delete(audio); URL.revokeObjectURL(url); } }, { once: true });
      void audio.play();
    }).catch(() => {});
    return stop;
  }
  if (name === 'none') return stop;
  const a = ctx();
  if (!a) return stop;
  const v = Math.max(0.01, Math.min(1, volume)) * 0.35;
  const play = (o: number) => {
    if (stopped) return;
    const add = (osc: OscillatorNode) => {
      activeOscillators.push(osc);
      osc.addEventListener('ended', () => {
        const i = activeOscillators.indexOf(osc);
        if (i >= 0) activeOscillators.splice(i, 1);
      }, { once: true });
    };
    switch (name) {
      case 'chime':
        add(tone(a, 880, o, 0.5, v));
        add(tone(a, 1320, o + 0.15, 0.6, v));
        break;
      case 'bell':
        add(tone(a, 660, o, 1.0, v, 'triangle'));
        add(tone(a, 1320, o, 0.6, v * 0.4));
        break;
      case 'alarm':
        for (let i = 0; i < 4; i++) add(tone(a, 1000, o + i * 0.2, 0.12, v, 'square'));
        break;
      case 'ping':
        add(tone(a, 1760, o, 0.25, v));
        break;
      case 'siren': {
        const osc = tone(a, 600, o, 1.0, v, 'sawtooth');
        add(osc);
        osc.frequency.linearRampToValueAtTime(1200, a.currentTime + o + 0.5);
        osc.frequency.linearRampToValueAtTime(600, a.currentTime + o + 1.0);
        break;
      }
      default:
        add(tone(a, 880, o, 0.6, v));
    }
  };
  if (repeat < 0) {
    const loop = () => {
      if (stopped) return;
      play(0);
      loopTimer = window.setTimeout(loop, 1400);
    };
    play(0);
    loopTimer = window.setTimeout(loop, 1400);
  } else {
    for (let r = 0; r < Math.max(1, repeat); r++) play(r * 1.2);
  }
  const originalStop = stop;
  return () => {
    if (loopTimer !== undefined) clearTimeout(loopTimer);
    originalStop();
  };
}

const activeAudio = new Set<HTMLAudioElement>();

export function stopAllSounds() {
  activeAudio.forEach((audio) => { audio.pause(); audio.currentTime = 0; });
  activeAudio.clear();
  if (ac?.state === 'running') void ac.suspend();
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission()) === 'granted';
}

export function notify(title: string, body: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, icon: `${import.meta.env.BASE_URL}favicon.svg`, tag: title + body });
  } catch {
    /* ignore */
  }
}
