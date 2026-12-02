#!/usr/bin/env node
/* Server-side alert check (GitHub Actions cron, every ~5 min).
   Reads alerts-server.json, fetches live prices from Binance/OKX public APIs,
   detects crossings since the last check, marks alerts triggered, and
   pushes notifications to ntfy. Writes the updated state back to the file. */
const fs = require('fs');

const FILE = 'alerts-server.json';

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'freetrading-alerts' } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
  return r.json();
}

async function priceBinance(pair) {
  const d = await fetchJson('https://api.binance.com/api/v3/ticker/price?symbol=' + encodeURIComponent(pair));
  return parseFloat(d.price);
}

async function priceOkx(inst) {
  const d = await fetchJson('https://www.okx.com/api/v5/market/ticker?instId=' + encodeURIComponent(inst));
  return parseFloat(d.data[0].last);
}

async function currentPrice(symbol) {
  const parts = symbol.split(':');
  const ex = parts[0];
  const raw = parts[1];
  const binancePair = ex === 'BINANCE' ? raw : raw.replace(/-/g, '');
  const okxInst = ex === 'OKX' ? raw : raw.replace(/(USDT|USDC|BUSD|BTC|ETH|BNB)$/, '-$1');
  const tries = ex === 'BINANCE'
    ? [() => priceBinance(binancePair), () => priceOkx(okxInst)]
    : [() => priceOkx(okxInst), () => priceBinance(binancePair)];
  let err;
  for (const t of tries) {
    try { return await t(); } catch (e) { err = e; }
  }
  throw err;
}

function ntfyHeader(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}

async function ntfy(topic, title, message, tags) {
  const body = [
    'Title: ' + ntfyHeader(title),
    'Priority: 3',
    'Tags: ' + tags,
    'Click: https://esmail0karimi.github.io/FreeTrading/',
    '',
    message,
  ].join('\n');
  const r = await fetch('https://ntfy.sh/' + topic, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body,
  });
  if (!r.ok) throw new Error('ntfy HTTP ' + r.status);
}

(async () => {
  const state = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const alerts = state.alerts ?? [];
  const lastPrices = state.lastPrices ?? {};
  const triggered = [];
  let checked = 0;

  for (const a of alerts) {
    if (!a.active) continue;
    let price;
    try {
      price = await currentPrice(a.symbol);
    } catch (e) {
      console.warn('price fail ' + a.symbol + ': ' + e.message);
      continue;
    }
    checked++;
    const prev = lastPrices[a.symbol];
    if (typeof prev === 'number' && isFinite(prev) && prev > 0) {
      const up = prev < a.price && price >= a.price;
      const down = prev > a.price && price <= a.price;
      const hit = a.cond === 'above' ? up : a.cond === 'below' ? down : up || down;
      if (hit) {
        a.triggeredAt = Date.now();
        if (a.once !== false) a.active = false;
        triggered.push({ a, price });
      }
    }
    lastPrices[a.symbol] = price;
  }

  for (const { a, price } of triggered) {
    const sym = a.symbol.split(':').pop().replace(/-/g, '');
    const condText = a.cond === 'above' ? 'crossed above' : a.cond === 'below' ? 'crossed below' : 'crossed';
    const msg = (a.message || sym + ' ' + condText + ' {price}')
      .replace('{price}', String(a.price));
    try {
      await ntfy(
        state.topic,
        'Alert: ' + sym + ' @ ' + a.price + ' (price ' + price + ')',
        msg,
        a.cond === 'below' ? 'downwards_trend,alarm' : 'upwards_trend,alarm',
      );
      console.log('notified: ' + a.symbol + ' @ ' + a.price);
    } catch (e) {
      console.warn('ntfy fail: ' + e.message);
    }
  }

  state.alerts = alerts;
  state.lastPrices = lastPrices;
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
  console.log('checked ' + checked + ' active alerts, ' + triggered.length + ' triggered');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
