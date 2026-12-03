/* 每日振幅與週選價平和分布、均值回歸的純邏輯測試（含真實資料檢查）。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acfLog, regimePersist } from '../src/lib/ampDist.ts';

test('acfLog／regimePersist（12-03：波動群聚，高波動期延續）', () => {
  // 前 200 天振幅 1、接著 100 天振幅 4（高波動期）、再 200 天振幅 1
  const xs = [...Array(200).fill(1), ...Array(100).fill(4), ...Array(200).fill(1)];
  const acf = acfLog(xs, [1, 20]);
  assert.ok(acf[0][1] > 0.9, '連續的高波動期 → 隔 1 天相關性很高');
  assert.ok(acf[1][1] > 0.5, '隔 20 天仍高');
  const p = regimePersist(xs, 2, 20, [20, 60]);
  assert.ok(p && p.days > 0);
  assert.ok(p.after[0][1] > p.longMean, '高波動期之後 20 天平均仍高於長期平均');
  assert.equal(regimePersist([1, 2, 3], 2, 20, [20]), null, '樣本不足回 null');
});
import { readFileSync, existsSync } from 'node:fs';

import {
  ar1Log, buildAmpFromSeries, buildTrendPoints, computeAtmDist, moments, normalityVerdict, pctRank, quantile,
  type AmpData,
} from '../src/lib/ampDist.ts';
import type { NextdayData, NextPoint } from '../src/lib/nextday.ts';
import type { AtmData, AtmRow } from '../src/lib/atm.ts';

function mkSeries(ampsPct: number[]): NextPoint[] {
  const out: NextPoint[] = [];
  let prev = 20000;
  for (let i = 0; i < ampsPct.length; i++) {
    const span = prev * (ampsPct[i] / 100);
    const close = prev + (i % 2 === 0 ? span * 0.1 : -span * 0.1);
    const h = close + span * 0.5;
    const l = h - span;
    const day = new Date(Date.UTC(2025, 0, 2 + i)).toISOString().slice(0, 10);
    out.push({
      d: day, b: prev, h, l, c: close, r: 'n',
      u95: prev * 1.03, d95: prev * 0.97, u99: prev * 1.05, d99: prev * 0.95,
    });
    prev = close;
  }
  // 最後一列加上明天預估（f=1），應被排除
  out.push({
    d: '2026-12-03', b: prev, r: 'n', f: 1,
    u95: prev * 1.03, d95: prev * 0.97, u99: prev * 1.05, d99: prev * 0.95,
  });
  return out;
}

test('分位數、動差與 Jarque-Bera', () => {
  const xs = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(quantile(xs, 0.5), 50.5);
  const m = moments(xs);
  assert.ok(Math.abs(m.mean - 50.5) < 1e-3);
  assert.ok(Math.abs(m.skew) < 1e-3);
  assert.ok(m.kurt < -1.0);
  assert.ok(Math.abs(m.jbP - Math.exp(-m.jb / 2)) < 1e-4);
  assert.equal(pctRank([1, 2, 3, 4], 3), 62.5);
});

test('對數 AR(1) 與半衰期計算', () => {
  // 固定種子線性同餘產生器，確保測試完全可重現
  let seed = 42;
  const randn = () => {
    const u1 = ((seed = (seed * 1664525 + 1013904223) >>> 0) + 1) / 4294967297;
    const u2 = ((seed = (seed * 1664525 + 1013904223) >>> 0) + 1) / 4294967297;
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  let y = 0;
  const xs: number[] = [];
  for (let i = 0; i < 2000; i++) {
    y = 0.5 * y + randn() * 0.35;
    xs.push(Math.exp(0.1 + y));
  }
  const r = ar1Log(xs);
  assert.equal(r.n, 1999);
  assert.ok(r.ar1 !== null && Math.abs(r.ar1 - 0.5) < 0.06, `ar1=${r.ar1}`);
  assert.ok(r.halfLife !== null && Math.abs(r.halfLife - 1.0) < 0.2, `halfLife=${r.halfLife}`);
});

test('buildAmpFromSeries：排除 f=1 並正確建立直方圖、五等分與備援旗標', () => {
  const amps = Array.from({ length: 120 }, (_, i) => 0.5 + ((i * 37) % 19) * 0.2);
  amps[amps.length - 1] = 4.2;
  const amp = buildAmpFromSeries(mkSeries(amps));
  assert.ok(amp);
  assert.equal(amp.meta.fallback, true);
  assert.equal(amp.meta.days, 120);
  assert.ok(Math.abs(amp.today.amp - 4.2) < 0.05);
  assert.equal(amp.today.quintileAll, 5);
  const sumHist = amp.all.hist.counts.reduce((a, b) => a + b, 0) + amp.all.hist.overflow;
  assert.equal(sumHist, 120);
  const sumQ = amp.all.reversion.quintiles.reduce((a, q) => a + q.n, 0);
  assert.equal(sumQ, 119);
  const v = normalityVerdict(amp.all.normality.raw, amp.all.normality.log);
  assert.ok(v.headline.length > 0 && v.detail.length > 0);
});

test('buildTrendPoints：先算 20 日均線再切片，長序列分桶保留極大值', () => {
  const days: Array<[string, number, number]> = Array.from({ length: 600 }, (_, i) => {
    const d = new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
    return [d, i === 400 ? 7.5 : 1.0, 0.5];
  });
  const y1 = buildTrendPoints(days, '1y', 320);
  assert.equal(y1.length, 250);
  assert.equal(y1[0].ma20, 1.0, '切片第一天應沿用前面資料算出 20 日均線');

  const allPts = buildTrendPoints(days, 'all', 100);
  assert.equal(allPts.length, 100);
  assert.ok(allPts.some(p => p.ampMax === 7.5), '分桶後仍應保留單日極大振幅');
});

test('computeAtmDist：只取 r=0、依 dte 0–7 分組並計算今日分位與打穿率', () => {
  const rows: AtmRow[] = [
    // wed 歷史
    { d: '2026-11-23', s: 'wed', r: 0, c: '202611W4', e: '2026-11-25', dte: 2, k: 37000, call: 400, put: 400, diff: 0, sum: 800, pairs: 100, thin: 0 },
    { d: '2026-11-23', s: 'wed', r: 1, c: '202612W1', e: '2026-12-02', dte: 9, k: 37000, call: 9999, put: 9999, diff: 0, sum: 19998, pairs: 100, thin: 0 },
    { d: '2026-11-24', s: 'wed', r: 0, c: '202611W4', e: '2026-11-25', dte: 1, k: 38000, call: 250, put: 250, diff: 0, sum: 500, pairs: 100, thin: 0 },
    { d: '2026-11-25', s: 'wed', r: 0, c: '202611W4', e: '2026-11-25', dte: 0, k: 38200, call: 5, put: 5, diff: 0, sum: 10, pairs: 80, thin: 0 },
    { d: '2026-11-25', s: 'wed', r: 1, c: '202612W1', e: '2026-12-02', dte: 7, k: 38200, call: 600, put: 600, diff: 0, sum: 1200, pairs: 100, thin: 0 },
    // fri
    { d: '2026-11-25', s: 'fri', r: 0, c: '202611F4', e: '2026-11-27', dte: 2, k: 38000, call: 500, put: 500, diff: 0, sum: 1000, pairs: 100, thin: 0 },
  ];
  const atm: AtmData = {
    meta: { updated: '2026-11-25', latest: '2026-11-25', days: 3, counts: { wed: 3, fri: 1 }, minPairs: 20, source: 'test', note: '', errors: [] },
    rows,
    taiex: { '2026-11-23': 40000, '2026-11-24': 40000, '2026-11-25': 40000 },
  };
  // 2026-11-25 結算價 41000：相對 11-23(40000) 移動 1000 > 價平和 800（被打穿）；相對 11-24(40000) 移動 1000 > 500（被打穿）
  const dist = computeAtmDist(atm, { '2026-11-25': 41000 });
  assert.ok(dist);
  const d2 = dist.wed.byDte.find(x => x.dte === 2)!;
  assert.equal(d2.n, 1);
  assert.equal(d2.mean, 2.0);               // 800 / 40000 = 2.00%，r=1 不得混入
  assert.equal(d2.breachN, 1);
  assert.equal(d2.breachRate, 1);
  assert.equal(d2.medianMoveRatio, 1.25);   // 1000 / 800 = 1.25
  assert.equal(dist.wed.today?.isExpiry, true);
  assert.equal(dist.wed.today?.nextContract?.contract, '202612W1');
  assert.equal(dist.fri.today?.pct, 2.5);   // 1000 / 40000 = 2.50%
  assert.equal(dist.fri.today?.isExpiry, false);
});

const NEXTDAY_PATH = new URL('../public/data/nextday.json', import.meta.url);
const ATM_PATH = new URL('../public/data/atm.json', import.meta.url);
const SETTLE_PATH = new URL('../public/data/settle.json', import.meta.url);
const AMP_PATH = new URL('../public/data/amp.json', import.meta.url);

test('真實資料：nextday.series 備援與 atm.json 價平和分布可正常計算', {
  skip: (!existsSync(NEXTDAY_PATH) || !existsSync(ATM_PATH)) && '缺少 nextday.json 或 atm.json',
}, () => {
  const nd = JSON.parse(readFileSync(NEXTDAY_PATH, 'utf8')) as NextdayData;
  const amp = buildAmpFromSeries(nd.series);
  assert.ok(amp && amp.meta.days >= 400);
  assert.ok(amp.all.mean > 0.5 && amp.all.mean < 5);
  assert.ok(amp.all.reversion.ar1 !== null && amp.all.reversion.ar1 > 0 && amp.all.reversion.ar1 < 1);
  assert.ok(amp.all.reversion.halfLife !== null && amp.all.reversion.halfLife > 0);
  // 最高五等分隔日應明顯回落
  const q5 = amp.all.reversion.quintiles[4];
  assert.ok(q5.nextMean < q5.curMean, `最高組隔日應回落：${q5.curMean} -> ${q5.nextMean}`);

  const atm = JSON.parse(readFileSync(ATM_PATH, 'utf8')) as AtmData;
  const settles: Record<string, number> = {};
  if (existsSync(SETTLE_PATH)) {
    const sdoc = JSON.parse(readFileSync(SETTLE_PATH, 'utf8')) as { rows?: Array<{ d: string; settle: number; fsp?: number }> };
    for (const r of sdoc.rows ?? []) settles[r.d] = r.fsp && r.fsp > 0 ? r.fsp : r.settle;
  }
  const dist = computeAtmDist(atm, settles);
  assert.ok(dist && dist.wed.tradingDays > 100 && dist.fri.tradingDays > 100);
  assert.ok(dist.wed.byDte.length >= 4 && dist.fri.byDte.length >= 4);
  assert.ok(dist.wed.overallBreach.n > 50 && dist.fri.overallBreach.n > 50);
});

test('真實資料：amp.json（2000 年起完整資料）結構與合理範圍', {
  skip: !existsSync(AMP_PATH) && '尚未產生 amp.json',
}, () => {
  const amp = JSON.parse(readFileSync(AMP_PATH, 'utf8')) as AmpData;
  assert.ok(amp.meta.days > 5000, `全期應超過 5000 天，實得 ${amp.meta.days}`);
  assert.equal(amp.days.length, amp.meta.days);
  assert.ok(amp.all.normality.raw.skew > amp.all.normality.log.skew, '原始振幅應比取對數更右偏');
  assert.ok(amp.all.normality.raw.jb > amp.all.normality.log.jb, '取對數後應更接近常態');
  assert.ok(amp.all.reversion.ar1 !== null && amp.all.reversion.ar1 > 0 && amp.all.reversion.ar1 < 1);
  assert.ok(amp.all.reversion.halfLife !== null && amp.all.reversion.halfLife > 0);
  assert.ok(amp.all.reversion.quintiles[4].nextMean < amp.all.reversion.quintiles[4].curMean);
});
