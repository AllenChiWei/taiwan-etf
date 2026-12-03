/* 每日振幅與週選價平和的分布、均值回歸統計（#/nextday 新區塊）。純函式，沒有 React。
 *
 * - 每日振幅主資料由 scripts/fetch_nextday.py 預先算好寫入 app/public/data/amp.json（2000 年起）。
 *   若 amp.json 尚未產生（404），buildAmpFromSeries() 可直接由 nextday.series（近 500 天）算出相同結構當備援。
 * - 週選價平和資料量少（~234 天），直接由 atm.json（r=0）＋ settle.json 在前端計算分布、今日分位、
 *   去時間衰減後的對數 AR(1) 均值回歸，以及實際到期走幅對價平和的打穿率。 */

import type { NextPoint } from './nextday.ts';
import type { AtmData, AtmRow, Series } from './atm.ts';

export interface AmpMoments {
  mean: number;
  sd: number;
  skew: number;
  /** 超額峰態（常態分布為 0） */
  kurt: number;
  /** Jarque-Bera 檢定統計量 */
  jb: number;
  /** 卡方(df=2) 精確 p-value = exp(-JB/2) */
  jbP: number;
}

export interface AmpQuantiles {
  p5: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
}

export interface AmpQuintile {
  q: number;
  label: string;
  lo: number;
  hi: number;
  n: number;
  curMean: number;
  nextMean: number;
  nextMedian: number;
}

export interface AmpHist {
  step: number;
  max: number;
  counts: number[];
  overflow: number;
  curve: {
    step: number;
    x0: number;
    norm: number[];
    lognorm: number[];
  };
}

export interface AmpPeriodStats {
  n: number;
  from: string;
  to: string;
  mean: number;
  median: number;
  sd: number;
  skew: number;
  kurt: number;
  quantiles: AmpQuantiles;
  normality: {
    raw: AmpMoments;
    log: AmpMoments;
  };
  hist: AmpHist;
  reversion: {
    n: number;
    ar1: number | null;
    r2: number | null;
    halfLife: number | null;
    cuts: number[];
    quintiles: AmpQuintile[];
    /** 對數振幅在各落後天數的自相關 [[lag, r], …]（2026-12-03：只看隔一天的半衰期會誤導，波動延續很久） */
    acf?: [number, number][];
    /** 高波動期延續：window 日均 ≥ 長期平均×mult 的日子，之後 N 天的平均振幅 */
    persist?: AmpPersist | null;
  };
}

export interface AmpPersist { mult: number; window: number; thr: number; days: number; longMean: number; after: [number, number][] }

/** 對數振幅各落後天數的自相關（同 fetch_nextday.amp_acf_log）。 */
export function acfLog(xs: number[], lags: number[] = [1, 5, 20, 60, 120]): [number, number][] {
  const lx = xs.filter(x => x > 0).map(x => Math.log(x));
  const out: [number, number][] = [];
  for (const lag of lags) {
    const n = lx.length - lag;
    if (n < 30) continue;
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += lx[i]; mb += lx[i + lag]; }
    ma /= n; mb /= n;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < n; i++) {
      const p = lx[i] - ma, q = lx[i + lag] - mb;
      sab += p * q; saa += p * p; sbb += q * q;
    }
    if (saa > 0 && sbb > 0) out.push([lag, Math.round((sab / Math.sqrt(saa * sbb)) * 1000) / 1000]);
  }
  return out;
}

/** 高波動期延續（同 fetch_nextday.amp_regime_persist；事後歷史統計，日子會重疊）。 */
export function regimePersist(xs: number[], mult = 2, window = 20, ahead: number[] = [20, 60]): AmpPersist | null {
  const n = xs.length, maxA = Math.max(...ahead);
  if (n < window + maxA + 10) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const thr = mean * mult;
  let run = 0;
  for (let i = 0; i < window; i++) run += xs[i];
  const idx: number[] = [];
  for (let i = window - 1; i < n - maxA; i++) {
    if (i >= window) run += xs[i] - xs[i - window];
    if (run / window >= thr) idx.push(i);
  }
  const r2 = (v: number) => Math.round(v * 100) / 100;
  if (!idx.length) return { mult, window, thr: r2(thr), days: 0, longMean: r2(mean), after: [] };
  const after: [number, number][] = ahead.map(k => {
    let s = 0;
    for (const i of idx) { let t = 0; for (let j = i + 1; j <= i + k; j++) t += xs[j]; s += t / k; }
    return [k, r2(s / idx.length)];
  });
  return { mult, window, thr: r2(thr), days: idx.length, longMean: r2(mean), after };
}

