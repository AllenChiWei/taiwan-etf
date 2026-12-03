/* 每日振幅與週選價平和的分布、均值回歸（#/nextday 新區塊；2026-12-03）。
 * 每日振幅由 scripts/fetch_nextday.py 預先算好放 amp.json（缺檔時自動退回 nextday.series 近 500 日樣本）；
 * 週選價平和由 atm.json（r=0）＋ settle.json 直接在前端計算。手寫響應式 SVG，支援深色模式與 390px 手機。 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchAmp } from '../api/extras';
import { fetchAtm } from '../api/atm';
import { fetchSettleHistory } from '../api/settle';
import { Fold } from './Fold';
import { SERIES_LABEL, type AtmData, type Series } from '../lib/atm';
import type { NextdayData } from '../lib/nextday';
import {
  buildAmpFromSeries, buildTrendPoints, computeAtmDist, normalityVerdict,
  type AmpData, type AmpPeriodStats, type AtmSeriesDist, type TrendRange,
} from '../lib/ampDist';

const AMBER = '#d97706';
const nf0 = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
const pct1 = (v: number) => `${v.toFixed(1)}%`;
const pct2 = (v: number) => `${v.toFixed(2)}%`;

const TREND_RANGES: Array<{ id: TrendRange; label: string }> = [
  { id: '1y', label: '近 1 年' },
  { id: '5y', label: '近 5 年' },
  { id: 'all', label: '全部' },
];

export function AmpDistSection({ nextday }: { nextday: NextdayData }) {
  const [fetchedAmp, setFetchedAmp] = useState<AmpData | null | undefined>(undefined);
  const [atm, setAtm] = useState<AtmData | null>(null);
  const [settles, setSettles] = useState<Record<string, number>>({});
  const [period, setPeriod] = useState<'all' | 'y5'>('all');
  const [trendRange, setTrendRange] = useState<TrendRange>('1y');
  const [atmSeriesOverride, setAtmSeriesOverride] = useState<Series | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    fetchAmp(ac.signal).then(d => { if (!ac.signal.aborted) setFetchedAmp(d); }).catch(() => {
      if (!ac.signal.aborted) setFetchedAmp(null);
    });
    fetchAtm(ac.signal).then(d => { if (!ac.signal.aborted) setAtm(d); }).catch(() => {});
    fetchSettleHistory(ac.signal).then(rows => {
      if (ac.signal.aborted) return;
      const map: Record<string, number> = {};
      for (const r of rows) {
        const v = r.fsp && r.fsp > 0 ? r.fsp : r.settle;
        if (v > 0) map[r.d] = v;
      }
      setSettles(map);
    }).catch(() => {});
    return () => ac.abort();
  }, []);

  const fallbackAmp = useMemo(() => buildAmpFromSeries(nextday.series), [nextday.series]);
  const amp = fetchedAmp ?? fallbackAmp;
  const atmDist = useMemo(() => computeAtmDist(atm, settles), [atm, settles]);

  // 預設挑今日未到期的週選系列（例：週三看週五合約，避免一進來只看到 dte=0）
  const activeAtmSeries: Series = useMemo(() => {
    if (atmSeriesOverride) return atmSeriesOverride;
    if (atmDist?.wed.today && !atmDist.wed.today.isExpiry) return 'wed';
    if (atmDist?.fri.today && !atmDist.fri.today.isExpiry) return 'fri';
    return 'wed';
  }, [atmDist, atmSeriesOverride]);

  if (!amp) return null;

  const isFallback = Boolean(amp.meta.fallback);
  const activePeriod: 'all' | 'y5' = isFallback ? 'all' : period;
  const stats = activePeriod === 'y5' ? amp.y5 : amp.all;
  const todayPctRank = activePeriod === 'y5' ? amp.today.pct5y : amp.today.pctAll;
  const todayQuintile = activePeriod === 'y5' ? amp.today.quintile5y : amp.today.quintileAll;
  const verdict = normalityVerdict(stats.normality.raw, stats.normality.log);
  const topQ = stats.reversion.quintiles[4];
  const curQ = stats.reversion.quintiles[Math.max(0, Math.min(4, todayQuintile - 1))];
  const maDiffPct = stats.mean > 0 ? ((amp.today.ma20 / stats.mean) - 1) * 100 : 0;
  const highToday = (todayPctRank ?? 0) >= 80;

  return (
    <section id="sec-amp-dist" className="mt-3 scroll-mt-16 rounded-xl border border-line bg-surface p-3.5 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="text-base font-bold text-ink">振幅與價平和分布</h2>
          <span className="text-[11.5px] text-faint">
            {amp.today.date} 收盤・{stats.from.slice(0, 4)}–{stats.to.slice(0, 4)} 共 {nf0.format(stats.n)} 天
          </span>
        </div>
        {!isFallback && (
          <div role="tablist" aria-label="振幅統計期間" className="flex flex-wrap gap-1">
            {([
              ['all', `全部（${amp.all.from.slice(0, 4)} 起）`],
              ['y5', '近 5 年'],
            ] as const).map(([id, label]) => {
              const on = activePeriod === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setPeriod(id)}
                  className={`h-7 rounded-lg px-2.5 text-[12px] font-semibold transition-colors ${
                    on ? 'bg-accent text-accent-ink' : 'bg-sunken text-muted hover:text-ink'}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {isFallback && (
        <p className="mt-1.5 rounded-lg bg-sunken/70 px-2.5 py-1.5 text-[11.5px] text-muted">
          目前暫時使用近 {nf0.format(amp.meta.days)} 個交易日樣本（{amp.meta.since} 起）；下次每日更新產生完整資料檔後會自動切換為 2000 年起全歷史。
        </p>
      )}

      {/* 四張核心摘要卡 */}
      <div className="mt-2.5 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div
          className="min-w-0 rounded-lg border border-line bg-bg px-2.5 py-2"
          style={highToday ? { borderLeftColor: AMBER, borderLeftWidth: 3 } : undefined}
        >
          <div className="text-[11px] text-muted">今天日振幅</div>
          <div
            className="mt-0.5 font-mono text-[20px] font-bold leading-tight tabular-nums text-ink"
            style={highToday ? { color: AMBER } : undefined}
          >
            {pct2(amp.today.amp)}
          </div>
          <div className="mt-0.5 text-[11px] text-muted">
            {todayPctRank !== null ? `高於 ${pct1(todayPctRank)} 交易日` : '—'}
            {curQ && <span className="ml-1 text-faint">（{curQ.label}）</span>}
          </div>
          <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-faint">
            收盤漲跌幅度 {pct2(amp.today.chg)}
          </div>
        </div>

        <div className="min-w-0 rounded-lg border border-line bg-bg px-2.5 py-2">
          <div className="text-[11px] text-muted">20 日均 vs 長期均</div>
          <div className="mt-0.5 font-mono text-[20px] font-bold leading-tight tabular-nums text-ink">
            {pct2(amp.today.ma20)}
          </div>
          <div className="mt-0.5 text-[11px] text-muted">
            長期均 <span className="font-mono tabular-nums text-ink">{pct2(stats.mean)}</span>
            {' · '}中位 <span className="font-mono tabular-nums">{pct2(stats.median)}</span>
          </div>
          <div className="mt-0.5 text-[10.5px] text-faint">
            60 日均 <span className="font-mono tabular-nums">{pct2(amp.today.ma60)}</span>
            {' · '}20 日均{maDiffPct >= 0 ? `偏高 ${maDiffPct.toFixed(0)}%` : `偏低 ${Math.abs(maDiffPct).toFixed(0)}%`}
          </div>
        </div>

        <div className="min-w-0 rounded-lg border border-line bg-bg px-2.5 py-2">
          {/* 2026-12-03 Claude 驗收：原本顯示「半衰期約 1 天」會誤導——自相關衰退很慢，高波動期延續數週到數月 */}
          <div className="text-[11px] text-muted">高波動會延續多久</div>
          {stats.reversion.persist && stats.reversion.persist.days > 0 ? (
            <>
              <div className="mt-0.5 font-mono text-[20px] font-bold leading-tight tabular-nums text-ink">
                {pct2(stats.reversion.persist.after.find(x => x[0] === 60)?.[1] ?? stats.reversion.persist.after[0][1])}
              </div>
              <div className="mt-0.5 text-[11px] text-muted">
                20 日均 ≥ 長期 2 倍後，之後 60 天平均振幅（長期 {pct2(stats.reversion.persist.longMean)}）
              </div>
            </>
          ) : <div className="mt-0.5 font-mono text-[20px] font-bold text-ink">—</div>}
          <div className="mt-0.5 text-[10.5px] text-faint">
            相關性：隔 1 天 {stats.reversion.acf?.find(x => x[0] === 1)?.[1].toFixed(2) ?? '—'}、20 天 {stats.reversion.acf?.find(x => x[0] === 20)?.[1].toFixed(2) ?? '—'}、60 天 {stats.reversion.acf?.find(x => x[0] === 60)?.[1].toFixed(2) ?? '—'} —— 隔天會往平均靠一點，但大波動期會拖很久
          </div>
        </div>

        <div className="min-w-0 rounded-lg border border-line bg-bg px-2.5 py-2">
          <div className="text-[11px] text-muted">分布型態</div>
          <div className="mt-0.5 text-[16px] font-bold leading-snug text-ink">{verdict.headline}</div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted">
            偏態 {stats.normality.raw.skew.toFixed(2)} → 對數 {stats.normality.log.skew.toFixed(2)}
          </div>
          <div className="mt-0.5 text-[10.5px] text-faint">
            非對稱常態，大振幅右尾明顯偏厚
          </div>
        </div>
      </div>

      {/* 給賣方的一句話白話結論 */}
      {topQ && curQ && (
        <div className="mt-2.5 rounded-lg border border-line bg-sunken/50 px-3 py-2 text-[12px] leading-relaxed text-muted">
          <b className="text-ink">賣方怎麼參考：</b>
          振幅落在<b className="text-ink">前 20%</b>（≥ {pct2(topQ.lo)}，當日平均 {pct2(topQ.curMean)}）的隔天，
          平均振幅會從 {pct2(topQ.curMean)} <b className="text-ink">回落到 {pct2(topQ.nextMean)}</b>（中位數 {pct2(topQ.nextMedian)}），
          隔天會往平均靠一點、但仍高於長期平均（{pct2(stats.mean)}）；而且高波動期通常延續數週到數月（見「高波動會延續多久」）—— 大震盪後別急著把履約價拉近，等 20 日均振幅回落再縮小安全距離。
          {' '}今天振幅 <b className="font-mono text-ink">{pct2(amp.today.amp)}</b> 落在「<b className="text-ink">{curQ.label}</b>」，
          歷史同組隔天平均振幅 <b className="font-mono text-ink">{pct2(curQ.nextMean)}</b>（中位數 {pct2(curQ.nextMedian)}）。
        </div>
      )}

      {/* 兩張主圖：振幅走勢圖 ＋ 分布直方圖與擬合曲線 */}
      <div className="mt-3.5 grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-start xl:gap-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-bold text-ink">每日振幅走勢</h3>
            <div className="flex flex-wrap gap-1">
              {TREND_RANGES.filter(r => !isFallback || r.id !== '5y').map(r => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={trendRange === r.id}
                  onClick={() => setTrendRange(r.id)}
                  className={`h-6 rounded-md px-2 text-[11.5px] font-semibold transition-colors ${
                    trendRange === r.id ? 'bg-accent text-accent-ink' : 'bg-sunken text-muted hover:text-ink'}`}
                >
                  {isFallback && r.id === 'all' ? '全部樣本' : r.label}
                </button>
              ))}
            </div>
          </div>
          <AmpTrendChart days={amp.days} range={trendRange} mean={stats.mean} sd={stats.sd} />
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[13px] font-bold text-ink">振幅分布與擬合曲線</h3>
            <span className="text-[11px] text-faint">每箱 {pct2(stats.hist.step)}，標示今天位置</span>
          </div>
          <AmpHistChart stats={stats} todayAmp={amp.today.amp} />
        </div>
      </div>

      {/* 下排兩欄：五等分條件均值回歸表 ＋ 常態檢定與分位數 */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start lg:gap-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[13px] font-bold text-ink">今天振幅分組 → 隔一個交易日振幅</h3>
            <span className="text-[11px] text-faint">歷史樣本事後統計</span>
          </div>
          <div className="mt-1.5 overflow-x-auto">
            <table className="w-full text-[11.5px]">
              <thead>
                <tr className="border-b border-line text-right text-[10.5px] text-faint">
                  <th className="py-1 pr-1.5 text-left font-medium">今日分組</th>
                  <th className="py-1 px-1 font-medium sm:px-1.5">天數</th>
                  <th className="py-1 px-1 font-medium sm:px-1.5">今日均</th>
                  <th className="py-1 px-1 font-medium sm:px-1.5">隔日均</th>
                  <th className="py-1 pl-1 font-medium sm:pl-1.5">隔日中位</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {stats.reversion.quintiles.map(q => {
                  const isNow = q.q === todayQuintile;
                  const rangeTxt = q.q === 1
                    ? `≤ ${q.hi.toFixed(2)}%`
                    : q.q === 5
                      ? `> ${q.lo.toFixed(2)}%`
                      : `${q.lo.toFixed(2)}–${q.hi.toFixed(2)}%`;
                  return (
                    <tr key={q.q} className={`text-right font-mono tabular-nums ${isNow ? 'bg-accent-soft/70' : ''}`}>
                      <td className="py-1.5 pr-1.5 text-left font-sans">
                        <span className="font-semibold text-ink">{q.label}</span>
                        {isNow && <span className="ml-1 rounded bg-accent px-1 py-0.5 text-[9.5px] font-semibold text-accent-ink">今日</span>}
                        <div className="font-mono text-[10px] text-faint">{rangeTxt}</div>
                      </td>
                      <td className="whitespace-nowrap py-1.5 px-1 text-muted sm:px-1.5">{nf0.format(q.n)}</td>
                      <td className="whitespace-nowrap py-1.5 px-1 text-muted sm:px-1.5">{pct2(q.curMean)}</td>
                      <td className="whitespace-nowrap py-1.5 px-1 font-semibold text-ink sm:px-1.5">{pct2(q.nextMean)}</td>
                      <td className="whitespace-nowrap py-1.5 pl-1 text-muted sm:pl-1.5">{pct2(q.nextMedian)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-faint">
            低振幅組隔天平均往上靠攏、高振幅組隔天平均往下回落，代表波動率長期會往中樞拉回；但高波動組隔日仍遠高於低波動組，說明波動具備群聚慣性。
          </p>
        </div>

        <div className="min-w-0 space-y-3">
          <div>
            <h3 className="text-[13px] font-bold text-ink">是否常態分布：原始 vs 取對數</h3>
            <div className="mt-1.5 overflow-x-auto">
              <table className="w-full text-[11.5px]">
                <thead>
                  <tr className="border-b border-line text-right text-[10.5px] text-faint">
                    <th className="py-1 pr-2 text-left font-medium">口徑</th>
                    <th className="py-1 px-1.5 font-medium">偏態</th>
                    <th className="py-1 px-1.5 font-medium">超額峰態</th>
                    <th className="py-1 pl-1.5 font-medium">JB 檢定</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono tabular-nums">
                  <tr>
                    <td className="py-1.5 pr-2 text-left font-sans text-ink">原始振幅（%）</td>
                    <td className="py-1.5 px-1.5 text-ink">{stats.normality.raw.skew.toFixed(2)}</td>
                    <td className="py-1.5 px-1.5 text-ink">{stats.normality.raw.kurt.toFixed(2)}</td>
                    <td className="py-1.5 pl-1.5 text-muted">{nf0.format(stats.normality.raw.jb)}</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 pr-2 text-left font-sans text-ink">取對數 ln(振幅)</td>
                    <td className="py-1.5 px-1.5 font-semibold text-ink">{stats.normality.log.skew.toFixed(2)}</td>
                    <td className="py-1.5 px-1.5 font-semibold text-ink">{stats.normality.log.kurt.toFixed(2)}</td>
                    <td className="py-1.5 pl-1.5 text-muted">{nf0.format(stats.normality.log.jb)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-muted">{verdict.detail}</p>
          </div>

          <div>
            <h4 className="text-[12px] font-semibold text-ink">歷史分位數（日振幅 %）</h4>
            <div className="mt-1 grid grid-cols-4 gap-1.5 text-center font-mono text-[11px] tabular-nums">
              {([
                ['5%', stats.quantiles.p5], ['10%', stats.quantiles.p10],
                ['25%', stats.quantiles.p25], ['50% 中位', stats.quantiles.p50],
                ['75%', stats.quantiles.p75], ['90%', stats.quantiles.p90],
                ['95%', stats.quantiles.p95], ['99%', stats.quantiles.p99],
              ] as const).map(([lab, val]) => (
                <div key={lab} className="rounded-md bg-sunken/60 px-1.5 py-1">
                  <div className="font-sans text-[10px] text-faint">{lab}</div>
                  <div className="font-semibold text-ink">{pct2(val)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 週選價平和分布與均值回歸 */}
      {atmDist && (
        <AtmDistPanel
          dist={atmDist}
          series={activeAtmSeries}
          onSelectSeries={setAtmSeriesOverride}
        />
      )}

      <Fold summary="怎麼算與使用限制：歷史統計不代表未來，大波動時期尾部風險遠大於常態假設">
        每日振幅＝（當日加權指數最高 − 最低）÷ 前一交易日收盤（%），資料取自 FinMind 2000 年起加權指數日線。
        常態分布的理論偏態與超額峰態皆為 0；Jarque-Bera 越小代表越接近常態分布（p &lt; 0.05 即拒絕常態假設）。
        「隔天往平均靠」用對數振幅一階自回歸 ln(a<sub>t+1</sub>) = α + φ·ln(a<sub>t</sub>) + ε 與五等分表；但它只描述隔一天，
        對數振幅隔 20、60 天的相關性仍高（波動群聚），所以另列「20 日均 ≥ 長期 2 倍後，之後 20／60 天平均振幅」看高波動期延續多久（事後歷史統計，日子重疊）。
        週選價平和統計只採用最近到期合約（r=0、排除配對過少），以「價平和 ÷ 當日加權指數收盤（%）」依剩餘日曆天數（dte 0～7）分組；
        價平和的均值回歸已先除以 √剩餘交易日 以扣除時間價值衰減；打穿率以到期日最後結算價（無則退回到期日收盤）相對當日收盤距離 ÷ 價平和大於 1 認定。
        <strong className="text-muted">以上均為歷史樣本的事後統計，不代表未來表現，亦不構成投資建議。</strong>
      </Fold>
    </section>
  );
}

/** 每日振幅走勢圖（手寫響應式 SVG：每日振幅細線／區間 ＋ 20 日均線 ＋ 長期均與 ±1 標準差帶）。 */
function AmpTrendChart({
  days, range, mean, sd,
}: {
  days: Array<[string, number, number]>;
  range: TrendRange;
  mean: number;
  sd: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(330);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => { if (el.clientWidth > 0) setW(el.clientWidth); };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pts = useMemo(() => buildTrendPoints(days, range, 320), [days, range]);
  useEffect(() => { setHover(null); }, [range]);

  if (pts.length < 2) return null;

  const H = 216;
  const PAD = { top: 10, right: 8, bottom: 20, left: 36 };
  const innerW = Math.max(1, W - PAD.left - PAD.right);
  const innerH = H - PAD.top - PAD.bottom;

  let peak = Math.max(2.5, mean + sd);
  for (const p of pts) if (p.ampMax > peak) peak = p.ampMax;
  const yMax = Math.ceil(peak * 1.08 * 2) / 2;

  const x = (i: number) => PAD.left + (i / (pts.length - 1)) * innerW;
  const y = (v: number) => PAD.top + (1 - Math.max(0, Math.min(yMax, v)) / yMax) * innerH;

  const yBandTop = y(Math.min(yMax, mean + sd));
  const yBandBot = y(Math.max(0, mean - sd));
  const yMean = y(mean);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(f => yMax * f);
  const xTicks = [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  const fmtTick = (d: string) => (range === '1y' ? d.slice(5).replace('-', '/') : d.slice(0, 7).replace('-', '/'));

  const ampLine = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.amp).toFixed(1)}`).join('');
  let maLine = '';
  for (let i = 0; i < pts.length; i++) {
    const m = pts[i].ma20;
    if (m === null) continue;
    maLine += `${maLine ? 'L' : 'M'}${x(i).toFixed(1)},${y(m).toFixed(1)}`;
  }

  const downsampled = pts.some(p => p.count > 1);
  const activeIdx = hover ?? pts.length - 1;
  const cur = pts[activeIdx];
  const last = pts[pts.length - 1];

  const pickIndex = (clientX: number, rect: DOMRect) => {
    const rel = ((clientX - rect.left) / rect.width) * W;
    const i = Math.round(((rel - PAD.left) / innerW) * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, i)));
  };

  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-muted">
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-0.5 w-3 bg-muted/70" />
          每日振幅
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-0.5 w-3 bg-accent" />
          20 日均線
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-2.5 w-3.5 rounded-xs bg-accent/15 border border-dashed border-muted/50" />
          長期均 ±1 SD（{pct2(Math.max(0, mean - sd))}–{pct2(mean + sd)}）
        </span>
      </div>
      <div ref={box} className="mt-1 w-full">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          className="block w-full max-w-full touch-pan-y"
          role="img"
          aria-label="加權指數每日振幅走勢圖"
          onMouseLeave={() => setHover(null)}
          onMouseMove={e => pickIndex(e.clientX, e.currentTarget.getBoundingClientRect())}
        >
          {yTicks.map(v => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="stroke-line" strokeWidth={1} />
              <text x={PAD.left - 4} y={y(v) + 3.5} textAnchor="end" className="fill-faint" fontSize={10}>
                {v.toFixed(1)}%
              </text>
            </g>
          ))}
          {/* 長期平均 ±1 標準差帶 */}
          <rect
            x={PAD.left}
            y={yBandTop}
            width={innerW}
            height={Math.max(1, yBandBot - yBandTop)}
            className="fill-accent"
            opacity={0.11}
          />
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={yMean}
            y2={yMean}
            className="stroke-muted"
            strokeWidth={1}
            strokeDasharray="4 3"
            opacity={0.75}
          />
          {/* 長期間分桶時以淡色垂直段保留每一桶的尖峰振幅 */}
          {downsampled && pts.map((p, i) => (
            <line
              key={p.d}
              x1={x(i)}
              x2={x(i)}
              y1={y(p.ampMax)}
              y2={y(p.ampMin)}
              className="stroke-muted"
              strokeWidth={1}
              opacity={0.28}
            />
          ))}
          <path d={ampLine} fill="none" className="stroke-muted" strokeWidth={1} opacity={0.65} />
          {maLine && <path d={maLine} fill="none" className="stroke-accent" strokeWidth={1.8} />}
          <circle cx={x(pts.length - 1)} cy={y(last.amp)} r={3.2} className="fill-up" />
          <line
            x1={x(activeIdx)}
            x2={x(activeIdx)}
            y1={PAD.top}
            y2={H - PAD.bottom}
            className="stroke-muted"
            strokeWidth={1}
            opacity={0.45}
          />
          {xTicks.map(i => (
            <text
              key={i}
              x={x(i)}
              y={H - 4}
              textAnchor={i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'}
              className="fill-faint"
              fontSize={10}
            >
              {fmtTick(pts[i].d)}
            </text>
          ))}
        </svg>
      </div>
      <div className="mt-1 rounded-lg bg-sunken/60 px-2.5 py-1 text-[11px] text-muted">
        <span className="font-mono font-semibold text-ink">
          {cur.count > 1 && cur.dEnd ? `${cur.d}～${cur.dEnd}` : cur.d}
        </span>
        {' · '}
        {cur.count > 1
          ? <>區間均 <span className="font-mono text-ink">{pct2(cur.amp)}</span>（最高 <span className="font-mono text-up">{pct2(cur.ampMax)}</span>）</>
          : <>振幅 <span className="font-mono text-ink">{pct2(cur.amp)}</span> · 漲跌幅度 <span className="font-mono">{pct2(cur.chg)}</span></>}
        {cur.ma20 !== null && <> · 20 日均 <span className="font-mono text-ink">{pct2(cur.ma20)}</span></>}
      </div>
    </div>
  );
}

/** 每日振幅直方圖 ＋ 常態／對數常態擬合曲線 ＋ 今日位置標記（手寫響應式 SVG）。 */
function AmpHistChart({ stats, todayAmp }: { stats: AmpPeriodStats; todayAmp: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(330);
  const [hoverBin, setHoverBin] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => { if (el.clientWidth > 0) setW(el.clientWidth); };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { hist, n } = stats;
  const bins = hist.counts.length;
  if (bins === 0 || n <= 0) return null;

  const H = 216;
  const PAD = { top: 16, right: 8, bottom: 20, left: 34 };
  const innerW = Math.max(1, W - PAD.left - PAD.right);
  const innerH = H - PAD.top - PAD.bottom;

  const densities = hist.counts.map(c => c / (n * hist.step));
  const yMax = Math.max(
    0.05,
    ...densities,
    ...hist.curve.norm,
    ...hist.curve.lognorm,
  ) * 1.12;

  const x = (v: number) => PAD.left + (Math.max(0, Math.min(hist.max, v)) / hist.max) * innerW;
  const y = (d: number) => PAD.top + (1 - Math.max(0, Math.min(yMax, d)) / yMax) * innerH;

  const buildCurve = (ys: number[]) => ys.map((v, i) => {
    const xv = hist.curve.x0 + i * hist.curve.step;
    return `${i ? 'L' : 'M'}${x(xv).toFixed(1)},${y(v).toFixed(1)}`;
  }).join('');

  const normPath = buildCurve(hist.curve.norm);
  const lognormPath = buildCurve(hist.curve.lognorm);
  const barW = innerW / bins;
  const todayBin = todayAmp >= hist.max ? -1 : Math.max(0, Math.min(bins - 1, Math.floor(todayAmp / hist.step)));
  const clampedToday = Math.min(todayAmp, hist.max);
  const tx = x(clampedToday);
  const labelLeft = clampedToday > hist.max * 0.62;
  const xTicks = [0, 1, 2, 3, 4, 5, 6].filter(v => v <= hist.max);
  const yTicks = [0, 0.5, 1].map(f => yMax * f);

  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-muted">
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-2.5 w-3 rounded-xs bg-accent/30 border border-accent/50" />
          實際分布
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-0.5 w-3.5" style={{ background: 'var(--cat-2)' }} />
          對數常態擬合
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-0.5 w-3.5 border-t border-dashed border-muted" />
          常態擬合
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-2.5 w-0.5 bg-up" />
          今天
        </span>
      </div>
      <div ref={box} className="mt-1 w-full">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          className="block w-full max-w-full touch-pan-y"
          role="img"
          aria-label="加權指數每日振幅分布直方圖與常態、對數常態擬合曲線"
          onMouseLeave={() => setHoverBin(null)}
          onMouseMove={e => {
            const r = e.currentTarget.getBoundingClientRect();
            const rel = ((e.clientX - r.left) / r.width) * W;
            const i = Math.floor(((rel - PAD.left) / innerW) * bins);
            if (i >= 0 && i < bins) setHoverBin(i);
            else setHoverBin(null);
          }}
        >
          {yTicks.map(v => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="stroke-line" strokeWidth={1} />
              <text x={PAD.left - 4} y={y(v) + 3.5} textAnchor="end" className="fill-faint" fontSize={10}>
                {v.toFixed(2)}
              </text>
            </g>
          ))}
          {densities.map((d, i) => {
            const bx = PAD.left + i * barW + 0.5;
            const by = y(d);
            const bh = Math.max(0, H - PAD.bottom - by);
            const hi = hoverBin === i || todayBin === i;
            return (
              <rect
                key={i}
                x={bx}
                y={by}
                width={Math.max(1, barW - 1)}
                height={bh}
                className="fill-accent"
                opacity={hoverBin === i ? 0.6 : hi ? 0.48 : 0.25}
              />
            );
          })}
          <path d={normPath} fill="none" stroke="var(--c-muted)" strokeWidth={1.5} strokeDasharray="4 3" />
          <path d={lognormPath} fill="none" stroke="var(--cat-2)" strokeWidth={2} />
          {/* 今天的位置 */}
          <line
            x1={tx}
            x2={tx}
            y1={PAD.top}
            y2={H - PAD.bottom}
            stroke="var(--c-up)"
            strokeWidth={2}
            strokeDasharray="3 2"
          />
          <text
            x={labelLeft ? tx - 4 : tx + 4}
            y={PAD.top + 10}
            textAnchor={labelLeft ? 'end' : 'start'}
            className="fill-up stroke-surface"
            strokeWidth={3}
            style={{ paintOrder: 'stroke' }}
            fontSize={11}
            fontWeight={700}
          >
            今天 {todayAmp > hist.max ? '>' : ''}{pct2(todayAmp)}
          </text>
          {xTicks.map(v => (
            <text
              key={v}
              x={x(v)}
              y={H - 4}
              textAnchor={v === 0 ? 'start' : v === hist.max ? 'end' : 'middle'}
              className="fill-faint"
              fontSize={10}
            >
              {v}%
            </text>
          ))}
        </svg>
      </div>
      <div className="mt-1 rounded-lg bg-sunken/60 px-2.5 py-1 text-[11px] text-muted">
        {hoverBin !== null ? (
          <>
            區間 <span className="font-mono font-semibold text-ink">
              {(hoverBin * hist.step).toFixed(2)}%–{((hoverBin + 1) * hist.step).toFixed(2)}%
            </span>
            {' · '}出現 <span className="font-mono text-ink">{nf0.format(hist.counts[hoverBin])}</span> 天
            （佔 <span className="font-mono text-ink">{((hist.counts[hoverBin] / n) * 100).toFixed(1)}%</span>）
          </>
        ) : (
          <>
            中位數 <span className="font-mono text-ink">{pct2(stats.median)}</span>
            {' · '}90% 日子低於 <span className="font-mono text-ink">{pct2(stats.quantiles.p90)}</span>
            {hist.overflow > 0 && <> · 超過 {hist.max.toFixed(0)}% 共 <span className="font-mono">{hist.overflow}</span> 天</>}
          </>
        )}
      </div>
    </div>
  );
}

/** 週選價平和分布、今日分位、去時間衰減後對數 AR(1) 與實際到期打穿率。 */
function AtmDistPanel({
  dist, series, onSelectSeries,
}: {
  dist: { wed: AtmSeriesDist; fri: AtmSeriesDist };
  series: Series;
  onSelectSeries: (s: Series) => void;
}) {
  const cur = dist[series];
  const cards: AtmSeriesDist[] = [dist.wed, dist.fri];

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
        <div>
          <h3 className="text-[14px] font-bold text-ink">週選價平和分布與均值回歸（佔指數 %）</h3>
          <p className="mt-0.5 text-[11.5px] text-faint">
            只看最近到期合約（r=0），以「價平和 ÷ 當日加權指數收盤」依剩餘天數（dte 0～7）分組；
            {cur.from ? `${cur.from} 起樣本 ${cur.tradingDays} 天，僅供參考。` : '樣本不足。'}
          </p>
        </div>
        <div role="tablist" aria-label="價平和分布系列" className="flex flex-wrap gap-1">
          {(['wed', 'fri'] as const).map(s => {
            const on = series === s;
            return (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => onSelectSeries(s)}
                className={`h-7 rounded-lg px-2.5 text-[12px] font-semibold transition-colors ${
                  on ? 'bg-accent text-accent-ink' : 'bg-sunken text-muted hover:text-ink'}`}
              >
                {s === 'wed' ? '週三選擇權' : '週五選擇權'}
              </button>
            );
          })}
        </div>
      </div>

      {/* 兩個系列今天的位置一覽 */}
      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(item => {
          const t = item.today;
          if (!t) return null;
          const high = !t.isExpiry && (t.pctRank ?? 0) >= 80;
          return (
            <div
              key={item.series}
              className="min-w-0 rounded-lg border border-line bg-bg px-2.5 py-2"
              style={high ? { borderLeftColor: AMBER, borderLeftWidth: 3 } : undefined}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-ink">
                  {SERIES_LABEL[item.series]} {t.contract}
                </span>
                <span className="font-mono text-[10.5px] text-faint">剩 {t.dte} 天</span>
              </div>
              <div
                className="mt-0.5 font-mono text-[18px] font-bold leading-tight tabular-nums text-ink"
                style={high ? { color: AMBER } : undefined}
              >
                {pct2(t.pct)}
                <span className="ml-1.5 text-[12px] font-normal text-muted">（{nf0.format(t.sum)} 點）</span>
              </div>
              <div className="mt-0.5 text-[11px] text-muted">
                {t.isExpiry ? (
                  <>
                    今日到期結算（dte=0）
                    {t.nextContract && (
                      <span className="block text-faint">
                        換倉後 {t.nextContract.contract}（剩 {t.nextContract.dte} 天）：{pct2(t.nextContract.pct)}（{nf0.format(t.nextContract.sum)} 點）
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    同 dte={t.dte} 歷史高於 <b className="font-mono text-ink">{t.pctRank !== null ? pct1(t.pctRank) : '—'}</b>
                    <span className="text-faint">（樣本 {t.sameDteN} 天）</span>
                  </>
                )}
              </div>
            </div>
          );
        })}

        {/* 所選系列的均值回歸與打穿率卡 */}
        <div className="min-w-0 rounded-lg border border-line bg-bg px-2.5 py-2 sm:col-span-2 lg:col-span-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-ink">{SERIES_LABEL[series]} 均值回歸與定價</span>
            <span className="text-[10.5px] text-faint">樣本 {cur.tradingDays} 天，僅供參考</span>
          </div>
          <div className="mt-0.5 font-mono text-[17px] font-bold leading-tight tabular-nums text-ink">
            隔日保留 {cur.reversion.ar1 !== null ? `${Math.round(cur.reversion.ar1 * 100)}%` : '—'} 的偏離
            <span className="ml-1.5 text-[11.5px] font-normal text-muted">
              AR(1) {cur.reversion.ar1 !== null ? cur.reversion.ar1.toFixed(2) : '—'}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-muted">
            {cur.overallBreach.rate !== null ? (
              <>
                到期打穿率 <b className="font-mono text-ink">{(cur.overallBreach.rate * 100).toFixed(1)}%</b>
                （實際÷價平和中位 <span className="font-mono text-ink">{cur.overallBreach.medianRatio?.toFixed(2)}×</span>，n={cur.overallBreach.n}）
              </>
            ) : '尚無已到期樣本可核對打穿率'}
          </div>
          <div className="mt-0.5 text-[10.5px] text-faint">
            對數 AR(1) 已先扣除 √剩餘交易日 時間價值衰減（n={cur.reversion.n}）
          </div>
        </div>
      </div>

      {/* 依 dte 0–7 分組表 */}
      <div className="mt-2.5 overflow-x-auto">
        <table className="w-full text-[11.5px]">
          <thead>
            <tr className="border-b border-line text-right text-[10.5px] text-faint">
              <th className="py-1 pr-1.5 text-left font-medium">剩餘天數</th>
              <th className="py-1 px-1 font-medium sm:px-1.5">樣本</th>
              <th className="py-1 px-1 font-medium sm:px-1.5">平均／中位</th>
              <th className="py-1 px-1 font-medium sm:px-1.5">10%–90%</th>
              <th className="py-1 pl-1 font-medium sm:pl-1.5">打穿率<span className="hidden sm:inline">（中位比）</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line font-mono tabular-nums">
            {cur.byDte.map(row => {
              const isTodayDte = cur.today?.dte === row.dte;
              return (
                <tr key={row.dte} className={`text-right ${isTodayDte ? 'bg-accent-soft/70' : ''}`}>
                  <td className="whitespace-nowrap py-1.5 pr-1.5 text-left font-sans text-ink">
                    <span className="font-semibold">剩 {row.dte} 天</span>
                    {row.dte === 0 && <span className="ml-1 text-[10px] text-faint">到期</span>}
                    {isTodayDte && <span className="ml-1 rounded bg-accent px-1 py-0.5 text-[9.5px] font-semibold text-accent-ink">今日</span>}
                  </td>
                  <td className="whitespace-nowrap py-1.5 px-1 text-muted sm:px-1.5">{row.n}</td>
                  <td className="whitespace-nowrap py-1.5 px-1 text-ink sm:px-1.5">
                    <span>{pct2(row.mean)}</span>
                    <span className="block text-[10px] text-muted sm:inline sm:text-[11.5px]">
                      <span className="hidden sm:inline text-faint"> / </span>
                      <span className="sm:hidden text-faint">中 </span>
                      {pct2(row.median)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap py-1.5 px-1 text-muted sm:px-1.5">
                    {row.p10.toFixed(2)}–{row.p90.toFixed(2)}%
                  </td>
                  <td className="whitespace-nowrap py-1.5 pl-1 text-muted sm:pl-1.5">
                    {row.breachRate !== null ? (
                      <>
                        <span className="font-semibold text-ink">{(row.breachRate * 100).toFixed(0)}%</span>
                        <span className="block text-[10px] text-faint sm:ml-1 sm:inline">
                          ({row.medianMoveRatio?.toFixed(2)}×)
                        </span>
                      </>
                    ) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[11px] leading-snug text-faint">
        「被打穿率」＝ 到期結算價（無則用收盤價）與當日收盤的距離 ÷ 價平和大於 1 的比例；比例低、且今日價平和位在同 dte 高分位時，賣方定價相對有餘裕，但仍需留意極端行情跳空風險。
      </p>
    </div>
  );
}
