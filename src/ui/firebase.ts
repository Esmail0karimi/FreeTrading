// Firebase access for the shared "arcus-alert" project (same backend the Arcus
// Alert Android app uses). FreeTrading signs in with the user's Arcus account so
// its alerts can be delivered to their phone through the Arcus app.
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import type { Alert } from './alerts';

const firebaseConfig = {
  apiKey: 'AIzaSyA4eRekhLCoY-MtBtapmVJcln5s987Ssro',
  authDomain: 'arcus-alert.firebaseapp.com',
  projectId: 'arcus-alert',
  storageBucket: 'arcus-alert.firebasestorage.app',
  messagingSenderId: '248498715281',
  appId: '1:248498715281:web:45fcd1ff7c3c1b827fdd30',
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

export { auth, db, type User };

export function arcusSignOut(): Promise<void> {
  return signOut(auth);
}

/** Map one FreeTrading alert to an Arcus "level" (the schema the Arcus engine reads). */
export function toArcusLevel(a: Alert) {
  return {
    id: a.id,
    symbol: a.symbol, // "BINANCE:BTCUSDT" / "OKX:BTC-USDT" — the Arcus engine parses EX:SYM
    price: a.price,
    mode: 'CROSS',
    dir: a.cond, // 'above' | 'below' | 'cross' — used for directional crossing
    nearPct: 0.1,
    enabled: a.active,
    once: a.once,
    source: 'freetrading',
    // Firestore rejects `undefined`; only include a message when the user set one.
    ...(a.message ? { message: a.message } : {}),
  };
}

export function arcusStateRef(uid: string) {
  return doc(db, 'users', uid, 'appData', 'state');
}

/** Overwrite the cloud `levels` with the currently-active alerts. */
export async function pushArcusLevels(uid: string, alerts: Alert[]): Promise<void> {
  const levels = alerts.filter((a) => a.active).map(toArcusLevel);
  // Ensure the parent doc users/{uid} has a top-level field so it shows up in
  // collection("users") queries (both the app's sync and the checker enumerate users this way).
  await setDoc(doc(db, 'users', uid), { syncedAt: serverTimestamp() }, { merge: true });
  await setDoc(arcusStateRef(uid), { levels, schemaVersion: 1, updatedAt: serverTimestamp() }, { merge: true });
}

/**
 * Read the cloud `levels` (what the Arcus engine currently has).
 * Returns id → enabled. `enabled: false` means the phone already fired it.
 */
export async function readArcusLevels(uid: string): Promise<Map<string, boolean>> {
  const snap = await getDoc(arcusStateRef(uid));
  if (!snap.exists()) return new Map();
  const data = snap.data();
  const levels = (data?.levels as unknown[]) ?? [];
  const out = new Map<string, boolean>();
  for (const l of levels) {
    const id = String((l as any)?.id ?? '');
    if (id) out.set(id, (l as any)?.enabled !== false);
  }
  return out;
}

/** Latest heartbeat from the Arcus Android app (it pings ~every minute while running). */
export async function readPhoneState(uid: string): Promise<{ lastSeen: number; activeLevels: number } | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'appData', 'phoneState'));
    if (!snap.exists()) return null;
    const d = snap.data() as { lastSeen?: unknown; activeLevels?: unknown };
    let lastSeen = 0;
    if (typeof d.lastSeen === 'number') lastSeen = d.lastSeen;
    else if (d.lastSeen && typeof (d.lastSeen as { toMillis?: unknown }).toMillis === 'function') {
      lastSeen = (d.lastSeen as { toMillis: () => number }).toMillis();
    }
    return { lastSeen, activeLevels: Number(d.activeLevels ?? 0) };
  } catch {
    return null;
  }
}

export function onArcusAuthChanged(cb: (user: User | null) => void) {
  return onAuthStateChanged(auth, cb);
}

export function arcusSignIn(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}
export function arcusSignUp(email: string, password: string) {
  return createUserWithEmailAndPassword(auth, email.trim(), password);
}
export function arcusUser(): User | null {
  return auth.currentUser;
}