export interface AmpData {
  meta: {
    updated: string;
    date: string;
    since: string;
    days: number;
    y5From: string;
    y5Days: number;
    source: string;
    formula: string;
    /** true = amp.json 尚未產生，暫由 nextday.series 近 500 日換算 */
    fallback?: boolean;
  };
  today: {
    date: string;
    amp: number;
    chg: number;
    ma20: number;
    ma60: number;
    pctAll: number | null;
    pct5y: number | null;
    quintileAll: number;
    quintile5y: number;
  };
  all: AmpPeriodStats;
  y5: AmpPeriodStats;
  /** [交易日, 振幅%, |收盤漲跌幅|%] */
  days: Array<[string, number, number]>;
}

export type TrendRange = '1y' | '5y' | 'all';

export interface TrendPoint {
  d: string;
  dEnd?: string;
  amp: number;
  ampMax: number;
  ampMin: number;
  chg: number;
  ma20: number | null;
  count: number;
}

export interface AtmDteStat {
  dte: number;
  n: number;
  mean: number;
  median: number;
  p10: number;
  p50: number;
  p90: number;
  /** 已到期、可核對打穿率的樣本數（dte=0 為 0） */
  breachN: number;
  /** 實際走幅 ÷ 價平和 > 1 的比例（價平和被打穿） */
  breachRate: number | null;
  /** 實際走幅 ÷ 價平和的中位數 */
  medianMoveRatio: number | null;
}

export interface AtmTodayPos {
  date: string;
  contract: string;
  expiry: string;
  dte: number;
  sum: number;
  index: number;
  /** 價平和 ÷ 加權指數收盤（%） */
  pct: number;
  /** 在歷史同 dte（r=0）中的百分位 */
  pctRank: number | null;
  sameDteN: number;
  isExpiry: boolean;
  /** 若今日 r=0 正好到期（dte=0），附上同日換倉後的 r=1 合約供對照 */
  nextContract?: {
    contract: string;
    expiry: string;
    dte: number;
    sum: number;
    pct: number;
  };
}

export interface AtmSeriesDist {
  series: Series;
  tradingDays: number;
  from: string | null;
  to: string | null;
  today: AtmTodayPos | null;
  byDte: AtmDteStat[];
  /** 扣除 √剩餘交易日 時間衰減後的對數 AR(1) 均值回歸（只用 r=0、1≤dte≤7） */
  reversion: {
    n: number;
    ar1: number | null;
    r2: number | null;
    halfLife: number | null;
  };
  overallBreach: {
    n: number;
    rate: number | null;
    medianRatio: number | null;
  };
}

export interface AtmDistResult {
  wed: AtmSeriesDist;
  fri: AtmSeriesDist;
}

const BIN_STEP = 0.25;
const BIN_MAX = 6.0;
const BINS = 24;
const CURVE_STEP = 0.1;
const CURVE_X0 = 0.05;
const CURVE_N = 60;
const QUINTILE_LABELS = ['最低 20%', '20–40%', '40–60%', '60–80%', '最高 20%'] as const;

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** 線性內插分位數（同 numpy 與 fetch_nextday.py 預設）。 */
export function quantile(xs: number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const k = (s.length - 1) * p;
  const f = Math.floor(k);
  const c = Math.min(f + 1, s.length - 1);
  return s[f] + (s[c] - s[f]) * (k - f);
}

/** 平均、樣本標準差、偏態、超額峰態、Jarque-Bera 與卡方(df=2) 精確 p-value。 */
export function moments(xs: number[]): AmpMoments {
  const n = xs.length;
  if (n < 2) return { mean: 0, sd: 0, skew: 0, kurt: 0, jb: 0, jbP: 1 };
  let sum = 0;
  for (const x of xs) sum += x;
  const mu = sum / n;
  let s2 = 0, s3 = 0, s4 = 0;
  for (const x of xs) {
    const d = x - mu;
    const d2 = d * d;
    s2 += d2;
    s3 += d2 * d;
    s4 += d2 * d2;
  }
  const m2 = s2 / n;
  const sd = Math.sqrt((m2 * n) / (n - 1));
  if (m2 <= 0) return { mean: round(mu, 4), sd: 0, skew: 0, kurt: 0, jb: 0, jbP: 1 };
  const skew = (s3 / n) / (m2 ** 1.5);
  const kurt = (s4 / n) / (m2 * m2) - 3;
  const jb = (n / 6) * (skew * skew + (kurt * kurt) / 4);
  const jbP = jb < 700 ? Math.exp(-jb / 2) : 0;
  return {
    mean: round(mu, 4),
    sd: round(sd, 4),
    skew: round(skew, 3),
    kurt: round(kurt, 3),
    jb: round(jb, 1),
    jbP: round(jbP, 6),
  };
}

