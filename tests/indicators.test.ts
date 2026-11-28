// Indicator math tests (run with: npm test). Uses the TS source through a tiny transpile step via Node's type stripping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sma, ema, rsi, macd, bollinger, heikinAshi } from '../src/engine/indicators.ts';

const close = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

test('sma', () => {
  const r = sma(close, 3);
  assert.equal(r[1], null);
  assert.equal(r[2], 2);
  assert.equal(r[9], 9);
});

test('ema seeds with sma and converges', () => {
  const r = ema(close, 3);
  assert.equal(r[2], 2);
  assert.equal(r[3], 3);
  assert.ok(Math.abs(r[9] - 9) < 1e-9);
});

test('rsi of a monotonic uptrend is 100', () => {
  const r = rsi(close, 3);
  assert.equal(r[9], 100);
  assert.equal(r[0], null);
});

test('rsi is bounded', () => {
  const s = Array.from({ length: 200 }, (_, i) => 100 + Math.sin(i / 3) * 10);
  for (const v of rsi(s, 14)) if (v !== null) assert.ok(v >= 0 && v <= 100);
});

test('macd histogram = line - signal', () => {
  const s = Array.from({ length: 100 }, (_, i) => 50 + Math.sin(i / 5) * 5 + i * 0.1);
  const m = macd(s, 12, 26, 9);
  const i = 80;
  assert.ok(Math.abs(m.hist[i] - (m.line[i] - m.signal[i])) < 1e-12);
});

test('bollinger symmetric around basis', () => {
  const s = [2, 4, 4, 4, 5, 5, 7, 9];
  const b = bollinger(s, 8, 2);
  assert.equal(b.mid[7], 5);
  assert.equal(b.upper[7], 9);
  assert.equal(b.lower[7], 1);
});

test('heikin ashi close is OHLC average', () => {
  const ha = heikinAshi([{ time: 0, open: 1, high: 4, low: 0, close: 3, volume: 1 }]);
  assert.equal(ha[0].close, 2);
  assert.equal(ha[0].open, 2);
});
