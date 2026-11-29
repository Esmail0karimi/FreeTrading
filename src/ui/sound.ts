/** Alert sounds synthesized with WebAudio (no assets). */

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

export function playSound(name: string, volume = 0.6, repeat = 1) {
  if (name === 'none') return;
  const a = ctx();
  if (!a) return;
  const v = Math.max(0.01, Math.min(1, volume)) * 0.35;
  for (let r = 0; r < Math.max(1, repeat); r++) {
    const o = r * 1.2;
    switch (name) {
      case 'chime':
        tone(a, 880, o, 0.5, v);
        tone(a, 1320, o + 0.15, 0.6, v);
        break;
      case 'bell':
        tone(a, 660, o, 1.0, v, 'triangle');
        tone(a, 1320, o, 0.6, v * 0.4);
        break;
      case 'alarm':
        for (let i = 0; i < 4; i++) tone(a, 1000, o + i * 0.2, 0.12, v, 'square');
        break;
      case 'ping':
        tone(a, 1760, o, 0.25, v);
        break;
      case 'siren': {
        const osc = tone(a, 600, o, 1.0, v, 'sawtooth');
        osc.frequency.linearRampToValueAtTime(1200, a.currentTime + o + 0.5);
        osc.frequency.linearRampToValueAtTime(600, a.currentTime + o + 1.0);
        break;
      }
      default:
        tone(a, 880, o, 0.6, v);
    }
  }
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