/** 對數序列的一階自回歸 ln(x_{t+1}) = α + φ·ln(x_t) + ε 與半衰期 -ln(2)/ln(φ)。 */
export function ar1Log(xs: number[]): { n: number; ar1: number | null; r2: number | null; halfLife: number | null } {
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < xs.length - 1; i++) {
    if (xs[i] > 0 && xs[i + 1] > 0) pairs.push([Math.log(xs[i]), Math.log(xs[i + 1])]);
  }
  const n = pairs.length;
  if (n < 10) return { n, ar1: null, r2: null, halfLife: null };
  let sx = 0, sy = 0;
  for (const [x, y] of pairs) { sx += x; sy += y; }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pairs) {
    const dx = x - mx;
    const dy = y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0) return { n, ar1: 0, r2: 0, halfLife: null };
  const phi = sxy / sxx;
  const r2 = syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;
  const halfLife = phi > 0 && phi < 1 ? -Math.log(2) / Math.log(phi) : null;
  return {
    n,
    ar1: round(phi, 4),
    r2: round(r2, 4),
    halfLife: halfLife !== null ? round(halfLife, 2) : null,
  };
}

/** 中位百分位（0～100）。 */
export function pctRank(xs: number[], val: number): number | null {
  if (xs.length === 0) return null;
  let below = 0, equal = 0;
  for (const x of xs) {
    if (x < val) below++;
    else if (x === val) equal++;
  }
  return round(((below + 0.5 * equal) / xs.length) * 100, 1);
}

function quintileOf(val: number, cuts: number[]): number {
  for (let i = 0; i < cuts.length; i++) {
    if (val <= cuts[i]) return i + 1;
  }
  return 5;
}

