/* arcus-push/index.cjs
 *
 * Runs in GitHub Actions (public repo => free minutes). It mirrors the FreeTrading
 * crypto part of arcus-alert's checkArcusAlerts: it reads the alerts the FreeTrading
 * web app wrote to the shared arcus-alert Firestore, detects price crossings, and
 * pushes to the Arcus app on the phone via FCM.
 *
 * It only writes to its OWN state doc (users/{uid}/appData/ftCron) so it never
 * interferes with the Arcus function's state or the web app's appData/state.
 *
 * Requires env FIREBASE_SERVICE_ACCOUNT_JSON (a private-key JSON from the
 * arcus-alert Firebase project). Without it, this exits 0 and does nothing.
 */
const svc = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!svc) {
  console.log("FIREBASE_SERVICE_ACCOUNT_JSON not set. Add the GitHub secret and this job activates. Nothing to do.");
  process.exit(0);
}

// Only reached once the secret is present.
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

let sa;
try { sa = JSON.parse(svc); }
catch (e) { console.error("Invalid FIREBASE_SERVICE_ACCOUNT_JSON:", e.message); process.exit(1); }

const cred = cert(sa);
initializeApp({ credential: cred });
const db = getFirestore();
const messaging = getMessaging();

/* ---------------- price sources (mirrors arcus-alert functions/index.js) ---------------- */
async function priceBinance(pair) {
  const r = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=" + encodeURIComponent(pair), {
    headers: { Accept: "application/json", "User-Agent": "arcus-alerts" },
  });
  if (!r.ok) throw new Error("binance HTTP " + r.status);
  const d = await r.json();
  return parseFloat(d.price);
}
async function priceOkx(inst) {
  const r = await fetch("https://www.okx.com/api/v5/market/ticker?instId=" + encodeURIComponent(inst), {
    headers: { Accept: "application/json", "User-Agent": "arcus-alerts" },
  });
  if (!r.ok) throw new Error("okx HTTP " + r.status);
  const d = await r.json();
  const p = d && d.data && d.data[0] ? parseFloat(d.data[0].last) : NaN;
  if (!Number.isFinite(p)) throw new Error("okx no last");
  return p;
}
async function priceArcus(market) {
  const r = await fetch("https://api.arcus.xyz/v1/prices", {
    headers: { Accept: "application/json", "User-Agent": "arcus-alerts" },
  });
  if (!r.ok) throw new Error("arcus HTTP " + r.status);
  const d = await r.json();
  const want = String(market).toUpperCase();
  for (const key of Object.keys(d)) {
    const o = d[key];
    if (o && o.marketDisplayName && o.marketDisplayName.toUpperCase() === want) {
      const p = parseFloat(o.markPrice != null ? o.markPrice : o.oraclePrice);
      if (Number.isFinite(p)) return p;
    }
  }
  throw new Error("arcus market not found " + market);
}
async function cryptoPrice(symbol) {
  const parts = String(symbol).split(":");
  const ex = (parts[0] || "").toUpperCase();
  const raw = parts[1] || "";
  if (!ex || !raw) throw new Error("bad symbol " + symbol);
  if (ex === "ARCUS") return priceArcus(raw);
  const binancePair = ex === "BINANCE" ? raw : raw.replace(/-/g, "");
  const okxInst = ex === "OKX" ? raw : raw.replace(/(USDT|USDC|BUSD|BTC|ETH|BNB)$/, "-$1");
  const tries = ex === "BINANCE"
    ? [() => priceBinance(binancePair), () => priceOkx(okxInst)]
    : [() => priceOkx(okxInst), () => priceBinance(binancePair)];
  let err;
  for (const t of tries) { try { return await t(); } catch (e) { err = e; } }
  throw err;
}
function displaySymbol(symbol) {
  if (!symbol || !symbol.includes(":")) return symbol;
  const raw = symbol.split(":")[1] || symbol;
  if (raw.includes("-")) return raw;
  return raw.replace(/(USDT|USDC|BUSD|BTC|ETH|BNB|USD)$/, "/$1");
}

const FIRE_TTL = 30 * 86400000; // keep "once" memory for 30 days, then prune