function computePeriodStats(subDays: Array<[string, number, number]>): AmpPeriodStats {
  const amps = subDays.map(d => d[1]);
  const n = amps.length;
  const pos = amps.filter(a => a > 0);
  const logAmps = pos.map(a => Math.log(a));
  const rawM = moments(amps);
  const logM = moments(logAmps);

  const quantiles: AmpQuantiles = {
    p5: round(quantile(amps, 0.05), 2),
    p10: round(quantile(amps, 0.10), 2),
    p25: round(quantile(amps, 0.25), 2),
    p50: round(quantile(amps, 0.50), 2),
    p75: round(quantile(amps, 0.75), 2),
    p90: round(quantile(amps, 0.90), 2),
    p95: round(quantile(amps, 0.95), 2),
    p99: round(quantile(amps, 0.99), 2),
  };

  const counts = new Array<number>(BINS).fill(0);
  let overflow = 0;
  for (const a of amps) {
    if (a >= BIN_MAX) overflow++;
    else counts[Math.max(0, Math.min(BINS - 1, Math.floor(a / BIN_STEP)))]++;
  }

  const muR = amps.reduce((acc, v) => acc + v, 0) / n;
  const sdR = Math.sqrt(amps.reduce((acc, v) => acc + (v - muR) ** 2, 0) / Math.max(1, n - 1));
  const muL = logAmps.length ? logAmps.reduce((acc, v) => acc + v, 0) / logAmps.length : 0;
  const sdL = logAmps.length > 1
    ? Math.sqrt(logAmps.reduce((acc, v) => acc + (v - muL) ** 2, 0) / (logAmps.length - 1))
    : 0;
  const invRt2Pi = 1 / Math.sqrt(2 * Math.PI);
  const normCurve: number[] = [];
  const lognormCurve: number[] = [];
  for (let k = 0; k < CURVE_N; k++) {
    const xv = CURVE_X0 + k * CURVE_STEP;
    const ny = sdR > 0 ? (invRt2Pi / sdR) * Math.exp(-0.5 * ((xv - muR) / sdR) ** 2) : 0;
    const ly = sdL > 0 && xv > 0 ? (invRt2Pi / (xv * sdL)) * Math.exp(-0.5 * ((Math.log(xv) - muL) / sdL) ** 2) : 0;
    normCurve.push(round(ny, 4));
    lognormCurve.push(round(ly, 4));
  }

  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < n - 1; i++) pairs.push([amps[i], amps[i + 1]]);
  const curVals = pairs.map(p => p[0]);
  const cuts = curVals.length
    ? [0.2, 0.4, 0.6, 0.8].map(p => round(quantile(curVals, p), 2))
    : [0, 0, 0, 0];
  const buckets: Array<Array<[number, number]>> = [[], [], [], [], []];
  for (const [a0, a1] of pairs) {
    buckets[quintileOf(round(a0, 2), cuts) - 1].push([a0, a1]);
  }
  const loAll = curVals.length ? Math.min(...curVals) : 0;
  const hiAll = curVals.length ? Math.max(...curVals) : 0;
  const bounds: Array<[number, number]> = [
    [loAll, cuts[0]], [cuts[0], cuts[1]], [cuts[1], cuts[2]], [cuts[2], cuts[3]], [cuts[3], hiAll],
  ];
  const quintiles: AmpQuintile[] = buckets.map((grp, idx) => {
    const [loB, hiB] = bounds[idx];
    const cMean = grp.length ? round(grp.reduce((a, p) => a + p[0], 0) / grp.length, 2) : 0;
    const nMean = grp.length ? round(grp.reduce((a, p) => a + p[1], 0) / grp.length, 2) : 0;
    const nMed = grp.length ? round(quantile(grp.map(p => p[1]), 0.5), 2) : 0;
    return {
      q: idx + 1,
      label: QUINTILE_LABELS[idx],
      lo: round(loB, 2),
      hi: round(hiB, 2),
      n: grp.length,
      curMean: cMean,
      nextMean: nMean,
      nextMedian: nMed,
    };
  });

  const rev = ar1Log(amps);
  return {
    n,
    from: subDays[0][0],
    to: subDays[n - 1][0],
    mean: round(rawM.mean, 2),
    median: quantiles.p50,
    sd: round(rawM.sd, 2),
    skew: rawM.skew,
    kurt: rawM.kurt,
    quantiles,
    normality: { raw: rawM, log: logM },
    hist: {
      step: BIN_STEP,
      max: BIN_MAX,
      counts,
      overflow,
      curve: { step: CURVE_STEP, x0: CURVE_X0, norm: normCurve, lognorm: lognormCurve },
    },
    reversion: { ...rev, cuts, quintiles, acf: acfLog(amps), persist: regimePersist(amps) },
  };
}

/**
 * 備援：當 amp.json 尚未產生時，直接從 nextday.json 的 series（近 500 個已完成的交易日）
 * 算出與 amp.json 相同結構的統計，並標示 meta.fallback = true。
 */
export function buildAmpFromSeries(series: NextPoint[] | undefined): AmpData | null {
  if (!series || series.length < 30) return null;
  const rawDays: Array<[string, number, number]> = [];
  for (const p of series) {
    if (p.f || p.h === undefined || p.l === undefined || p.c === undefined || !(p.b > 0)) continue;
    rawDays.push([p.d, ((p.h - p.l) / p.b) * 100, (Math.abs(p.c - p.b) / p.b) * 100]);
  }
  if (rawDays.length < 30) return null;
  const stats = computePeriodStats(rawDays);
  const amps = rawDays.map(d => d[1]);
  const last = rawDays[rawDays.length - 1];
  const curA = round(last[1], 2);
  const ma20Slice = amps.slice(-20);
  const ma60Slice = amps.slice(-60);
  const ma20 = ma20Slice.reduce((a, v) => a + v, 0) / ma20Slice.length;
  const ma60 = ma60Slice.reduce((a, v) => a + v, 0) / ma60Slice.length;
  const pr = pctRank(amps, last[1]);
  const q = quintileOf(curA, stats.reversion.cuts);

  return {
    meta: {
      updated: last[0],
      date: last[0],
      since: rawDays[0][0],
      days: rawDays.length,
      y5From: rawDays[0][0],
      y5Days: rawDays.length,
      source: 'nextday.json 近 500 日暫時樣本',
      formula: '每日振幅 = (最高 − 最低) ÷ 前一日收盤（%）；漲跌幅 = |收盤 − 前收| ÷ 前收（%）',
      fallback: true,
    },
    today: {
      date: last[0],
      amp: curA,
      chg: round(last[2], 2),
      ma20: round(ma20, 2),
      ma60: round(ma60, 2),
      pctAll: pr,
      pct5y: pr,
      quintileAll: q,
      quintile5y: q,
    },
    all: stats,
    y5: stats,
    days: rawDays.map(([d, a, c]) => [d, round(a, 2), round(c, 2)]),
  };
}

/**
 * 振幅走勢圖用的資料序列：先在完整序列上算 20 日移動平均，再依期間（1y／5y／all）切片；
 * 超過 maxPoints 時分桶壓縮，同時保留每桶最大／最小振幅，避免極端尖峰在長圖上被抹平。
 */
export function buildTrendPoints(
  days: Array<[string, number, number]>,
  range: TrendRange,
  maxPoints = 320,
): TrendPoint[] {
  const total = days.length;
  if (total === 0) return [];

  // 先對全序列算 20 日均線，切 1 年或 5 年時左端第一天就有準確均線
  const ma20s = new Array<number | null>(total).fill(null);
  let winSum = 0;
  for (let i = 0; i < total; i++) {
    winSum += days[i][1];
    if (i >= 20) winSum -= days[i - 20][1];
    if (i >= 19) ma20s[i] = round(winSum / 20, 2);
  }

  const take = range === '1y' ? 250 : range === '5y' ? 1250 : total;
  const start = Math.max(0, total - take);
  const span = total - start;

  if (span <= maxPoints) {
    const out: TrendPoint[] = [];
    for (let i = start; i < total; i++) {
      const [d, amp, chg] = days[i];
      out.push({ d, amp, ampMax: amp, ampMin: amp, chg, ma20: ma20s[i], count: 1 });
    }
    return out;
  }

  const out: TrendPoint[] = [];
  for (let b = 0; b < maxPoints; b++) {
    const lo = start + Math.floor((b * span) / maxPoints);
    const hi = start + Math.floor(((b + 1) * span) / maxPoints);
    if (lo >= hi) continue;
    let sumA = 0, sumC = 0, mx = -Infinity, mn = Infinity;
    for (let i = lo; i < hi; i++) {
      const a = days[i][1];
      sumA += a;
      sumC += days[i][2];
      if (a > mx) mx = a;
      if (a < mn) mn = a;
    }
    const cnt = hi - lo;
    out.push({
      d: days[lo][0],
      dEnd: days[hi - 1][0],
      amp: round(sumA / cnt, 2),
      ampMax: round(mx, 2),
      ampMin: round(mn, 2),
      chg: round(sumC / cnt, 2),
      ma20: ma20s[hi - 1],
      count: cnt,
    });
  }
  return out;
}

/** 依原始與取對數後的偏態與 JB，給出有數字支撐的分布型態結論。 */
export function normalityVerdict(raw: AmpMoments, log: AmpMoments): {
  headline: string;
  detail: string;
} {
  const logMuchCloser = Math.abs(log.skew) < Math.abs(raw.skew) * 0.6 && log.jb < raw.jb * 0.35;
  if (logMuchCloser) {
    return {
      headline: '偏向對數常態',
      detail: `原始振幅明顯右偏（偏態 ${raw.skew.toFixed(2)}、超額峰態 ${raw.kurt.toFixed(2)}、JB ${raw.jb.toFixed(0)}），不符合常態分布；取對數後偏態降至 ${log.skew.toFixed(2)}、超額峰態 ${log.kurt.toFixed(2)}（JB ${log.jb.toFixed(0)}），分布形狀大幅靠近鐘形，更接近對數常態（右尾仍略厚）。`,
    };
  }
  return {
    headline: '右偏厚尾分布',
    detail: `原始偏態 ${raw.skew.toFixed(2)}、峰態 ${raw.kurt.toFixed(2)}（JB ${raw.jb.toFixed(0)}）；取對數後偏態 ${log.skew.toFixed(2)}、峰態 ${log.kurt.toFixed(2)}（JB ${log.jb.toFixed(0)}），仍具明顯厚尾。`,
  };
}

/**
 * 週選價平和分布、今日分位、去時間衰減後的對數 AR(1) 均值回歸，以及實際到期打穿率。
 * 只用 r=0（最近到期合約）並排除配對過少（thin=1）；settles 優先採用 settle.json 最後結算價。
 */