/* ---------------- main ---------------- */
(async () => {
  const users = await db.collection("users").get();

  if (users.size === 0) {
    const projectId = sa.project_id || "?";
    console.log("DEBUG users=0 project_id=" + projectId);
    try {
      const tok = await cred.getAccessToken();
      const r = await fetch("https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(projectId) + "/databases/(default)/documents", {
        headers: { Authorization: "Bearer " + tok.accessToken },
      });
      const j = await r.json();
      console.log("DEBUG top-level collections=[" + (j.collectionIds || []).join(", ") + "]");
    } catch (e) { console.log("DEBUG list collections failed: " + e.message); }
    try {
      const probe = await db.doc("users/x5uLBHvzOdcHEaVur4XJkhodcdy2/appData/state").get();
      const pd = probe.exists ? probe.data() : null;
      console.log("DEBUG probe state exists=" + probe.exists + " levels=" + (pd ? (pd.levels || []).length : "n/a"));
    } catch (e) { console.log("DEBUG probe failed: " + e.message); }
  }

  // Test mode: send a one-time push to every device and exit (verify the phone path).
  if (process.env.ARCUS_TEST_PING === "1") {
    let n = 0;
    for (const userDoc of users.docs) {
      const ds = await userDoc.ref.collection("devices").get();
      const tokens = ds.docs.map(d => String(d.data().token || d.id)).filter(Boolean);
      if (!tokens.length) { console.log("TEST user " + userDoc.id + " has no devices"); continue; }
      await messaging.sendEachForMulticast({
        tokens,
        data: { title: "FreeTrading test", body: "FreeTrading to Arcus pipeline is working" },
        android: { priority: "high" },
      });
      n += tokens.length;
      console.log("TEST pinged " + tokens.length + " device(s) for user " + userDoc.id);
    }
    console.log("TEST done, total pinged=" + n);
    process.exit(0);
  }

  // 1) Collect every active FreeTrading crypto symbol (EX:SYM) across all users, fetch once.
  const cryptoSyms = new Set();
  const userLevels = new Map(); // uid -> levels[]
  for (const userDoc of users.docs) {
    const snap = await userDoc.ref.collection("appData").doc("state").get();
    const levels = (snap.data() || {}).levels || [];
    userLevels.set(userDoc.id, levels);
    for (const l of levels) {
      if (!l || l.enabled === false) continue;
      const sym = String(l.symbol || "").toUpperCase();
      if (sym.includes(":")) cryptoSyms.add(sym);
    }
  }

  const cryptoPrices = {};
  for (const sym of cryptoSyms) {
    try { cryptoPrices[sym] = await cryptoPrice(sym); }
    catch (e) { console.warn("crypto price fail " + sym + ": " + e.message); }
  }

  let total = 0;
  for (const userDoc of users.docs) {
    const levels = userLevels.get(userDoc.id) || [];
    const myLevels = levels.filter(l => l && l.enabled !== false && String(l.symbol || "").toUpperCase().includes(":"));
    if (!myLevels.length) continue;

    const deviceSnap = await userDoc.ref.collection("devices").get();
    const tokens = deviceSnap.docs.map(d => String(d.data().token || d.id)).filter(Boolean);
    console.log("user " + userDoc.id + " cryptoLevels=" + myLevels.length + " devices=" + tokens.length);

    const cronRef = userDoc.ref.collection("appData").doc("ftCron");
    const newFired = await db.runTransaction(async tx => {
      const snap = await tx.get(cronRef);
      const state = snap.exists ? (snap.data() || {}) : {};
      const lastPrices = { ...(state.lastPrices || {}) };
      const fired = { ...(state.fired || {}) };
      const out = [];

      for (const level of myLevels) {
        const symbol = String(level.symbol || "").toUpperCase();
        const target = Number(level.price);
        const current = cryptoPrices[symbol];
        if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(current)) continue;

        const previous = Number(lastPrices[symbol]);
        const mode = String(level.mode || "CROSS").toUpperCase();
        const dir = String(level.dir || "cross").toLowerCase();
        let hit = false;
        if (mode === "NEAR") {
          const threshold = Math.max(0, Number(level.nearPct ?? 0.1));
          hit = Math.abs(current - target) / target * 100 <= threshold;
        } else if (Number.isFinite(previous)) {
          const up = previous < target && current >= target;
          const down = previous > target && current <= target;
          const exact = current === target;
          hit = dir === "above" ? (up || exact) : dir === "below" ? (down || exact) : (up || down || exact);
        }

        const key = String(level.id || (symbol + "@" + target));
        const isOnce = level.once !== false;
        if (hit && !(isOnce && fired[key])) {
          if (isOnce) fired[key] = Date.now();
          out.push({ symbol, target, current, message: level.message || undefined });
        }
        lastPrices[symbol] = current;
      }

      const cutoff = Date.now() - FIRE_TTL;
      for (const k of Object.keys(fired)) if (fired[k] < cutoff) delete fired[k];

      tx.set(cronRef, { lastPrices, fired, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return out;
    });

    if (!newFired.length) continue;

    if (!tokens.length) { console.log("user " + userDoc.id + " fired but has no devices"); continue; }

    for (const alert of newFired) {
      const sym = displaySymbol(alert.symbol);
      const custom = alert.message ? String(alert.message).replace("{price}", String(alert.target)) : null;
      const message = {
        tokens,
        data: {
          title: "Arcus Alert · " + sym,
          body: custom || (sym + " crossed " + alert.target + " · Current " + alert.current),
          symbol: sym,
          target: String(alert.target),
          current: String(alert.current),
        },
        android: { priority: "high" },
      };
      try {
        const resp = await messaging.sendEachForMulticast(message);
        total += resp.successCount;
        console.log("pushed " + resp.successCount + "/" + (resp.failureCount || 0) + " for " + sym);
      } catch (error) {
        console.error("FCM delivery failed", error.message);
      }
    }
  }

  console.log("done. totalFired=" + total + " users=" + users.size + " cryptoSyms=" + cryptoSyms.size);
  process.exit(0);
})().catch(e => { console.error("ERROR", e); process.exit(1); });