export function computeAtmDist(
  atm: AtmData | null | undefined,
  settles: Record<string, number> = {},
): AtmDistResult | null {
  if (!atm || !atm.rows.length) return null;
  const taiex = atm.taiex ?? {};

  const buildSeries = (series: Series): AtmSeriesDist => {
    const r0 = atm.rows
      .filter(r => r.s === series && r.r === 0 && !r.thin && r.sum > 0 && (taiex[r.d] ?? 0) > 0)
      .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));

    // 同日去重（防萬一）
    const byDayMap = new Map<string, AtmRow>();
    for (const r of r0) byDayMap.set(r.d, r);
    const uniq = [...byDayMap.values()];

    const pctMap = new Map<number, number[]>();
    const ratioMap = new Map<number, number[]>();
    const allRatios: number[] = [];

    for (const r of uniq) {
      if (r.dte < 0 || r.dte > 7) continue;
      const idx = taiex[r.d];
      const pct = (r.sum / idx) * 100;
      const list = pctMap.get(r.dte) ?? [];
      list.push(pct);
      pctMap.set(r.dte, list);

      if (r.dte >= 1) {
        const settleVal = settles[r.e] > 0 ? settles[r.e] : taiex[r.e];
        if (settleVal > 0) {
          const ratio = Math.abs(settleVal - idx) / r.sum;
          const rl = ratioMap.get(r.dte) ?? [];
          rl.push(ratio);
          ratioMap.set(r.dte, rl);
          allRatios.push(ratio);
        }
      }
    }

    const byDte: AtmDteStat[] = [];
    for (let dte = 0; dte <= 7; dte++) {
      const vals = pctMap.get(dte);
      if (!vals || vals.length === 0) continue;
      const mean = vals.reduce((a, v) => a + v, 0) / vals.length;
      const ratios = ratioMap.get(dte) ?? [];
      byDte.push({
        dte,
        n: vals.length,
        mean: round(mean, 2),
        median: round(quantile(vals, 0.5), 2),
        p10: round(quantile(vals, 0.1), 2),
        p50: round(quantile(vals, 0.5), 2),
        p90: round(quantile(vals, 0.9), 2),
        breachN: ratios.length,
        breachRate: ratios.length ? round(ratios.filter(x => x > 1).length / ratios.length, 4) : null,
        medianMoveRatio: ratios.length ? round(quantile(ratios, 0.5), 2) : null,
      });
    }

    // 今日 r=0 合約與其在同 dte 歷史中的分位
    let today: AtmTodayPos | null = null;
    if (uniq.length > 0) {
      const cur = uniq[uniq.length - 1];
      const idx = taiex[cur.d];
      const pct = (cur.sum / idx) * 100;
      const same = pctMap.get(cur.dte) ?? [];
      let nextContract: AtmTodayPos['nextContract'];
      if (cur.dte === 0) {
        const rolled = atm.rows.find(
          r => r.d === cur.d && r.s === series && r.r === 1 && !r.thin && r.sum > 0,
        );
        if (rolled) {
          nextContract = {
            contract: rolled.c,
            expiry: rolled.e,
            dte: rolled.dte,
            sum: rolled.sum,
            pct: round((rolled.sum / idx) * 100, 2),
          };
        }
      }
      today = {
        date: cur.d,
        contract: cur.c,
        expiry: cur.e,
        dte: cur.dte,
        sum: cur.sum,
        index: idx,
        pct: round(pct, 2),
        pctRank: same.length ? pctRank(same, pct) : null,
        sameDteN: same.length,
        isExpiry: cur.dte === 0,
        nextContract,
      };
    }

    // 價平和均值回歸：排除 dte=0，除以 √剩餘交易日 消除到期前時間價值鋸齒，再算對數 AR(1)
    const normSeries = uniq
      .filter(r => r.dte >= 1 && r.dte <= 7)
      .map(r => ((r.sum / taiex[r.d]) * 100) / Math.sqrt(Math.max(1, (r.dte * 5) / 7)));
    const reversion = ar1Log(normSeries);

    const overallBreach = {
      n: allRatios.length,
      rate: allRatios.length ? round(allRatios.filter(x => x > 1).length / allRatios.length, 4) : null,
      medianRatio: allRatios.length ? round(quantile(allRatios, 0.5), 2) : null,
    };

    return {
      series,
      tradingDays: uniq.length,
      from: uniq.length ? uniq[0].d : null,
      to: uniq.length ? uniq[uniq.length - 1].d : null,
      today,
      byDte,
      reversion,
      overallBreach,
    };
  };

  return {
    wed: buildSeries('wed'),
    fri: buildSeries('fri'),
  };
}
