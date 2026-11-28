/* 持股穿透健檢（lib/portfolioXray.ts）純邏輯測試：
 * 持股解析、市值加權穿透、前十大下限與日期差異、債券／美股／期貨排除、
 * 低融資維持率、可轉債轉換賣壓（排除交換債）、未來 14 天行事曆、近期重訊與真實資料整合。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import {
  buildPortfolioXray,
  checkPortfolioCb,
  checkPortfolioEvents,
  checkPortfolioFilings,
  checkPortfolioMargin,
  cleanForeignName,
  etfTopHoldings,
  formatShareClasses,
  formatUsHoldingsSource,
  isUsCommodityEtf,
  matchesHealthFilter,
  mergeIsinTickerMap,
  parseIsinTickerData,
  parseStoredHoldings,
  parseUsEtfHoldingsData,
  resolveIsinTickerMap,
  SHARE_CLASS_ALIAS,
  TW_ADR_TO_TW,
  type IsinTickerData,
  type MarginStateLite,
  type UsEtfHoldingsData,
} from '../src/lib/portfolioXray.ts';
import type { Etf, EtfDataset } from '../src/types.ts';
import type { Top10Data } from '../src/lib/top10.ts';
import type { ActiveData } from '../src/lib/active.ts';
import type { FullHoldingsData } from '../src/lib/fullHoldings.ts';
import type { StockDividendData, YieldData } from '../src/lib/dividend.ts';
import type { CbBond, CbData } from '../src/lib/cb.ts';
import type { CalendarData } from '../src/lib/calendar.ts';
import type { NewsData } from '../src/lib/news.ts';

function mkEtf(code: string, name: string, sec: Etf['sec'], act = false): Etf {
  return {
    code, name, cust: '—', freq: '季配', yield: 'N/A',
    r3: 'N/A', r6: 'N/A', r12: 'N/A', r36: 'N/A', r60: 'N/A', sec, act,
  };
}

function mkBond(over: Partial<CbBond>): CbBond {
  return {
    c: '23301', n: '測試一', s: '2330', sn: '台積電', ind: '半導體業', mk: '上市',
    px: 110, close: 110, chg: 0, vol: 10, val: 1100000, cp: 100, cpEff: null, sp: 110, exch: false,
    cv: 110, prem: 0, convS: '2026-01-01', convE: '2029-01-01', putS: null, putE: null, putP: null,
    callS: null, callP: null, end: null, halt: null, tot: 1e8, out: 8e7, coupon: 0,
    issue: '2025-10-01', mat: '2029-01-01', g: '無擔保', ...over,
  };
}

const ETFS: Etf[] = [
  mkEtf('0050', '元大台灣50', 'cat-domestic'),
  mkEtf('00981A', '主動統一台股增長', 'cat-domestic', true),
  mkEtf('00679B', '元大美債20年', 'cat-bond'),
  mkEtf('00646', '元大S&P500', 'cat-foreign'),
  mkEtf('00420A', '主動野村亞洲科技', 'cat-foreign', true),
  mkEtf('00631L', '元大台灣50正2', 'cat-leveraged'),
];

const TOP10: Top10Data = {
  meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
  etfs: {
    '0050': {
      name: '元大台灣50',
      rows: [
        [1, '國內上市', '2330', '台積電', 50],
        [2, '國內上市', '2454', '聯發科', 10],
      ],
    },
    '00679B': {
      name: '元大美債20年',
      rows: [[1, '政府公債 無擔保', 'US912810UK24', 'US TREASURY', 10]],
    },
    '00646': {
      name: '元大S&P500',
      rows: [[1, '國外股票(含承銷)', 'US0378331005', 'APPLE INC', 8]],
    },
  },
};

const ACTIVE = {
  meta: { updated: '2026-11-26', minChange: 0.005, blocked: [], source: 'test', errors: [] },
  etfs: {
    '00981A': {
      name: '主動統一台股增長', issuer: '統一投信', asof: '2026-11-25', changes: [],
      holdings: [
        ['2330', '台灣積體電路製造', 1000, 20],
        ['3017', '奇鋐科技', 1000, 10],
        ['TX', '台灣證交所加權股價指數', 10, 15],
        ['6669', '緯穎', 1000, 0.2],
      ],
    },
    '00420A': {
      name: '主動野村亞洲科技', issuer: '野村投信', asof: '2026-11-24', changes: [],
      holdings: [
        ['2330', '台灣積體電路製造', 1000, 10],
        ['6857 JP', '愛德萬測試', 1000, 8],
        ['000660 KS', '海力士', 1000, 7],
      ],
    },
  },
} as unknown as ActiveData;

const YIELDS: YieldData = {
  meta: { asof: '2026-11-25' },
  yields: {
    '0050': { price: 100 },
    '00981A': { price: 50 },
    '00679B': { price: 25 },
    '00646': { price: 50 },
    '00420A': { price: 20 },
    '00631L': { price: 100 },
  },
};

const STOCK_DIVS: StockDividendData = {
  meta: { updated: '2026-11-26', source: 'TWSE', note: '' },
  stocks: {
    '2330': { n: '台積電', m: 'twse', c: 1000, ev: [] },
    '2454': { n: '聯發科', m: 'twse', c: 1200, ev: [] },
    '3017': { n: '奇鋐', m: 'twse', c: 500, ev: [] },
    '6669': { n: '緯穎', m: 'twse', c: 2000, ev: [] },
  },
};

test('parseStoredHoldings：過濾損毀與無效項目，保留台股、美股 ETF、美股個股 k 與帳戶欄位', () => {
  assert.deepEqual(parseStoredHoldings(null), []);
  assert.deepEqual(parseStoredHoldings('{bad json'), []);
  const rows = parseStoredHoldings(JSON.stringify([
    { code: '0050', shares: 1000, acct: '帳戶A' },
    { code: ' spy ', shares: 10, m: 'us' },
    { code: ' ant ', shares: 5, m: 'us', k: 'stock', acct: '美股戶' },
    { code: '2330', shares: 10, k: 'stock' },
    { code: '2330', shares: 0 },
    { code: '', shares: 100 },
    { code: '2454', shares: -5 },
    null,
  ]));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], { code: '0050', shares: 1000, acct: '帳戶A' });
  assert.deepEqual(rows[1], { code: 'SPY', shares: 10, m: 'us' });
  assert.deepEqual(rows[2], { code: 'ANT', shares: 5, m: 'us', k: 'stock', acct: '美股戶' });
  assert.deepEqual(rows[3], { code: '2330', shares: 10 }, '非美股不應附掛 k 欄位');
});

test('穿透展開：直接持股＋月報前十大（含海外）＋主動式每日加總正確，排除期貨 TX、債券與美股 ETF', () => {
  // 投組總市值 = 0050 (100*2000=20萬) + 00981A (50*2000=10萬) + 2330 (1000*100=10萬)
  //           + 00679B (25*4000=10萬，債券) + SPY (500*100=5萬，美股) + 00646 (50*1000=5萬，海外月報前十大)
  //           = 60萬（同檔跨帳戶會自動合併）
  const xray = buildPortfolioXray({
    holdings: [
      { code: '0050', shares: 1000, acct: '帳戶A' },
      { code: '0050', shares: 1000, acct: '帳戶B' },
      { code: '00981A', shares: 2000 },
      { code: '2330', shares: 100 },
      { code: '00679B', shares: 4000 },
      { code: 'SPY', shares: 100, m: 'us' },
      { code: '00646', shares: 1000 },
    ],
    etfs: ETFS,
    top10: TOP10,
    active: ACTIVE,
    yields: YIELDS,
    stockDivs: STOCK_DIVS,
    usPricesTwd: new Map([['SPY', 500]]),
    usNames: new Map([['SPY', 'SPDR S&P 500 ETF']]),
  });

  assert.equal(xray.holdingCount, 6, '0050 兩筆應合併為一筆');
  assert.equal(xray.pricedCount, 6);
  assert.equal(xray.totalValue, 600_000);
  assert.equal(xray.hasLowerBound, true, '含 0050／00646 月報前十大');
  assert.equal(xray.hasDateMismatch, true, '每日 2026-11-25 與月報 2026/10 並存');
  assert.deepEqual(xray.dailyDates, ['2026-11-25']);
  assert.equal(xray.monthlyAsof, '2026/10');

  // 2330 真實曝險 = 直接 100,000 + 0050 (200,000*50%=100,000) + 00981A (100,000*20%=20,000) = 220,000
  const tsmc = xray.exposures[0];
  assert.equal(tsmc.code, '2330');
  assert.equal(tsmc.displayCode, '2330');
  assert.equal(tsmc.market, 'tw');
  assert.equal(tsmc.name, '台積電', '優先使用官方簡稱而非投信全名');
  assert.equal(tsmc.amount, 220_000);
  assert.equal(tsmc.directAmount, 100_000);
  assert.equal(tsmc.etfAmount, 120_000);
  assert.ok(Math.abs(tsmc.pct - (220_000 / 600_000) * 100) < 1e-9);
  assert.equal(tsmc.isDirect, true);
  assert.equal(tsmc.sources.length, 3);

  // 00646 的 US0378331005 應展開為 AAPL US（50,000 * 8% = 4,000）
  const aapl = xray.exposures.find(e => e.code === 'AAPL US');
  assert.ok(aapl, '00646 應展開蘋果個股曝險');
  assert.equal(aapl.displayCode, 'AAPL');
  assert.equal(aapl.market, 'foreign');
  assert.equal(aapl.marketLabel, '美股');
  assert.equal(aapl.amount, 4_000);

  // TX 期貨與美債 ISIN 不得出現在 exposures
  assert.equal(xray.exposures.some(e => e.code === 'TX'), false);
  assert.equal(xray.exposures.some(e => e.code === 'US912810UK24'), false);

  // 覆蓋分類加總應等於總市值：
  // 直接 10萬 + 穿透台股 15.02萬 + 海外個股 0.4萬 + 未揭露 ((20-12)+(10-3.02)+(5-0.4)=19.58萬) + 無法穿透 (10+5=15萬) = 60萬
  assert.equal(xray.directStockValue, 100_000);
  assert.ok(Math.abs(xray.penetratedEtfValue - 150_200) < 1e-6);
  assert.ok(Math.abs(xray.foreignStockValue - 4_000) < 1e-6);
  assert.ok(Math.abs(xray.unrevealedEtfValue - 195_800) < 1e-6);
  assert.equal(xray.unpenetrableValue, 150_000);
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);

  // 各檔穿透狀態正確：00646 改為 monthly，00679B 與 SPY 仍為無法穿透
  const bondRow = xray.breakdown.find(b => b.code === '00679B')!;
  assert.equal(bondRow.status, 'unpenetrable');
  assert.equal(bondRow.unpenetrableKind, 'bond');
  const usRow = xray.breakdown.find(b => b.code === 'SPY')!;
  assert.equal(usRow.status, 'unpenetrable');
  assert.equal(usRow.unpenetrableKind, 'us');
  const foreignRow = xray.breakdown.find(b => b.code === '00646')!;
  assert.equal(foreignRow.status, 'monthly');
  assert.equal(foreignRow.coveredPct, 8);
  assert.equal(foreignRow.note, '海外 ETF，已展開月報前十大（第 11 名以後未揭露）');
});

test('跨國主動式 ETF（如 00420A）台股與海外成分皆展開，缺報價標的不 crash 且不計入分母', () => {
  const xray = buildPortfolioXray({
    holdings: [
      { code: '00420A', shares: 1000 }, // 市值 20,000：2330 10%=2,000；6857 JP 8%=1,600；000660 KS 7%=1,400
      { code: 'VOO', shares: 10, m: 'us' }, // 缺報價
    ],
    etfs: ETFS,
    top10: TOP10,
    active: ACTIVE,
    yields: YIELDS,
    stockDivs: STOCK_DIVS,
  });
  assert.equal(xray.totalValue, 20_000);
  assert.equal(xray.pricedCount, 1);
  assert.equal(xray.unpriced.length, 1);
  assert.equal(xray.unpriced[0].code, 'VOO');
  assert.equal(xray.exposures.length, 3);
  assert.equal(xray.exposures[0].code, '2330');
  assert.equal(xray.exposures[0].amount, 2_000);
  assert.equal(xray.exposures[1].code, '6857 JP');
  assert.equal(xray.exposures[1].displayCode, '6857');
  assert.equal(xray.exposures[1].market, 'foreign');
  assert.equal(xray.exposures[1].marketLabel, '日股');
  assert.ok(Math.abs(xray.exposures[1].amount - 1_600) < 1e-6);
  assert.equal(xray.exposures[2].code, '000660 KS');
  assert.equal(xray.exposures[2].marketLabel, '韓股');
  assert.ok(Math.abs(xray.exposures[2].amount - 1_400) < 1e-6);
  assert.ok(Math.abs(xray.penetratedEtfValue - 2_000) < 1e-6);
  assert.ok(Math.abs(xray.foreignStockValue - 3_000) < 1e-6);
  assert.ok(Math.abs(xray.unrevealedEtfValue - 15_000) < 1e-6);
  assert.equal(xray.unpenetrableValue, 0);
  const b00420 = xray.breakdown.find(b => b.code === '00420A')!;
  assert.equal(b00420.note, '跨市場 ETF，台股與海外成分皆已展開（每日持股）');
});

test('海外個股合併：ISIN 與「代號 交易所」合併成同一列、中文名優先、無對照保留 ISIN、無明細海外 ETF 仍無法穿透', () => {
  const etfs: Etf[] = [
    mkEtf('00646', '元大S&P500', 'cat-foreign'),
    mkEtf('00988A', '主動統一全球創新', 'cat-foreign', true),
    mkEtf('00757', '統一FANG+', 'cat-foreign'),
  ];
  const top10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '00646': {
        name: '元大S&P500',
        rows: [
          [1, '國外股票(含承銷)', 'US0378331005', 'APPLE, INC.', 8],
          [2, '國外股票(含承銷)', 'US5949181045', 'MICROSOFT CORP.', 6],
          [3, '國外股票(含承銷)', 'DE000UNMAP01', 'SIEMENS, AG.', 2],
        ],
      },
    },
  };
  const active = {
    meta: { updated: '2026-11-26', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00988A': {
        name: '主動統一全球創新', issuer: '統一投信', asof: '2026-11-25', changes: [],
        holdings: [
          ['AAPL US', '蘋果', 1000, 5],
          ['MSFT UW', 'MICROSOFT CORP(微軟公司)', 1000, 4],
        ],
      },
    },
  } as unknown as ActiveData;
  const yields: YieldData = {
    meta: { asof: '2026-11-25' },
    yields: {
      '00646': { price: 50 },   // 1000 股 = 50,000
      '00988A': { price: 100 }, // 1000 股 = 100,000
      '00757': { price: 100 },  // 500 股 = 50,000（無明細 → 無法穿透）
    },
  };

  const xray = buildPortfolioXray({
    holdings: [
      { code: '00646', shares: 1000 },
      { code: '00988A', shares: 1000 },
      { code: '00757', shares: 500 },
    ],
    etfs,
    top10,
    active,
    yields,
    stockDivs: STOCK_DIVS,
  });

  // 總市值 200,000
  assert.equal(xray.totalValue, 200_000);

  // AAPL：00646 (50,000*8%=4,000) + 00988A (100,000*5%=5,000) = 9,000（佔 4.5%）
  const aapl = xray.exposures.find(e => e.code === 'AAPL US');
  assert.ok(aapl, 'ISIN US0378331005 與 AAPL US 應合併為同一列');
  assert.equal(aapl.displayCode, 'AAPL');
  assert.equal(aapl.name, '蘋果', '同一家公司有中文名時應優先採用中文');
  assert.equal(aapl.marketLabel, '美股');
  assert.equal(aapl.amount, 9_000);
  assert.ok(Math.abs(aapl.pct - 4.5) < 1e-9);
  assert.equal(aapl.sources.length, 2);

  // MSFT：00646 (50,000*6%=3,000) + 00988A (MSFT UW 正規化為 MSFT US，100,000*4%=4,000) = 7,000
  const msft = xray.exposures.find(e => e.code === 'MSFT US');
  assert.ok(msft, 'MSFT UW 應正規化並與 US5949181045 合併');
  assert.equal(msft.displayCode, 'MSFT');
  assert.equal(msft.name, '微軟公司', '應從 MICROSOFT CORP(微軟公司) 取出括號內中文');
  assert.equal(msft.amount, 7_000);
  assert.equal(msft.sources.length, 2);

  // 未對照 ISIN：保留顯示，整理英文標點，標註 isIsin 與德股
  const siemens = xray.exposures.find(e => e.code === 'DE000UNMAP01');
  assert.ok(siemens, '查無對照的 ISIN 仍須呈現');
  assert.equal(siemens.displayCode, 'DE000UNMAP01');
  assert.equal(siemens.isIsin, true);
  assert.equal(siemens.marketLabel, '德股');
  assert.equal(siemens.name, 'SIEMENS AG');
  assert.equal(siemens.amount, 1_000);

  // 覆蓋金額：海外個股 17,000 + 未揭露 ((50,000-8,000)+(100,000-9,000)=133,000) + 無法穿透 50,000 (00757) = 200,000
  assert.equal(xray.foreignStockValue, 17_000);
  assert.equal(xray.unrevealedEtfValue, 133_000);
  assert.equal(xray.unpenetrableValue, 50_000);
  assert.equal(xray.breakdown.find(b => b.code === '00757')?.status, 'unpenetrable');
});

test('直接持有美股個股 ANT 與 00988A 穿透合併成一列且金額正確，美股 ETF 仍無法穿透', () => {
  const etfs: Etf[] = [
    mkEtf('00988A', '主動統一全球創新', 'cat-foreign', true),
  ];
  const active = {
    meta: { updated: '2026-11-27', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00988A': {
        name: '主動統一全球創新', issuer: '統一投信', asof: '2026-11-26', changes: [],
        holdings: [
          ['ANT US', 'Anthropic PBC', 1000, 5],
        ],
      },
    },
  } as unknown as ActiveData;
  const yields: YieldData = {
    meta: { asof: '2026-11-26' },
    yields: {
      '00988A': { price: 100 }, // 1000 股 = 100,000（ANT 佔 5% = 5,000）
    },
  };

  // 投組總市值 = 直接 ANT (3,000*10=30,000) + 00988A (100*1000=100,000) + 美股 ETF SPY (1,000*20=20,000) = 150,000
  const xray = buildPortfolioXray({
    holdings: [
      { code: 'ANT', shares: 10, m: 'us', k: 'stock', acct: '美股戶' },
      { code: '00988A', shares: 1000, acct: '台股戶' },
      { code: 'SPY', shares: 20, m: 'us', acct: '美股戶' },
    ],
    etfs,
    top10: null,
    active,
    yields,
    stockDivs: null,
    usPricesTwd: new Map([['ANT', 3000], ['SPY', 1000]]),
    usNames: new Map([['SPY', 'SPDR S&P 500 ETF']]),
    usStockNames: new Map([['ANT', 'Anthropic PBC Class A']]),
  });

  assert.equal(xray.totalValue, 150_000);
  assert.equal(xray.exposures.length, 1, '直接持有 ANT 與 00988A 的 ANT US 應合併為單一列');

  const ant = xray.exposures[0];
  assert.equal(ant.code, 'ANT US');
  assert.equal(ant.displayCode, 'ANT');
  assert.equal(ant.market, 'foreign');
  assert.equal(ant.marketLabel, '美股');
  assert.equal(ant.isDirect, true);
  assert.equal(ant.directAmount, 30_000);
  assert.equal(ant.etfAmount, 5_000);
  assert.equal(ant.amount, 35_000);
  assert.ok(Math.abs(ant.pct - (35_000 / 150_000) * 100) < 1e-9);
  assert.equal(ant.sources.length, 2);
  assert.equal(ant.sources[0].kind, 'direct');
  assert.equal(ant.sources[0].amount, 30_000);
  assert.equal(ant.sources[1].code, '00988A');
  assert.equal(ant.sources[1].amount, 5_000);

  // 覆蓋金額：海外個股 35,000（直接 30,000 + ETF 穿透 5,000）、未揭露 95,000、無法穿透 20,000（SPY）
  assert.equal(xray.directStockValue, 0);
  assert.equal(xray.knownTwPct, 0);
  assert.equal(xray.foreignStockValue, 35_000);
  assert.equal(xray.unrevealedEtfValue, 95_000);
  assert.equal(xray.unpenetrableValue, 20_000);
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);

  // 各檔狀態：ANT 為直接持有美股個股；SPY 維持無法穿透
  const antRow = xray.breakdown.find(b => b.code === 'ANT')!;
  assert.equal(antRow.kind, 'us-stock');
  assert.equal(antRow.status, 'direct');
  assert.equal(antRow.coveredPct, 100);
  const spyRow = xray.breakdown.find(b => b.code === 'SPY')!;
  assert.equal(spyRow.kind, 'us');
  assert.equal(spyRow.status, 'unpenetrable');
  assert.equal(spyRow.unpenetrableKind, 'us');
  // 美股個股不進台股 directWeights，避免誤配台股行事曆與重訊
  assert.equal(xray.directWeights.has('ANT'), false);
});

test('台股 6857 與海外 6857 JP 不混算，且四項台股健檢絕不誤配海外代號', () => {
  const stockDivsWith6857: StockDividendData = {
    meta: { updated: '2026-11-26', source: 'TWSE', note: '' },
    stocks: {
      ...STOCK_DIVS.stocks,
      '6857': { n: '台股測試', m: 'twse', c: 100, ev: [] },
    },
  };

  // A. 同時持有台股 6857 與含 6857 JP 的 00420A：兩列分開不合併
  const both = buildPortfolioXray({
    holdings: [
      { code: '6857', shares: 100 },   // 台股 10,000
      { code: '00420A', shares: 1000 }, // 20,000，含 6857 JP 8% = 1,600
    ],
    etfs: ETFS,
    top10: TOP10,
    active: ACTIVE,
    yields: YIELDS,
    stockDivs: stockDivsWith6857,
  });
  const tw6857 = both.exposures.find(e => e.code === '6857');
  const jp6857 = both.exposures.find(e => e.code === '6857 JP');
  assert.ok(tw6857 && jp6857, '台股 6857 與 6857 JP 應各自獨立一列');
  assert.equal(tw6857.market, 'tw');
  assert.equal(tw6857.amount, 10_000);
  assert.equal(jp6857.market, 'foreign');
  assert.equal(jp6857.displayCode, '6857');
  assert.equal(jp6857.amount, 1_600);

  // B. 只持有 00420A（僅有 6857 JP，沒有台股 6857）：四項台股健檢不可誤配 6857 或 6857 JP
  const onlyForeign6857 = buildPortfolioXray({
    holdings: [{ code: '00420A', shares: 1000 }],
    etfs: ETFS,
    top10: TOP10,
    active: ACTIVE,
    yields: YIELDS,
    stockDivs: stockDivsWith6857,
  });
  const margin: MarginStateLite = { d: '2026-11-25', m: { '6857': 115, '6857 JP': 115 } };
  assert.equal(checkPortfolioMargin(onlyForeign6857, margin, 150).all.length, 0);

  const cb: CbData = {
    meta: { date: '2026-11-25', board: '2026-11-24', updated: '2026-11-26', count: 2, traded: 2, source: '', errors: [] },
    bonds: [
      mkBond({ c: '68571', n: '測試一', s: '6857', sn: '台股測試', cv1: 200 }),
      mkBond({ c: '68572', n: '誤配債', s: '6857 JP', sn: '愛德萬', cv1: 200 }),
    ],
    upcoming: [],
  };
  assert.equal(checkPortfolioCb(onlyForeign6857, cb).all.length, 0);

  const cal: CalendarData = {
    meta: { updated: '2026-11-26', until: '2027-02-01', source: '', errors: [] },
    exdiv: [
      { d: '2026-11-28', code: '6857', name: '台股測試', k: '息', cash: 1, stock: null, m: 'twse' },
      { d: '2026-11-29', code: '6857 JP', name: '愛德萬', k: '息', cash: 1, stock: null, m: 'twse' },
    ],
    meetings: [],
    calls: [],
  };
  assert.equal(checkPortfolioEvents(onlyForeign6857, cal, '2026-11-26', 14).length, 0);

  const news: NewsData = {
    meta: { updated: '2026-11-26T12:00:00+08:00', sources: ['公開資訊觀測站'], note: '', news: 0, filings: 2 },
    news: [],
    filings: [
      { code: '6857', name: '台股測試', subject: '重訊', at: '2026-11-26T10:00:00+08:00', market: '上市', clause: '1', u: 'https://mopsov.twse.com.tw/', known: true },
      { code: '6857 JP', name: '愛德萬', subject: '誤配', at: '2026-11-26T10:00:00+08:00', market: '上市', clause: '1', u: 'https://mopsov.twse.com.tw/', known: true },
    ],
  };
  assert.equal(checkPortfolioFilings(onlyForeign6857, news).length, 0);
});

test('債券 ISIN 與國外掛牌 ETF 成分不計入個股，無法穿透金額正確', () => {
  const etfs: Etf[] = [
    mkEtf('009991', '測試連結海外ETF', 'cat-foreign'),
    mkEtf('009992', '測試股債混合ETF', 'cat-foreign'),
  ];
  const top10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '009991': {
        name: '測試連結海外ETF',
        rows: [
          [1, '公司債 無擔保', 'US037833ER75', 'APPLE INC', 10],
          [2, '政府公債', 'XS2345678901', 'EURO BOND 3.5% 2030', 8],
          [3, '國外掛牌交易之ETF', 'US4642872000', 'ISHARES CORE S&P 500 ETF', 50],
        ],
      },
      '009992': {
        name: '測試股債混合ETF',
        rows: [
          [1, '國外股票(含承銷)', 'US0378331005', 'APPLE INC', 10],
          [2, '公司債 無擔保', 'US037833ER75', 'APPLE INC', 15],
        ],
      },
    },
  };
  const yields: YieldData = {
    meta: { asof: '2026-11-25' },
    yields: {
      '009991': { price: 20 }, // 1000 股 = 20,000（全為債券與 ETF → 無法穿透）
      '009992': { price: 30 }, // 1000 股 = 30,000（僅展開 10% 股票 = 3,000）
    },
  };

  const xray = buildPortfolioXray({
    holdings: [
      { code: '009991', shares: 1000 },
      { code: '009992', shares: 1000 },
    ],
    etfs,
    top10,
    active: null,
    yields,
    stockDivs: null,
  });

  assert.equal(xray.exposures.length, 1);
  assert.equal(xray.exposures[0].code, 'AAPL US');
  assert.equal(xray.exposures[0].amount, 3_000, '公司債 US037833ER75 不可算成個股');
  assert.equal(xray.foreignStockValue, 3_000);
  assert.equal(xray.unrevealedEtfValue, 27_000);
  assert.equal(xray.unpenetrableValue, 20_000);
  assert.equal(xray.breakdown.find(b => b.code === '009991')?.status, 'unpenetrable');
});

test('低融資維持率、可轉債賣壓（排除交換債）、未來 14 天行事曆與重大訊息交叉檢查＋缺檔容錯', () => {
  const xray = buildPortfolioXray({
    holdings: [
      { code: '0050', shares: 2000 },
      { code: '00981A', shares: 2000 },
      { code: '2330', shares: 100 },
    ],
    etfs: ETFS,
    top10: TOP10,
    active: ACTIVE,
    yields: YIELDS,
    stockDivs: STOCK_DIVS,
  });

  // 1. 低維持率
  const margin: MarginStateLite = {
    d: '2026-11-25',
    m: { '2330': 168.5, '2454': 142.3, '3017': 126.4, '6669': 122.0 },
  };
  const mc = checkPortfolioMargin(xray, margin, 150);
  assert.equal(mc.available, true);
  assert.equal(mc.below130Count, 2);
  assert.equal(mc.below150Count, 3);
  assert.equal(mc.lowest?.code, '6669');
  // 6669 曝險 200 / 400,000 = 0.05% < 0.5%，在 major 篩選下會被隱藏
  const majorMargin = mc.flagged.filter(r => matchesHealthFilter(r, 'major'));
  assert.deepEqual(majorMargin.map(r => r.code), ['3017', '2454']);
  assert.equal(checkPortfolioMargin(xray, null).available, false);

  // 2. 可轉債（交換債 exch: true 必須排除）
  const cb: CbData = {
    meta: { date: '2026-11-25', board: '2026-11-24', updated: '2026-11-26', count: 3, traded: 3, source: '', errors: [] },
    bonds: [
      mkBond({ c: '30171', n: '奇鋐一', s: '3017', sn: '奇鋐', px: 135, cv: 140, prem: -3.5, cv1: 80, tot: 1e8, out: 6e7 }),
      mkBond({ c: '24541', n: '交換債', s: '2454', sn: '聯發科', exch: true, cv1: 500 }),
      mkBond({ c: '23302', n: '台積二', s: '2330', sn: '台積電', px: 101, cv: 80, prem: 26, cv1: 0 }),
    ],
    upcoming: [],
  };
  const cbc = checkPortfolioCb(xray, cb);
  assert.equal(cbc.available, true);
  assert.equal(cbc.all.some(r => r.bond.c === '24541'), false, '交換債不可對應到標的股');
  assert.equal(cbc.pressured.length, 1);
  assert.equal(cbc.pressured[0].bond.c, '30171');
  assert.equal(cbc.pressured[0].pressureLevel, 2, '近月轉換 80 張＝800 萬／1 億＝8% >= 5%');
  assert.equal(checkPortfolioCb(xray, null).available, false);

  // 3. 未來 14 天行程（含直接持有 ETF 除息與穿透個股法說／股東會，不含 15 天後）
  const cal: CalendarData = {
    meta: { updated: '2026-11-26', until: '2027-02-01', source: '', errors: [] },
    exdiv: [
      { d: '2026-11-28', code: '0050', name: '元大台灣50', k: '息', cash: 1, stock: null, m: 'twse' },
      { d: '2026-12-15', code: '2330', name: '台積電', k: '息', cash: 7, stock: null, m: 'twse' },
    ],
    meetings: [
      { d: '2026-12-05', code: '2454', name: '聯發科', k: '臨時會', elect: false, place: '新竹', m: 'twse' },
    ],
    calls: [
      { d: '2026-12-01', code: '3017', name: '奇鋐', m: 'twse', t: '14:00', place: '線上', topic: 'Q3 財報' },
    ],
  };
  const evs = checkPortfolioEvents(xray, cal, '2026-11-26', 14);
  assert.deepEqual(evs.map(e => e.code), ['0050', '3017', '2454']);
  assert.equal(evs[0].isDirect, true);
  assert.equal(evs[0].targetKind, 'etf');
  assert.equal(evs[1].isDirect, false);
  assert.deepEqual(evs[1].viaEtfs, ['00981A']);
  assert.deepEqual(checkPortfolioEvents(xray, null, '2026-11-26', 14), []);

  // 4. 近期重大訊息
  const news: NewsData = {
    meta: { updated: '2026-11-26T12:00:00+08:00', sources: ['公開資訊觀測站'], note: '', news: 0, filings: 2 },
    news: [],
    filings: [
      { code: '2330', name: '台積電', subject: '董事會決議', at: '2026-11-26T10:00:00+08:00', market: '上市', clause: '11', u: 'https://mopsov.twse.com.tw/', known: true },
      { code: '9999', name: '無關公司', subject: '測試', at: '2026-11-26T11:00:00+08:00', market: '上市', clause: '1', u: 'https://mopsov.twse.com.tw/', known: false },
    ],
  };
  const fils = checkPortfolioFilings(xray, news);
  assert.equal(fils.length, 1);
  assert.equal(fils[0].filing.code, '2330');
  assert.equal(fils[0].isDirect, true);
  assert.deepEqual(checkPortfolioFilings(xray, null), []);
});

const ETFS_PATH = new URL('../public/data/etfs.json', import.meta.url);
const TOP10_PATH = new URL('../public/data/top10.json', import.meta.url);
const ACTIVE_PATH = new URL('../public/data/active_holdings.json', import.meta.url);
const YIELDS_PATH = new URL('../public/data/yields.json', import.meta.url);
const SDIV_PATH = new URL('../public/data/stock_dividends.json', import.meta.url);

test('真實資料整合：0050＋00878＋00981A＋00980A＋2330＋00679B 穿透結果合理、無期貨與債券滲入', {
  skip: (!existsSync(ETFS_PATH) || !existsSync(TOP10_PATH) || !existsSync(YIELDS_PATH)) && '缺少靜態資料檔',
}, () => {
  const etfs = (JSON.parse(readFileSync(ETFS_PATH, 'utf8')) as EtfDataset).etfs;
  const top10 = JSON.parse(readFileSync(TOP10_PATH, 'utf8')) as Top10Data;
  const active = existsSync(ACTIVE_PATH) ? JSON.parse(readFileSync(ACTIVE_PATH, 'utf8')) as ActiveData : null;
  const yields = JSON.parse(readFileSync(YIELDS_PATH, 'utf8')) as YieldData;
  const stockDivs = existsSync(SDIV_PATH) ? JSON.parse(readFileSync(SDIV_PATH, 'utf8')) as StockDividendData : null;

  const xray = buildPortfolioXray({
    holdings: [
      { code: '0050', shares: 2000 },
      { code: '00878', shares: 5000 },
      { code: '00981A', shares: 5000 },
      { code: '00980A', shares: 5000 },
      { code: '2330', shares: 100 },
      { code: '00679B', shares: 5000 },
    ],
    etfs,
    top10,
    active,
    yields,
    stockDivs,
  });

  assert.ok(xray.totalValue > 0);
  assert.equal(xray.hasLowerBound, true);
  assert.equal(xray.exposures[0]?.code, '2330', '同時持有 0050＋主動式＋台積電，最大曝險應為台積電');
  assert.ok(xray.exposures[0].sources.length >= 2);
  assert.equal(xray.exposures.some(e => e.code.startsWith('TX') || e.code.startsWith('WTX')), false, '不可把主動式期貨算進個股');
  assert.equal(xray.exposures.some(e => e.code.startsWith('US')), false, '不可把美債 ISIN 算進個股');
  const b00679 = xray.breakdown.find(b => b.code === '00679B');
  assert.equal(b00679?.status, 'unpenetrable');
  assert.equal(b00679?.unpenetrableKind, 'bond');
});

test('真實資料整合（海外＋跨市場）：00646＋00988A＋00990A＋00679B 展開海外個股且跨來源合併、不滲入債券', {
  skip: (!existsSync(ETFS_PATH) || !existsSync(TOP10_PATH) || !existsSync(ACTIVE_PATH) || !existsSync(YIELDS_PATH))
    && '缺少靜態資料檔',
}, () => {
  const etfs = (JSON.parse(readFileSync(ETFS_PATH, 'utf8')) as EtfDataset).etfs;
  const top10 = JSON.parse(readFileSync(TOP10_PATH, 'utf8')) as Top10Data;
  const active = JSON.parse(readFileSync(ACTIVE_PATH, 'utf8')) as ActiveData;
  const yields = JSON.parse(readFileSync(YIELDS_PATH, 'utf8')) as YieldData;
  const stockDivs = existsSync(SDIV_PATH) ? JSON.parse(readFileSync(SDIV_PATH, 'utf8')) as StockDividendData : null;

  const xray = buildPortfolioXray({
    holdings: [
      { code: '00646', shares: 2000 },
      { code: '00988A', shares: 10000 },
      { code: '00990A', shares: 10000 },
      { code: '00679B', shares: 3000 },
    ],
    etfs,
    top10,
    active,
    yields,
    stockDivs,
  });

  assert.ok(xray.totalValue > 0);
  assert.ok(xray.foreignStockValue > 0, '應展開海外個股曝險');
  const foreignExps = xray.exposures.filter(e => e.market === 'foreign');
  assert.ok(foreignExps.length > 0);
  assert.ok(
    foreignExps.some(e => e.sources.length >= 2),
    '同時出現在 00646 月報（ISIN）與主動式每日持股（代號 交易所）的海外股應合併成同一列',
  );
  assert.equal(xray.breakdown.find(b => b.code === '00646')?.status, 'monthly');
  assert.equal(xray.breakdown.find(b => b.code === '00988A')?.status, 'daily');
  assert.equal(xray.breakdown.find(b => b.code === '00679B')?.status, 'unpenetrable');
  assert.equal(xray.exposures.some(e => e.code.startsWith('XS') || e.code.startsWith('US9128')), false);
});

test('股別合併（009818 式月報 ISIN）：ALPHABET A 股 5.92%＋C 股 5.55% 合併成單一列 GOOGL 11.47%、來源顯示各股別且台股不受影響', () => {
  const etfs: Etf[] = [
    mkEtf('009818', '華南永昌NASDAQ 100科技', 'cat-foreign'),
  ];
  const top10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '009818': {
        name: '華南永昌NASDAQ 100科技',
        rows: [
          [1, '國外股票(含承銷)', 'US0378331005', 'APPLE INC', 15.24],
          [5, '國外股票(含承銷)', 'US02079K3059', 'ALPHABET INC-CL A', 5.92],
          [7, '國外股票(含承銷)', 'US02079K1079', 'ALPHABET INC-CL C', 5.55],
        ],
      },
    },
  };
  const yields: YieldData = {
    meta: { asof: '2026-11-26' },
    yields: {
      '009818': { price: 100 }, // 1000 股 = 100,000
    },
  };

  // 投組：009818 (100,000) + 台股 2330 (100 股 * 1000 = 100,000) = 200,000
  const xray = buildPortfolioXray({
    holdings: [
      { code: '009818', shares: 1000 },
      { code: '2330', shares: 100 },
    ],
    etfs,
    top10,
    active: null,
    yields,
    stockDivs: STOCK_DIVS,
  });

  assert.equal(xray.totalValue, 200_000);
  assert.equal(xray.exposures.some(e => e.code === 'GOOG US'), false, 'GOOG US 應已併入 GOOGL US');

  const googl = xray.exposures.find(e => e.code === 'GOOGL US');
  assert.ok(googl, '009818 的 Alphabet A／C 股應合併成單一列 GOOGL US');
  assert.equal(googl.displayCode, 'GOOGL');
  assert.equal(googl.name, 'ALPHABET INC', '代表列名稱應去掉 -CL A／-CL C 股別字樣');
  assert.equal(googl.market, 'foreign');
  assert.equal(googl.marketLabel, '美股');
  assert.ok(Math.abs(googl.amount - 11_470) < 1e-6, '100,000 × (5.92% + 5.55%) = 11,470');
  assert.ok(Math.abs(googl.pct - 5.735) < 1e-9);
  assert.equal(googl.sources.length, 1);

  const src = googl.sources[0];
  assert.equal(src.code, '009818');
  assert.ok(Math.abs(src.weightInSource - 11.47) < 1e-9);
  assert.ok(src.shareClasses && src.shareClasses.length === 2);
  assert.equal(src.shareClasses[0].code, 'GOOGL');
  assert.equal(src.shareClasses[0].label, 'A 股');
  assert.equal(src.shareClasses[0].weight, 5.92);
  assert.equal(src.shareClasses[1].code, 'GOOG');
  assert.equal(src.shareClasses[1].label, 'C 股');
  assert.equal(src.shareClasses[1].weight, 5.55);
  assert.equal(formatShareClasses(src.shareClasses, src.weightInSource), 'A 股 5.92%＋C 股 5.55%＝11.47%');

  const b009818 = xray.breakdown.find(b => b.code === '009818')!;
  assert.equal(b009818.stockCount, 2, '合併後 009818 展開為 AAPL 與 GOOGL 兩家公司');
  assert.ok(Math.abs(b009818.coveredPct - 26.71) < 1e-9);

  // 台股 2330 完全不受影響
  const tsmc = xray.exposures.find(e => e.code === '2330');
  assert.ok(tsmc);
  assert.equal(tsmc.displayCode, '2330');
  assert.equal(tsmc.name, '台積電');
  assert.equal(tsmc.amount, 100_000);
  assert.equal(tsmc.sources[0].shareClasses, undefined);
});

test('股別合併（主動式每日持股）：GOOG US＋GOOGL US 合併、中文名優先並去掉股別字樣', () => {
  const etfs: Etf[] = [
    mkEtf('00983A', '主動中信ARK創新', 'cat-foreign', true),
    mkEtf('00990A', '主動元大AI新經濟', 'cat-foreign', true),
  ];
  const active = {
    meta: { updated: '2026-11-26', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00983A': {
        name: '主動中信ARK創新', issuer: '中國信託投信', asof: '2026-11-25', changes: [],
        holdings: [
          ['GOOG US', 'Alphabet公司 Class C', 1000, 4],
          ['GOOGL UW', 'ALPHABET INC-CL A', 1000, 6],
        ],
      },
      '00990A': {
        name: '主動元大AI新經濟', issuer: '元大投信', asof: '2026-11-25', changes: [],
        holdings: [
          ['GOOG US', 'ALPHABET INC-CL C', 1000, 3],
        ],
      },
    },
  } as unknown as ActiveData;
  const yields: YieldData = {
    meta: { asof: '2026-11-26' },
    yields: {
      '00983A': { price: 100 }, // 1000 股 = 100,000 -> GOOGL 10% = 10,000
      '00990A': { price: 100 }, // 1000 股 = 100,000 -> GOOG 3% = 3,000
    },
  };

  const xray = buildPortfolioXray({
    holdings: [
      { code: '00983A', shares: 1000 },
      { code: '00990A', shares: 1000 },
    ],
    etfs,
    top10: null,
    active,
    yields,
    stockDivs: null,
  });

  assert.equal(xray.exposures.length, 1);
  const googl = xray.exposures[0];
  assert.equal(googl.code, 'GOOGL US');
  assert.equal(googl.displayCode, 'GOOGL');
  assert.equal(googl.name, 'Alphabet公司', '有中文名應優先採用中文並去掉尾端 Class C');
  assert.ok(Math.abs(googl.amount - 13_000) < 1e-6);
  assert.equal(googl.sources.length, 2);

  const s983 = googl.sources.find(s => s.code === '00983A')!;
  assert.ok(s983.shareClasses);
  assert.equal(formatShareClasses(s983.shareClasses, s983.weightInSource), 'A 股 6.00%＋C 股 4.00%＝10.00%');

  const s990 = googl.sources.find(s => s.code === '00990A')!;
  assert.ok(s990.shareClasses);
  assert.equal(formatShareClasses(s990.shareClasses, s990.weightInSource), 'C 股 3.00%');
});

test('股別合併（直接持有美股個股）：直接持有 GOOG（k:stock）與 ETF 的 GOOGL 合併成一列', () => {
  const etfs: Etf[] = [
    mkEtf('009818', '華南永昌NASDAQ 100科技', 'cat-foreign'),
  ];
  const top10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '009818': {
        name: '華南永昌NASDAQ 100科技',
        rows: [
          [5, '國外股票(含承銷)', 'US02079K3059', 'ALPHABET INC-CL A', 5.92],
          [7, '國外股票(含承銷)', 'US02079K1079', 'ALPHABET INC-CL C', 5.55],
        ],
      },
    },
  };
  const yields: YieldData = {
    meta: { asof: '2026-11-26' },
    yields: {
      '009818': { price: 100 }, // 1000 股 = 100,000 -> 11.47% = 11,470
    },
  };

  // 直接持有 GOOG 10 股 * 5,000 = 50,000 + 009818 100,000 = 150,000
  const xray = buildPortfolioXray({
    holdings: [
      { code: 'GOOG', shares: 10, m: 'us', k: 'stock', acct: '美股戶' },
      { code: '009818', shares: 1000, acct: '台股戶' },
    ],
    etfs,
    top10,
    active: null,
    yields,
    stockDivs: null,
    usPricesTwd: new Map([['GOOG', 5000]]),
    usStockNames: new Map([['GOOG', 'Alphabet Inc. Class C']]),
  });

  assert.equal(xray.exposures.length, 1);
  const googl = xray.exposures[0];
  assert.equal(googl.code, 'GOOGL US');
  assert.equal(googl.displayCode, 'GOOGL');
  assert.equal(googl.name, 'Alphabet Inc');
  assert.equal(googl.isDirect, true);
  assert.equal(googl.directAmount, 50_000);
  assert.ok(Math.abs(googl.etfAmount - 11_470) < 1e-6);
  assert.ok(Math.abs(googl.amount - 61_470) < 1e-6);
  assert.equal(googl.sources.length, 2);
  assert.equal(googl.sources[0].kind, 'direct');
  assert.equal(googl.sources[0].code, 'GOOG');
  assert.deepEqual(googl.sources[0].shareClasses, [{ code: 'GOOG', label: 'C 股', weight: 100 }]);
  assert.equal(googl.sources[1].code, '009818');
  assert.equal(
    formatShareClasses(googl.sources[1].shareClasses!, googl.sources[1].weightInSource),
    'A 股 5.92%＋C 股 5.55%＝11.47%',
  );

  // 若未提供 usStockNames，名稱應採用 ETF 的公司名而非退化成代號 GOOG
  const xrayNoUsName = buildPortfolioXray({
    holdings: [
      { code: 'GOOG', shares: 10, m: 'us', k: 'stock' },
      { code: '009818', shares: 1000 },
    ],
    etfs,
    top10,
    active: null,
    yields,
    stockDivs: null,
    usPricesTwd: new Map([['GOOG', 5000]]),
  });
  assert.equal(xrayNoUsName.exposures[0].name, 'ALPHABET INC');
});

test('股別合併（波克夏 BRK/B 與 BRK.A、三星電子普通股／特別股、其餘對照表與名稱清理）', () => {
  const etfs: Etf[] = [
    mkEtf('00999A', '測試全球主動', 'cat-foreign', true),
  ];
  const active = {
    meta: { updated: '2026-11-26', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00999A': {
        name: '測試全球主動', issuer: '測試投信', asof: '2026-11-26', changes: [],
        holdings: [
          ['BRK/B US', 'BERKSHIRE HATHAWAY INC-CL B', 1000, 5],
          ['BRK.A UW', 'BERKSHIRE HATHAWAY INC-CL A', 10, 3],
          ['005935 KP', 'SAMSUNG ELECTRONICS CO LTD-PREF', 500, 2],
          ['005930 KS', 'SAMSUNG ELECTRONICS CO LTD', 1000, 8],
          ['2330', '台積電', 1000, 10],
        ],
      },
    },
  } as unknown as ActiveData;
  const yields: YieldData = {
    meta: { asof: '2026-11-26' },
    yields: {
      '00999A': { price: 100 }, // 1000 股 = 100,000
    },
  };

  const xray = buildPortfolioXray({
    holdings: [
      { code: '00999A', shares: 1000 },
      { code: 'BRK-A', shares: 1, m: 'us', k: 'stock' }, // 市值 20,000，正規化為 BRK.A -> BRK.B US
    ],
    etfs,
    top10: null,
    active,
    yields,
    stockDivs: STOCK_DIVS,
    usPricesTwd: new Map([['BRK-A', 20_000]]),
    usStockNames: new Map([['BRK-A', 'Berkshire Hathaway Inc. Class A']]),
  });

  // 波克夏：直接 BRK-A (20,000) + ETF BRK/B 5% (5,000) + BRK.A 3% (3,000) = 28,000
  const brk = xray.exposures.find(e => e.code === 'BRK.B US');
  assert.ok(brk, 'BRK/B、BRK.A 與 BRK-A 應合併為 BRK.B US');
  assert.equal(brk.displayCode, 'BRK.B');
  assert.equal(brk.name, 'BERKSHIRE HATHAWAY INC');
  assert.equal(brk.directAmount, 20_000);
  assert.ok(Math.abs(brk.etfAmount - 8_000) < 1e-6);
  assert.ok(Math.abs(brk.amount - 28_000) < 1e-6);
  const brkEtf = brk.sources.find(s => s.code === '00999A')!;
  assert.equal(formatShareClasses(brkEtf.shareClasses!, brkEtf.weightInSource), 'A 股 3.00%＋B 股 5.00%＝8.00%');
  const brkDirect = brk.sources.find(s => s.kind === 'direct')!;
  assert.deepEqual(brkDirect.shareClasses, [{ code: 'BRK.A', label: 'A 股', weight: 100 }]);

  // 三星電子：005935 KP (特別股 2%) + 005930 KS (普通股 8%) = 10% (10,000)
  const samsung = xray.exposures.find(e => e.code === '005930 KS');
  assert.ok(samsung, '三星特別股 005935 KS 應併入普通股 005930 KS');
  assert.equal(samsung.displayCode, '005930');
  assert.equal(samsung.marketLabel, '韓股');
  assert.equal(samsung.name, 'SAMSUNG ELECTRONICS CO LTD');
  assert.ok(Math.abs(samsung.amount - 10_000) < 1e-6);
  assert.equal(
    formatShareClasses(samsung.sources[0].shareClasses!, samsung.sources[0].weightInSource),
    '普通股 8.00%＋特別股 2.00%＝10.00%',
  );

  // 台股 2330 不受影響
  const tsmc = xray.exposures.find(e => e.code === '2330');
  assert.ok(tsmc);
  assert.equal(tsmc.amount, 10_000);
  assert.equal(tsmc.sources[0].shareClasses, undefined);

  // 對照表覆蓋所有指定多股別標的
  for (const [alias, target] of [
    ['GOOG US', 'GOOGL US'],
    ['BRK.A US', 'BRK.B US'],
    ['FOX US', 'FOXA US'],
    ['NWS US', 'NWSA US'],
    ['ZG US', 'Z US'],
    ['UA US', 'UAA US'],
    ['LBRDA US', 'LBRDK US'],
    ['LEN.B US', 'LEN US'],
    ['HEI.A US', 'HEI US'],
    ['BF.A US', 'BF.B US'],
    ['MOG.B US', 'MOG.A US'],
    ['005935 KS', '005930 KS'],
  ]) {
    assert.equal(SHARE_CLASS_ALIAS[alias], target);
  }

  // 名稱清理：去掉股別字樣但保留正常港股與公司名稱
  assert.equal(cleanForeignName('ALPHABET INC-CL A').name, 'ALPHABET INC');
  assert.equal(cleanForeignName('Alphabet公司 Class C').name, 'Alphabet公司');
  assert.equal(cleanForeignName('Comcast Corp Cl A').name, 'Comcast Corp');
  assert.equal(cleanForeignName('VISA INC-CLASS A SHARES').name, 'VISA INC');
  assert.equal(cleanForeignName('三星電子特別股').name, '三星電子');
  assert.equal(cleanForeignName('阿里巴巴-SW').name, '阿里巴巴-SW');
  assert.equal(cleanForeignName('SIEMENS, AG.').name, 'SIEMENS AG');
});

test('真實資料整合（009818 股別合併）：月報 ALPHABET A／C 股合併成單一列 GOOGL', {
  skip: (!existsSync(ETFS_PATH) || !existsSync(TOP10_PATH) || !existsSync(YIELDS_PATH)) && '缺少靜態資料檔',
}, () => {
  const etfs = (JSON.parse(readFileSync(ETFS_PATH, 'utf8')) as EtfDataset).etfs;
  const top10 = JSON.parse(readFileSync(TOP10_PATH, 'utf8')) as Top10Data;
  const yields = JSON.parse(readFileSync(YIELDS_PATH, 'utf8')) as YieldData;
  const rows = top10.etfs['009818']?.rows ?? [];
  const clA = rows.find(r => r[2] === 'US02079K3059')?.[4] ?? 0;
  const clC = rows.find(r => r[2] === 'US02079K1079')?.[4] ?? 0;
  if (!(clA > 0 && clC > 0)) return;

  const xray = buildPortfolioXray({
    holdings: [{ code: '009818', shares: 1000 }],
    etfs,
    top10,
    active: null,
    yields,
    stockDivs: null,
  });

  assert.equal(xray.exposures.some(e => e.code === 'GOOG US'), false, '不應再出現獨立的 GOOG US 列');
  const googl = xray.exposures.find(e => e.code === 'GOOGL US');
  assert.ok(googl, '009818 應有合併後的 GOOGL US 列');
  assert.equal(googl.displayCode, 'GOOGL');
  assert.equal(googl.sources.length, 1);
  assert.ok(Math.abs(googl.sources[0].weightInSource - (clA + clC)) < 1e-9);
  assert.equal(googl.sources[0].shareClasses?.length, 2);
});

test('台灣 ADR 併回台股：0050（2330）＋00830 月報 TSM＋00409A 每日 TSM＋直接持有 TSM 合併成一列 2330，覆蓋度加總 100% 且四項台股健檢用合併佔比', () => {
  const etfs: Etf[] = [
    mkEtf('0050', '元大台灣50', 'cat-domestic'),
    mkEtf('00830', '國泰費城半導體', 'cat-foreign'),
    mkEtf('00409A', '主動復華全球未來50', 'cat-foreign', true),
  ];
  const top10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '0050': {
        name: '元大台灣50',
        rows: [
          [1, '國內上市', '2330', '台積電', 50],
          [2, '國內上市', '2454', '聯發科', 10],
        ],
      },
      '00830': {
        name: '國泰費城半導體',
        rows: [
          [1, '國外股票(含承銷)', 'US67066G1040', 'NVIDIA CORP', 12],
          [7, '國外股票(含承銷)', 'US8740391003', '台灣積體電路製造股份有限公司', 4.22],
        ],
      },
    },
  };
  const active = {
    meta: { updated: '2026-11-26', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00409A': {
        name: '主動復華全球未來50', issuer: '復華投信', asof: '2026-11-25', changes: [],
        holdings: [
          ['TSM US', '台灣積體電路製造股份有限公司', 27000, 3.26],
          ['NVDA US', '輝達公司', 46000, 4],
        ],
      },
    },
  } as unknown as ActiveData;
  const yields: YieldData = {
    meta: { asof: '2026-11-26' },
    yields: {
      '0050': { price: 100 },   // 1,000 股 = 100,000（2330: 50,000, 2454: 10,000）
      '00830': { price: 50 },   // 2,000 股 = 100,000（NVDA: 12,000, TSM ADR: 4,220）
      '00409A': { price: 50 },  // 1,000 股 = 50,000（TSM ADR: 1,630, NVDA: 2,000）
    },
  };

  // 總市值 = 0050 (100,000) + 00830 (100,000) + 00409A (50,000) + 直接 TSM (10*5,000=50,000) = 300,000
  const xray = buildPortfolioXray({
    holdings: [
      { code: '0050', shares: 1000 },
      { code: '00830', shares: 2000 },
      { code: '00409A', shares: 1000 },
      { code: 'TSM', shares: 10, m: 'us', k: 'stock', acct: '美股戶' },
    ],
    etfs,
    top10,
    active,
    yields,
    stockDivs: STOCK_DIVS,
    usPricesTwd: new Map([['TSM', 5000]]),
    usStockNames: new Map([['TSM', 'Taiwan Semiconductor Manufacturing']]),
  });

  assert.equal(xray.totalValue, 300_000);
  assert.equal(xray.exposures.some(e => e.code === 'TSM US'), false, 'TSM US 必須併回 2330，不可另成海外列');

  // 2330 合併金額 = 0050 (50,000) + 00830 TSM (4,220) + 00409A TSM (1,630) + 直接 TSM (50,000) = 105,850
  const tsmc = xray.exposures[0];
  assert.equal(tsmc.code, '2330');
  assert.equal(tsmc.displayCode, '2330');
  assert.equal(tsmc.name, '台積電');
  assert.equal(tsmc.market, 'tw');
  assert.equal(tsmc.marketLabel, '台股');
  assert.equal(tsmc.hasAdr, true);
  assert.equal(tsmc.isDirect, true);
  assert.equal(tsmc.fromMonthly, true);
  assert.equal(tsmc.directAmount, 50_000);
  assert.ok(Math.abs(tsmc.etfAmount - 55_850) < 1e-6);
  assert.ok(Math.abs(tsmc.amount - 105_850) < 1e-6);
  const expectedTsmcPct = (105_850 / 300_000) * 100;
  assert.ok(Math.abs(tsmc.pct - expectedTsmcPct) < 1e-9);
  assert.equal(tsmc.sources.length, 4);

  const srcDirect = tsmc.sources.find(s => s.kind === 'direct')!;
  assert.equal(srcDirect.code, 'TSM');
  assert.equal(srcDirect.adrCode, 'TSM');
  assert.equal(srcDirect.amount, 50_000);
  assert.deepEqual(srcDirect.shareClasses, [{ code: 'TSM', label: 'TSM ADR', weight: 100 }]);

  const src00830 = tsmc.sources.find(s => s.code === '00830')!;
  assert.equal(src00830.adrCode, 'TSM');
  assert.equal(src00830.weightInSource, 4.22);
  assert.ok(Math.abs(src00830.amount - 4_220) < 1e-6);
  assert.equal(formatShareClasses(src00830.shareClasses!, src00830.weightInSource), 'TSM ADR 4.22%');

  const src00409 = tsmc.sources.find(s => s.code === '00409A')!;
  assert.equal(src00409.adrCode, 'TSM');
  assert.ok(Math.abs(src00409.amount - 1_630) < 1e-6);
  assert.equal(formatShareClasses(src00409.shareClasses!, src00409.weightInSource), 'TSM ADR 3.26%');

  const src0050 = tsmc.sources.find(s => s.code === '0050')!;
  assert.equal(src0050.adrCode, undefined);
  assert.equal(src0050.shareClasses, undefined);

  // 台股／海外家數：台股 2 檔（2330、2454），海外 1 檔（NVDA US）
  assert.equal(xray.exposures.filter(e => e.market === 'tw').length, 2);
  assert.equal(xray.exposures.filter(e => e.market === 'foreign').length, 1);

  // 覆蓋度分類：直接持股(台股) 50,000 + ETF穿透台股 65,850 + 海外個股 14,000 + 未揭露 170,150 = 300,000（100%）
  assert.equal(xray.directStockValue, 50_000);
  assert.ok(Math.abs(xray.penetratedEtfValue - 65_850) < 1e-6);
  assert.ok(Math.abs(xray.foreignStockValue - 14_000) < 1e-6);
  assert.ok(Math.abs(xray.unrevealedEtfValue - 170_150) < 1e-6);
  assert.equal(xray.unpenetrableValue, 0);
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);
  assert.ok(Math.abs(xray.knownTwPct - ((50_000 + 65_850) / 300_000) * 100) < 1e-9);

  // 各檔穿透明細：00830 計為台股 1 檔 + 海外 1 檔；直接 TSM 標註併入台股 2330
  const b00830 = xray.breakdown.find(b => b.code === '00830')!;
  assert.equal(b00830.twStockCount, 1);
  assert.equal(b00830.foreignStockCount, 1);
  assert.equal(b00830.stockCount, 2);
  const bTsm = xray.breakdown.find(b => b.code === 'TSM')!;
  assert.equal(bTsm.twStockCount, 1);
  assert.equal(bTsm.foreignStockCount, 0);
  assert.match(bTsm.note ?? '', /2330/);

  // 四項台股健檢皆須使用合併後的 2330 佔比（含 ADR），且直接持有 TSM 視同直接持有 2330
  const margin: MarginStateLite = { d: '2026-11-26', m: { '2330': 142.5 } };
  const mc = checkPortfolioMargin(xray, margin, 150);
  assert.equal(mc.flagged.length, 1);
  assert.equal(mc.flagged[0].code, '2330');
  assert.equal(mc.flagged[0].isDirect, true);
  assert.ok(Math.abs(mc.flagged[0].exposurePct - expectedTsmcPct) < 1e-9);
  assert.deepEqual([...mc.flagged[0].viaEtfs].sort(), ['00409A', '0050', '00830']);

  const cb: CbData = {
    meta: { date: '2026-11-26', board: '2026-11-25', updated: '2026-11-26', count: 1, traded: 1, source: '', errors: [] },
    bonds: [mkBond({ c: '23301', n: '台積一', s: '2330', sn: '台積電', cv1: 120, tot: 1e8, out: 8e7 })],
    upcoming: [],
  };
  const cbc = checkPortfolioCb(xray, cb);
  assert.equal(cbc.pressured.length, 1);
  assert.equal(cbc.pressured[0].stockCode, '2330');
  assert.equal(cbc.pressured[0].isDirect, true);
  assert.ok(Math.abs(cbc.pressured[0].exposurePct - expectedTsmcPct) < 1e-9);

  const cal: CalendarData = {
    meta: { updated: '2026-11-26', until: '2027-02-01', source: '', errors: [] },
    exdiv: [{ d: '2026-12-01', code: '2330', name: '台積電', k: '息', cash: 7, stock: null, m: 'twse' }],
    meetings: [],
    calls: [],
  };
  const evs = checkPortfolioEvents(xray, cal, '2026-11-26', 14);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].code, '2330');
  assert.equal(evs[0].isDirect, true);
  assert.ok(Math.abs(evs[0].exposurePct - expectedTsmcPct) < 1e-9);

  const news: NewsData = {
    meta: { updated: '2026-11-26T12:00:00+08:00', sources: ['公開資訊觀測站'], note: '', news: 0, filings: 1 },
    news: [],
    filings: [
      { code: '2330', name: '台積電', subject: '資本支出公告', at: '2026-11-26T10:00:00+08:00', market: '上市', clause: '11', u: 'https://mopsov.twse.com.tw/', known: true },
    ],
  };
  const fils = checkPortfolioFilings(xray, news);
  assert.equal(fils.length, 1);
  assert.equal(fils[0].filing.code, '2330');
  assert.equal(fils[0].isDirect, true);
  assert.ok(Math.abs(fils[0].exposurePct - expectedTsmcPct) < 1e-9);
});

test('台灣 ADR 對照（UMC→2303、ASX→3711、CHT→2412）、同 ETF 同時含台股與 ADR 合併與無 stockDivs 後備名稱', () => {
  const etfs: Etf[] = [
    mkEtf('00999X', '測試全球半導體主動', 'cat-foreign', true),
  ];
  const active = {
    meta: { updated: '2026-11-26', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00999X': {
        name: '測試全球半導體主動', issuer: '測試投信', asof: '2026-11-26', changes: [],
        holdings: [
          ['2330', '台灣積體電路製造', 1000, 5],
          ['TSM US', 'TAIWAN SEMIC-ADR', 1000, 3],
          ['UMC UN', 'UNITED MICROELECTRONICS ADR', 1000, 4],
          ['ASX US', 'ASE TECHNOLOGY HOLDING ADR', 1000, 3],
          ['CHT US', 'CHUNGHWA TELECOM ADR', 1000, 2],
        ],
      },
    },
  } as unknown as ActiveData;
  const yields: YieldData = {
    meta: { asof: '2026-11-26' },
    yields: { '00999X': { price: 100 } }, // 1,000 股 = 100,000
  };

  // 直接持有 UMC (100 股 * 200 = 20,000) + 00999X (100,000) = 120,000
  const xray = buildPortfolioXray({
    holdings: [
      { code: 'UMC', shares: 100, m: 'us', k: 'stock' },
      { code: '00999X', shares: 1000 },
    ],
    etfs,
    top10: null,
    active,
    yields,
    stockDivs: null,
    usPricesTwd: new Map([['UMC', 200]]),
    usStockNames: new Map([['UMC', 'United Microelectronics Corp. ADR']]),
  });

  assert.equal(xray.totalValue, 120_000);
  assert.equal(xray.foreignStockValue, 0, '全為台灣公司 ADR 併回台股，海外個股曝險應為 0');
  assert.equal(xray.exposures.every(e => e.market === 'tw'), true);
  assert.equal(xray.exposures.length, 4);

  // UMC → 2303：直接 20,000 + ETF 4,000 = 24,000
  const umc = xray.exposures.find(e => e.code === '2303');
  assert.ok(umc, 'UMC US／UMC UN 應併回 2303');
  assert.equal(umc.displayCode, '2303');
  assert.equal(umc.name, '聯電', '無 stockDivs 時仍應採用預設台股簡稱');
  assert.equal(umc.hasAdr, true);
  assert.equal(umc.isDirect, true);
  assert.equal(umc.directAmount, 20_000);
  assert.equal(umc.etfAmount, 4_000);
  assert.equal(umc.amount, 24_000);
  assert.equal(umc.sources.length, 2);

  // 同 ETF 同時持有 2330 (5%) 與 TSM US (3%) → 合併為單一來源 8%
  const tsmc = xray.exposures.find(e => e.code === '2330')!;
  assert.equal(tsmc.name, '台積電');
  assert.equal(tsmc.hasAdr, true);
  assert.equal(tsmc.amount, 8_000);
  assert.equal(tsmc.sources.length, 1);
  assert.equal(tsmc.sources[0].adrCode, 'TSM');
  assert.equal(
    formatShareClasses(tsmc.sources[0].shareClasses!, tsmc.sources[0].weightInSource),
    '台股 5.00%＋TSM ADR 3.00%＝8.00%',
  );

  // ASX → 3711、CHT → 2412
  const asx = xray.exposures.find(e => e.code === '3711');
  assert.ok(asx && asx.name === '日月光投控' && asx.amount === 3_000 && asx.hasAdr === true);
  const cht = xray.exposures.find(e => e.code === '2412');
  assert.ok(cht && cht.name === '中華電' && cht.amount === 2_000 && cht.hasAdr === true);

  // 覆蓋度加總仍為 100%
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);

  // 對照表覆蓋四檔指定台灣 ADR
  assert.deepEqual(TW_ADR_TO_TW, {
    'TSM US': '2330',
    'UMC US': '2303',
    'ASX US': '3711',
    'CHT US': '2412',
  });
});

test('真實資料整合（台灣 ADR 合併）：0050＋00830＋009815＋00409A 的 TSM 全部併入 2330 台股列', {
  skip: (!existsSync(ETFS_PATH) || !existsSync(TOP10_PATH) || !existsSync(ACTIVE_PATH) || !existsSync(YIELDS_PATH))
    && '缺少靜態資料檔',
}, () => {
  const etfs = (JSON.parse(readFileSync(ETFS_PATH, 'utf8')) as EtfDataset).etfs;
  const top10 = JSON.parse(readFileSync(TOP10_PATH, 'utf8')) as Top10Data;
  const active = JSON.parse(readFileSync(ACTIVE_PATH, 'utf8')) as ActiveData;
  const yields = JSON.parse(readFileSync(YIELDS_PATH, 'utf8')) as YieldData;
  const stockDivs = existsSync(SDIV_PATH) ? JSON.parse(readFileSync(SDIV_PATH, 'utf8')) as StockDividendData : null;

  const xray = buildPortfolioXray({
    holdings: [
      { code: '0050', shares: 1000 },
      { code: '00830', shares: 1000 },
      { code: '009815', shares: 5000 },
      { code: '00409A', shares: 5000 },
    ],
    etfs,
    top10,
    active,
    yields,
    stockDivs,
  });

  assert.equal(xray.exposures.some(e => e.code === 'TSM US'), false, '真實資料的 TSM 必須併入 2330');
  const tsmc = xray.exposures.find(e => e.code === '2330');
  assert.ok(tsmc, '應有合併後的 2330 台股列');
  assert.equal(tsmc.market, 'tw');
  assert.equal(tsmc.name, '台積電');

  const has00830Tsm = (top10.etfs['00830']?.rows ?? []).some(r => r[2] === 'US8740391003' && (r[4] ?? 0) > 0);
  if (has00830Tsm) {
    assert.equal(tsmc.hasAdr, true);
    assert.equal(tsmc.sources.find(s => s.code === '00830')?.adrCode, 'TSM');
  }
  const has009815Tsm = (top10.etfs['009815']?.rows ?? []).some(r => r[2] === 'US8740391003' && (r[4] ?? 0) > 0);
  if (has009815Tsm) {
    assert.equal(tsmc.sources.find(s => s.code === '009815')?.adrCode, 'TSM');
  }
  const has00409Tsm = (active.etfs['00409A']?.holdings ?? []).some(h => h[0] === 'TSM US' && h[3] > 0);
  if (has00409Tsm) {
    assert.equal(tsmc.sources.find(s => s.code === '00409A')?.adrCode, 'TSM');
  }

  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);
});

test('etfTopHoldings：月報與主動式每日持股排序、來源標示與約略曝險金額計算（缺市值回 null）', () => {
  // 月報 0050：市值 200,000 → 2330 (50% = 100,000)、2454 (10% = 20,000)，合計 60% = 120,000
  const m = etfTopHoldings({
    code: '0050',
    sec: 'cat-domestic',
    holdingValue: 200_000,
    top10: TOP10,
    active: ACTIVE,
    stockDivs: STOCK_DIVS,
  });
  assert.equal(m.status, 'ready');
  assert.equal(m.view.kind, 'monthly');
  assert.equal(m.view.sourceLabel, '公會月報 2026/10，第 11 名以後未揭露');
  assert.equal(m.view.rows.length, 2);
  assert.equal(m.view.totalCount, 2);
  assert.equal(m.view.rows[0].rank, 1);
  assert.equal(m.view.rows[0].code, '2330');
  assert.equal(m.view.rows[0].pct, 50);
  assert.equal(m.view.rows[0].exposureAmount, 100_000);
  assert.equal(m.view.rows[1].rank, 2);
  assert.equal(m.view.rows[1].code, '2454');
  assert.equal(m.view.rows[1].exposureAmount, 20_000);
  assert.equal(m.view.shownPct, 60);
  assert.equal(m.view.shownAmount, 120_000);

  // 主動式每日 00981A：排除期貨 TX，台股簡稱優先，缺市值時曝險金額回 null
  const d = etfTopHoldings({
    code: '00981A',
    sec: 'cat-domestic',
    holdingValue: null,
    top10: TOP10,
    active: ACTIVE,
    stockDivs: STOCK_DIVS,
  });
  assert.equal(d.status, 'ready');
  assert.equal(d.view.kind, 'daily');
  assert.equal(d.view.sourceLabel, '主動式每日持股 2026-11-25');
  assert.equal(d.view.rows.some(r => r.code === 'TX'), false);
  assert.equal(d.view.rows[0].name, '台積電');
  assert.equal(d.view.rows[1].name, '奇鋐');
  assert.equal(d.view.rows[0].exposureAmount, null);
  assert.equal(d.view.shownAmount, null);

  // 超過 10 檔的主動式持股依權重截前 10 大並保留 totalCount
  const active12 = {
    meta: { updated: '2026-11-27', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00999A': {
        name: '測試主動12', issuer: '測試', asof: '2026-11-26', changes: [],
        holdings: Array.from({ length: 12 }, (_, i) => [String(2001 + i), `股票${i + 1}`, 1000, i + 1]),
      },
    },
  } as unknown as ActiveData;
  const top = etfTopHoldings({
    code: '00999A',
    sec: 'cat-domestic',
    holdingValue: 100_000,
    top10: null,
    active: active12,
  });
  assert.equal(top.status, 'ready');
  assert.equal(top.view.totalCount, 12);
  assert.equal(top.view.rows.length, 10);
  assert.equal(top.view.rows[0].code, '2012');
  assert.equal(top.view.rows[0].pct, 12);
  assert.equal(top.view.rows[9].code, '2003');
  assert.equal(top.view.rows[9].pct, 3);
});

test('etfTopHoldings：海外股別合併（Alphabet A＋C）與台灣 ADR 併回台股（TSM→2330）', () => {
  const top10Foreign: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '009818': {
        name: '華南永昌NASDAQ 100科技',
        rows: [
          [1, '國外股票(含承銷)', 'US0378331005', 'APPLE INC', 15.24],
          [5, '國外股票(含承銷)', 'US02079K3059', 'ALPHABET INC-CL A', 5.92],
          [7, '國外股票(含承銷)', 'US02079K1079', 'ALPHABET INC-CL C', 5.55],
        ],
      },
      '00830': {
        name: '國泰費城半導體',
        rows: [
          [1, '國外股票(含承銷)', 'US67066G1040', 'NVIDIA CORP', 12],
          [7, '國外股票(含承銷)', 'US8740391003', '台灣積體電路製造股份有限公司', 4.22],
        ],
      },
    },
  };

  // 009818：Alphabet A+C 合併為 GOOGL 11.47%，曝險 100,000 × 11.47% = 11,470
  const r9818 = etfTopHoldings({
    code: '009818',
    sec: 'cat-foreign',
    holdingValue: 100_000,
    top10: top10Foreign,
    active: null,
  });
  assert.equal(r9818.status, 'ready');
  assert.equal(r9818.view.rows.length, 2);
  const googl = r9818.view.rows[1];
  assert.equal(googl.rank, 2);
  assert.equal(googl.code, 'GOOGL US');
  assert.equal(googl.displayCode, 'GOOGL');
  assert.equal(googl.market, 'foreign');
  assert.equal(googl.marketLabel, '美股');
  assert.equal(googl.name, 'ALPHABET INC');
  assert.ok(Math.abs(googl.pct - 11.47) < 1e-9);
  assert.ok(Math.abs(googl.exposureAmount! - 11_470) < 1e-6);
  assert.equal(formatShareClasses(googl.shareClasses!, googl.pct), 'A 股 5.92%＋C 股 5.55%＝11.47%');

  // 00830：TSM ADR 併回台股 2330，曝險 100,000 × 4.22% = 4,220
  const r830 = etfTopHoldings({
    code: '00830',
    sec: 'cat-foreign',
    holdingValue: 100_000,
    top10: top10Foreign,
    active: null,
    stockDivs: STOCK_DIVS,
  });
  assert.equal(r830.status, 'ready');
  const tsmc = r830.view.rows.find(r => r.code === '2330');
  assert.ok(tsmc, 'TSM ADR 應併回台股 2330');
  assert.equal(tsmc.market, 'tw');
  assert.equal(tsmc.name, '台積電');
  assert.equal(tsmc.hasAdr, true);
  assert.equal(tsmc.adrCode, 'TSM');
  assert.ok(Math.abs(tsmc.exposureAmount! - 4_220) < 1e-6);
  assert.equal(formatShareClasses(tsmc.shareClasses!, tsmc.pct), 'TSM ADR 4.22%');

  // 跨市場主動式同時持 2330 (5%) 與 TSM US (3%) → 合併成單列 2330 (8%)
  const activeBoth = {
    meta: { updated: '2026-11-27', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00999X': {
        name: '測試全球主動', issuer: '測試', asof: '2026-11-26', changes: [],
        holdings: [
          ['2330', '台灣積體電路製造', 1000, 5],
          ['TSM US', 'TAIWAN SEMIC-ADR', 1000, 3],
        ],
      },
    },
  } as unknown as ActiveData;
  const rBoth = etfTopHoldings({
    code: '00999X',
    sec: 'cat-foreign',
    holdingValue: 50_000,
    top10: null,
    active: activeBoth,
    stockDivs: STOCK_DIVS,
  });
  assert.equal(rBoth.status, 'ready');
  assert.equal(rBoth.view.rows.length, 1);
  assert.equal(rBoth.view.rows[0].code, '2330');
  assert.equal(rBoth.view.rows[0].pct, 8);
  assert.equal(rBoth.view.rows[0].exposureAmount, 4_000);
  assert.equal(
    formatShareClasses(rBoth.view.rows[0].shareClasses!, rBoth.view.rows[0].pct),
    '台股 5.00%＋TSM ADR 3.00%＝8.00%',
  );
});

test('etfTopHoldings：債券、槓反、新上市、僅持連結型 ETF 與缺資料檔皆回 empty 說明', () => {
  const bond = etfTopHoldings({
    code: '00679B', sec: 'cat-bond', holdingValue: 100_000, top10: TOP10, active: ACTIVE,
  });
  assert.equal(bond.status, 'empty');
  assert.match(bond.reason, /債券/);

  const lev = etfTopHoldings({
    code: '00631L', sec: 'cat-leveraged', holdingValue: 100_000, top10: TOP10, active: ACTIVE,
  });
  assert.equal(lev.status, 'empty');
  assert.match(lev.reason, /槓桿/);

  const fresh = etfTopHoldings({
    code: '009999', sec: 'cat-domestic', holdingValue: 100_000, top10: TOP10, active: ACTIVE,
  });
  assert.equal(fresh.status, 'empty');
  assert.match(fresh.reason, /新上市/);

  const feederTop10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '0061': {
        name: '元大標智滬深300',
        rows: [[1, '國外掛牌交易之ETF', 'HK2827039002', 'W.I.S.E CSI 300', 95.55]],
      },
    },
  };
  const feeder = etfTopHoldings({
    code: '0061', sec: 'cat-foreign', holdingValue: 100_000, top10: feederTop10, active: null,
  });
  assert.equal(feeder.status, 'empty');

  const noData = etfTopHoldings({
    code: '0050', sec: 'cat-domestic', holdingValue: 100_000, top10: null, active: null,
  });
  assert.equal(noData.status, 'empty');
});

test('etfTopHoldings 真實資料整合：0050、00403A、00646、00679B 口徑與持股健檢一致', {
  skip: (!existsSync(ETFS_PATH) || !existsSync(TOP10_PATH) || !existsSync(ACTIVE_PATH)) && '缺少靜態資料檔',
}, () => {
  const etfs = (JSON.parse(readFileSync(ETFS_PATH, 'utf8')) as EtfDataset).etfs;
  const secOf = (code: string) => etfs.find(e => e.code === code)?.sec;
  const top10 = JSON.parse(readFileSync(TOP10_PATH, 'utf8')) as Top10Data;
  const active = JSON.parse(readFileSync(ACTIVE_PATH, 'utf8')) as ActiveData;
  const stockDivs = existsSync(SDIV_PATH) ? JSON.parse(readFileSync(SDIV_PATH, 'utf8')) as StockDividendData : null;

  const r0050 = etfTopHoldings({
    code: '0050', sec: secOf('0050'), holdingValue: 200_000, top10, active, stockDivs,
  });
  assert.equal(r0050.status, 'ready');
  assert.equal(r0050.view.kind, 'monthly');
  assert.equal(r0050.view.rows.length, 10);
  assert.equal(r0050.view.rows[0].code, '2330');
  const top1Pct = top10.etfs['0050']?.rows[0]?.[4] ?? 0;
  assert.ok(Math.abs(r0050.view.rows[0].exposureAmount! - 200_000 * (top1Pct / 100)) < 1e-6);

  if (active.etfs['00403A']?.holdings.length) {
    const r403 = etfTopHoldings({
      code: '00403A', sec: secOf('00403A'), holdingValue: 100_000, top10, active, stockDivs,
    });
    assert.equal(r403.status, 'ready');
    assert.equal(r403.view.kind, 'daily');
    assert.equal(r403.view.rows.length, 10);
    assert.ok(r403.view.totalCount > 10);
    assert.equal(r403.view.rows.some(r => r.code.startsWith('TX')), false);
  }

  const r646 = etfTopHoldings({
    code: '00646', sec: secOf('00646'), holdingValue: 100_000, top10, active, stockDivs,
  });
  assert.equal(r646.status, 'ready');
  assert.equal(r646.view.rows.some(r => r.code === 'GOOG US'), false, '00646 的 Alphabet C 股應已併入 GOOGL');
  const googl646 = r646.view.rows.find(r => r.code === 'GOOGL US');
  if (googl646) {
    assert.equal(googl646.marketLabel, '美股');
    assert.equal(googl646.displayCode, 'GOOGL');
  }

  const r679 = etfTopHoldings({
    code: '00679B', sec: secOf('00679B'), holdingValue: 100_000, top10, active, stockDivs,
  });
  assert.equal(r679.status, 'empty');
});

test('buildPortfolioXray 與 etfTopHoldings：支援被動式 PCF 與公會季報 1%↑，且僅用月報時標下限', () => {
  const full: FullHoldingsData = {
    meta: { updated: '2026-11-28', quarterlyAsof: '2026Q3', source: 'test' },
    etfs: {
      '0050': {
        name: '元大台灣50', asof: '2026-11-27', src: '元大投信', basis: 'qty', denom: 'stock',
        holdings: Array.from({ length: 15 }, (_, i) => [
          i === 0 ? '2330' : String(2100 + i),
          i === 0 ? '台積電' : `成分股${i + 1}`,
          1000,
          i === 0 ? 58 : 3,
        ]),
      },
      '00878': {
        name: '國泰永續高股息', asof: '2026Q3', src: '投信投顧公會季報', basis: 'quarterly1pct',
        holdings: Array.from({ length: 12 }, (_, i) => [
          String(2800 + i),
          `高息股${i + 1}`,
          0,
          7,
          '國內上市',
        ]),
      },
    },
  };
  const extraEtfs: Etf[] = [
    ...ETFS,
    mkEtf('00878', '國泰永續高股息', 'cat-domestic'),
  ];
  const yieldsWith878: YieldData = {
    ...YIELDS,
    yields: { ...YIELDS.yields, '00878': { price: 22, yield: 8 } as never },
  };

  // 只持 0050（PCF）→ hasLowerBound=false、標示 hasQtyStockOnly、展開全部 15 檔
  const onlyPcf = buildPortfolioXray({
    holdings: [{ code: '0050', shares: 1000 }],
    etfs: extraEtfs,
    top10: TOP10,
    active: ACTIVE,
    full,
    yields: yieldsWith878,
    stockDivs: STOCK_DIVS,
  });
  assert.equal(onlyPcf.hasLowerBound, false, '採用投信 PCF 時不應顯示前十大下限');
  assert.deepEqual(onlyPcf.pcfDates, ['2026-11-27']);
  assert.equal(onlyPcf.hasQtyStockOnly, true);
  assert.equal(onlyPcf.breakdown[0].status, 'pcf');
  assert.equal(onlyPcf.exposures.length, 15);
  assert.equal(onlyPcf.exposures[0].fromMonthly, false);

  // 持有 0050（PCF）＋ 00878（季報 1%↑，84% > 月報無資料）→ 仍未用到月報，hasLowerBound=false
  const withQuarterly = buildPortfolioXray({
    holdings: [{ code: '0050', shares: 1000 }, { code: '00878', shares: 1000 }],
    etfs: extraEtfs,
    top10: TOP10,
    active: ACTIVE,
    full,
    yields: yieldsWith878,
    stockDivs: STOCK_DIVS,
  });
  assert.equal(withQuarterly.hasLowerBound, false);
  assert.equal(withQuarterly.quarterlyAsof, '2026Q3');
  assert.equal(withQuarterly.hasDateMismatch, true);
  assert.equal(withQuarterly.breakdown.find(b => b.code === '00878')?.status, 'quarterly');

  // etfTopHoldings：limit='all' 列出 PCF 全部 15 檔與正確來源文字；預設 limit 維持 10 檔
  const pcfAll = etfTopHoldings({
    code: '0050', sec: 'cat-domestic', holdingValue: 100_000,
    top10: TOP10, active: ACTIVE, full, stockDivs: STOCK_DIVS, limit: 'all',
  });
  assert.equal(pcfAll.status, 'ready');
  assert.equal(pcfAll.view.kind, 'pcf');
  assert.equal(pcfAll.view.rows.length, 15);
  assert.equal(pcfAll.view.totalCount, 15);
  assert.equal(pcfAll.view.basis, 'qty');
  assert.equal(pcfAll.view.denom, 'stock');
  assert.match(pcfAll.view.sourceLabel, /^投信申購買回清單 2026-11-27（全部 15 檔/);

  const pcfDefault = etfTopHoldings({
    code: '0050', sec: 'cat-domestic', holdingValue: 100_000,
    top10: TOP10, active: ACTIVE, full, stockDivs: STOCK_DIVS,
  });
  assert.equal(pcfDefault.status, 'ready');
  assert.equal(pcfDefault.view.rows.length, 10);

  const qAll = etfTopHoldings({
    code: '00878', sec: 'cat-domestic', holdingValue: 100_000,
    top10: TOP10, active: ACTIVE, full, stockDivs: STOCK_DIVS, limit: 'all',
  });
  assert.equal(qAll.status, 'ready');
  assert.equal(qAll.view.kind, 'quarterly');
  assert.equal(qAll.view.rows.length, 12);
  assert.equal(qAll.view.sourceLabel, '公會季報 2026Q3（持股 1% 以上，共 12 檔）');
});

const FULL_PATH = new URL('../public/data/etf_holdings.json', import.meta.url);
test('etf_holdings.json 真實資料整合：0050 採投信 PCF、全部持股可展開且權重合理', {
  skip: (!existsSync(ETFS_PATH) || !existsSync(FULL_PATH)) && '尚未產生 etf_holdings.json',
}, () => {
  const etfs = (JSON.parse(readFileSync(ETFS_PATH, 'utf8')) as EtfDataset).etfs;
  const full = JSON.parse(readFileSync(FULL_PATH, 'utf8')) as FullHoldingsData;
  const top10 = existsSync(TOP10_PATH) ? JSON.parse(readFileSync(TOP10_PATH, 'utf8')) as Top10Data : null;
  const active = existsSync(ACTIVE_PATH) ? JSON.parse(readFileSync(ACTIVE_PATH, 'utf8')) as ActiveData : null;
  const stockDivs = existsSync(SDIV_PATH) ? JSON.parse(readFileSync(SDIV_PATH, 'utf8')) as StockDividendData : null;
  if (full.etfs['0050'] && full.etfs['0050'].basis !== 'quarterly1pct') {
    const r0050 = etfTopHoldings({
      code: '0050', sec: etfs.find(e => e.code === '0050')?.sec,
      holdingValue: 200_000, top10, active, full, stockDivs, limit: 'all',
    });
    assert.equal(r0050.status, 'ready');
    assert.equal(r0050.view.kind, 'pcf');
    assert.ok(r0050.view.rows.length >= 45, `0050 應展開全部成分股，實際 ${r0050.view.rows.length} 檔`);
    assert.equal(r0050.view.rows[0].code, '2330');
    assert.ok(r0050.view.shownPct >= 80 && r0050.view.shownPct <= 105);
  }
});

test('美股商品 ETF 辨識（GLD 等對照表與名稱關鍵字）：單獨歸類「商品」、不計入無法穿透、SPY 與礦業股 ETF 維持美股 ETF、台股期貨 ETF 不受影響且覆蓋度加總 100%', () => {
  // 1. 對照表代號不需名稱即可辨識為商品 ETF
  for (const code of [
    'GLD', 'IAU', 'GLDM', 'SGOL', 'BAR', 'SLV', 'SIVR', 'PPLT', 'PALL',
    'DBC', 'PDBC', 'GSG', 'USO', 'BNO', 'UNG', 'DBA', 'CPER',
  ]) {
    assert.equal(isUsCommodityEtf(code), true, `${code} 應辨識為美股商品 ETF`);
  }

  // 2. 名稱關鍵字可補抓對照表以外的商品 ETF，但排除礦業／油氣開採／油服與 Goldman 等股票型 ETF
  assert.equal(isUsCommodityEtf('UGL', 'ProShares Ultra Gold'), true);
  assert.equal(isUsCommodityEtf('AGQ', 'ProShares Ultra Silver'), true);
  assert.equal(isUsCommodityEtf('XPT', 'Example Physical Platinum Trust'), true);
  assert.equal(isUsCommodityEtf('XPD', 'Example Physical Palladium ETF'), true);
  assert.equal(isUsCommodityEtf('XCOM', 'Example Broad Commodity Fund'), true);
  assert.equal(isUsCommodityEtf('XOIL', 'Example Crude Oil Futures ETF'), true);
  assert.equal(isUsCommodityEtf('XNG', 'Example Natural Gas Fund'), true);

  assert.equal(isUsCommodityEtf('SPY', 'State Street SPDR S&P 500 ETF Trust'), false);
  assert.equal(isUsCommodityEtf('GDX', 'VanEck Gold Miners ETF'), false, '金礦股 ETF 應維持股票型美股 ETF');
  assert.equal(isUsCommodityEtf('XOP', 'State Street SPDR S&P Oil & Gas Exploration & Production ETF'), false);
  assert.equal(isUsCommodityEtf('OIH', 'VanEck Oil Services ETF'), false);
  assert.equal(isUsCommodityEtf('GSLC', 'Goldman Sachs ActiveBeta U.S. Large Cap Equity ETF'), false);

  // 3. buildPortfolioXray 完整覆蓋度與分類驗證（總市值 500,000）
  const etfsWithFutures: Etf[] = [
    ...ETFS,
    mkEtf('00635U', '期元大S&P黃金', 'cat-futures'),
  ];
  const yieldsWithFutures: YieldData = {
    ...YIELDS,
    yields: {
      ...YIELDS.yields,
      '00635U': { price: 50 },
    },
  };

  const xray = buildPortfolioXray({
    holdings: [
      { code: '2330', shares: 100 },                        // 直接台股：100,000 (20%)
      { code: '0050', shares: 1000 },                       // 台股 ETF：100,000 (穿透 60,000 = 12%、未揭露 40,000 = 8%)
      { code: 'GLD', shares: 10, m: 'us' },                 // 美股商品 ETF（對照表）：80,000 (16%)
      { code: 'XAG', shares: 20, m: 'us' },                 // 美股商品 ETF（名稱關鍵字）：20,000 (4%)
      { code: 'SPY', shares: 100, m: 'us' },                // 美股一般 ETF：50,000 (10%)
      { code: 'GDX', shares: 50, m: 'us' },                 // 美股金礦股 ETF（排除）：50,000 (10%)
      { code: '00635U', shares: 1000 },                     // 台股期貨 ETF（cat-futures 維持 derivative）：50,000 (10%)
      { code: 'GOLD', shares: 100, m: 'us', k: 'stock' },   // 美股個股（k:'stock' 維持直接持股）：50,000 (10%)
    ],
    etfs: etfsWithFutures,
    top10: TOP10,
    active: null,
    yields: yieldsWithFutures,
    stockDivs: STOCK_DIVS,
    usPricesTwd: new Map([
      ['GLD', 8_000],
      ['XAG', 1_000],
      ['SPY', 500],
      ['GDX', 1_000],
      ['GOLD', 500],
    ]),
    usNames: new Map([
      ['GLD', 'SPDR Gold Shares'],
      ['XAG', 'Example Physical Silver Trust'],
      ['SPY', 'State Street SPDR S&P 500 ETF Trust'],
      ['GDX', 'VanEck Gold Miners ETF'],
    ]),
    usStockNames: new Map([
      ['GOLD', 'Barrick Gold Corp'],
    ]),
  });

  assert.equal(xray.totalValue, 500_000);
  assert.equal(xray.directStockValue, 100_000);
  assert.equal(xray.penetratedEtfValue, 60_000);
  assert.equal(xray.foreignStockValue, 50_000);
  assert.equal(xray.commodityValue, 100_000, 'GLD (80,000) + XAG (20,000) 應歸入商品');
  assert.equal(xray.unrevealedEtfValue, 40_000);
  assert.equal(xray.unpenetrableValue, 150_000, 'SPY + GDX + 00635U 仍算無法穿透，不含 GLD/XAG');

  assert.ok(Math.abs(xray.commodityPct - 20) < 1e-9);
  assert.ok(Math.abs(xray.unpenetrablePct - 30) < 1e-9);
  assert.ok(Math.abs(
    xray.directStockPct
    + xray.penetratedEtfPct
    + xray.foreignStockPct
    + xray.commodityPct
    + xray.unrevealedEtfPct
    + xray.unpenetrablePct
    - 100,
  ) < 1e-9, '覆蓋度六類加總應為 100%');

  const gldRow = xray.breakdown.find(b => b.code === 'GLD')!;
  assert.equal(gldRow.status, 'unpenetrable');
  assert.equal(gldRow.unpenetrableKind, 'commodity');
  assert.equal(gldRow.note, '商品 ETF（持有實物黃金／商品期貨，沒有個股）');
  assert.equal(gldRow.coveredPct, 0);
  assert.equal(gldRow.stockCount, 0);

  const xagRow = xray.breakdown.find(b => b.code === 'XAG')!;
  assert.equal(xagRow.status, 'unpenetrable');
  assert.equal(xagRow.unpenetrableKind, 'commodity');
  assert.equal(xagRow.note, '商品 ETF（持有實物黃金／商品期貨，沒有個股）');

  const spyRow = xray.breakdown.find(b => b.code === 'SPY')!;
  assert.equal(spyRow.status, 'unpenetrable');
  assert.equal(spyRow.unpenetrableKind, 'us');
  assert.equal(spyRow.note, '美股 ETF（站內無成分股資料，無法穿透）');

  const gdxRow = xray.breakdown.find(b => b.code === 'GDX')!;
  assert.equal(gdxRow.status, 'unpenetrable');
  assert.equal(gdxRow.unpenetrableKind, 'us');

  const twFuturesRow = xray.breakdown.find(b => b.code === '00635U')!;
  assert.equal(twFuturesRow.status, 'unpenetrable');
  assert.equal(twFuturesRow.unpenetrableKind, 'derivative');

  const usStockRow = xray.breakdown.find(b => b.code === 'GOLD')!;
  assert.equal(usStockRow.kind, 'us-stock');
  assert.equal(usStockRow.status, 'direct');
  assert.ok(xray.exposures.some(e => e.code === 'GOLD US' && e.amount === 50_000));
  assert.equal(xray.exposures.some(e => e.code === 'GLD US' || e.code === 'GLD'), false);
});

test('ISIN 對照資料檔解析與合併：內建 isinTicker.ts 當後備、isin_ticker.json 覆寫與擴充、缺檔照舊可用', () => {
  // 1. 解析與容錯
  assert.equal(parseIsinTickerData(null), null);
  assert.equal(parseIsinTickerData({}), null);
  assert.equal(parseIsinTickerData({ map: [] }), null);
  const parsed = parseIsinTickerData({
    meta: { updated: '2026-11-28', count: 2 },
    map: {
      'us9581021055': 'wdc us',
      'BAD': 'XXX US',
      'US1273871087': 'CDNS US',
    },
    miss: { 'XX0000000001': '2026-11-28' },
  });
  assert.ok(parsed);
  assert.equal(parsed.meta.updated, '2026-11-28');
  assert.deepEqual(parsed.map, {
    US9581021055: 'WDC US',
    US1273871087: 'CDNS US',
  });
  assert.deepEqual(parsed.miss, { XX0000000001: '2026-11-28' });

  // 2. 內建＋資料檔合併：既有保留、新增補上、同鍵以資料檔為準
  const merged = mergeIsinTickerMap(
    { US0378331005: 'AAPL US', US9999999991: 'OLD US' },
    { meta: { updated: '2026-11-28', count: 2 }, map: { US9999999991: 'NEW US', US9581021055: 'WDC US' } },
  );
  assert.equal(merged.US0378331005, 'AAPL US');
  assert.equal(merged.US9999999991, 'NEW US');
  assert.equal(merged.US9581021055, 'WDC US');

  // 3. 缺檔（null）直接退回內建 isinTicker.ts
  const fallback = resolveIsinTickerMap(null);
  assert.equal(fallback.US0378331005, 'AAPL US');
  assert.equal(fallback.US9581021055, undefined);
});

test('buildPortfolioXray 與 etfTopHoldings：合併執行時 isin_ticker.json 後可與主動式持股對齊，缺檔沿用內建且排除 US912／債券名', () => {
  const etfs: Etf[] = [
    mkEtf('00402A', '主動安聯美國科技', 'cat-foreign', true),
    mkEtf('00988A', '主動統一全球創新', 'cat-foreign', true),
  ];
  const full: FullHoldingsData = {
    meta: { updated: '2026-11-28', quarterlyAsof: '2026Q3', source: 'test' },
    etfs: {
      '00402A': {
        name: '主動安聯美國科技',
        asof: '2026Q3',
        src: '投信投顧公會季報',
        basis: 'quarterly1pct',
        holdings: [
          ['US0378331005', 'APPLE INC', 0, 8, '國外股票(含承銷)'],
          ['US9581021055', 'WESTERN DIGITAL', 0, 5, '國外股票(含承銷)'],
          ['US912797KL01', 'US T-BILL', 0, 2],
          ['US00206RCQ39', 'T 4 3/4 05/15/55', 0, 2],
        ],
      },
    },
  };
  const active = {
    meta: { updated: '2026-11-28', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00988A': {
        name: '主動統一全球創新', issuer: '統一投信', asof: '2026-11-27', changes: [],
        holdings: [
          ['WDC US', '威騰電子', 1000, 4],
        ],
      },
    },
  } as unknown as ActiveData;
  const yields: YieldData = {
    meta: { asof: '2026-11-27' },
    yields: {
      '00402A': { price: 100 }, // 1,000 股 = 100,000（WDC 5% = 5,000）
      '00988A': { price: 100 }, // 1,000 股 = 100,000（WDC 4% = 4,000）
    },
  };

  // A. 缺檔（isinMap: null）：內建 AAPL 仍可轉；WDC 的 ISIN 維持原樣不與主動式合併；美債與債券名排除
  const withoutJson = buildPortfolioXray({
    holdings: [
      { code: '00402A', shares: 1000 },
      { code: '00988A', shares: 1000 },
    ],
    etfs,
    top10: null,
    active,
    full,
    yields,
    stockDivs: null,
    isinMap: null,
  });
  assert.ok(withoutJson.exposures.some(e => e.code === 'AAPL US'));
  assert.ok(withoutJson.exposures.some(e => e.code === 'US9581021055' && e.isIsin === true));
  assert.ok(withoutJson.exposures.some(e => e.code === 'WDC US' && e.sources.length === 1));
  assert.equal(withoutJson.exposures.some(e => e.code === 'US912797KL01' || e.code === 'US00206RCQ39'), false);

  // B. 載入 isin_ticker.json：US9581021055 轉為 WDC US 並與 00988A 合併，內建 AAPL 照常保留
  const runtimeMap: IsinTickerData = {
    meta: { updated: '2026-11-28', count: 1 },
    map: { US9581021055: 'WDC US' },
  };
  const withJson = buildPortfolioXray({
    holdings: [
      { code: '00402A', shares: 1000 },
      { code: '00988A', shares: 1000 },
    ],
    etfs,
    top10: null,
    active,
    full,
    yields,
    stockDivs: null,
    isinMap: runtimeMap,
  });
  assert.ok(withJson.exposures.some(e => e.code === 'AAPL US'), '資料檔僅含新鍵時仍應保留內建後備');
  const wdc = withJson.exposures.find(e => e.code === 'WDC US');
  assert.ok(wdc, '載入 isin_ticker.json 後 US9581021055 應與 00988A 的 WDC US 合併');
  assert.equal(wdc.displayCode, 'WDC');
  assert.equal(wdc.isIsin, undefined);
  assert.equal(wdc.name, '威騰電子');
  assert.equal(wdc.amount, 9_000);
  assert.equal(wdc.sources.length, 2);

  // C. 配息試算展開明細（etfTopHoldings）同步吃合併對照與缺檔後備
  const panelMerged = etfTopHoldings({
    code: '00402A', sec: 'cat-foreign', holdingValue: 100_000,
    top10: null, active: null, full, isinMap: runtimeMap, limit: 'all',
  });
  assert.equal(panelMerged.status, 'ready');
  assert.ok(panelMerged.view.rows.some(r => r.code === 'AAPL US'));
  assert.ok(panelMerged.view.rows.some(r => r.code === 'WDC US' && r.displayCode === 'WDC' && !r.isIsin));

  const panelFallback = etfTopHoldings({
    code: '00402A', sec: 'cat-foreign', holdingValue: 100_000,
    top10: null, active: null, full, isinMap: null, limit: 'all',
  });
  assert.equal(panelFallback.status, 'ready');
  assert.ok(panelFallback.view.rows.some(r => r.code === 'AAPL US'));
  assert.ok(panelFallback.view.rows.some(r => r.code === 'US9581021055' && r.isIsin === true));
});

test('美股 ETF 穿透：QQQ＋00830（月報 TSM ADR、NVDA）合併、股別合併、ADR 併回台股與覆蓋度加總 100%', () => {
  const etfs: Etf[] = [
    mkEtf('00830', '國泰費城半導體', 'cat-foreign'),
  ];
  const top10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '00830': {
        name: '國泰費城半導體',
        rows: [
          [1, '國外股票(含承銷)', 'US67066G1040', 'NVIDIA CORP', 12],
          [2, '國外股票(含承銷)', 'US11135F1012', 'BROADCOM INC', 10],
          [7, '國外股票(含承銷)', 'US8740391003', '台灣積體電路製造股份有限公司', 4.5],
        ],
      },
    },
  };
  const yields: YieldData = {
    meta: { asof: '2026-11-27' },
    yields: {
      '00830': { price: 50 }, // 2,000 股 = 100,000（NVDA 12,000、AVGO 10,000、TSM ADR 4,500）
    },
  };
  const usHoldings: UsEtfHoldingsData = {
    meta: { updated: '2026-11-28', count: 2 },
    etfs: {
      QQQ: {
        asof: '2026-11-25',
        src: 'Invesco 官網',
        basis: 'full',
        rows: [
          ['NVDA', 'NVIDIA Corp', 9.0],
          ['AAPL', 'Apple Inc', 8.5],
          ['AVGO', 'Broadcom Inc', 5.0],
          ['GOOGL', 'Alphabet Inc Class A', 2.8],
          ['GOOG', 'Alphabet Inc Class C', 2.6],
          ['BRK/B', 'Berkshire Hathaway Inc', 1.5],
        ],
      },
      // 驗證美股 ETF 若含台灣 ADR（TSM）同樣會併回台股 2330
      SMH: {
        asof: '2026-11-25',
        src: '官網',
        basis: 'full',
        rows: [
          ['NVDA', 'NVIDIA Corp', 20.0],
          ['TSM', 'Taiwan Semiconductor Mfg ADR', 10.0],
        ],
      },
    },
  };

  // 投組總市值 = QQQ (200,000) + 00830 (100,000) + SMH (100,000) = 400,000
  const xray = buildPortfolioXray({
    holdings: [
      { code: 'QQQ', shares: 10, m: 'us', acct: '美股戶' },
      { code: '00830', shares: 2000, acct: '台股戶' },
      { code: 'SMH', shares: 10, m: 'us', acct: '美股戶' },
    ],
    etfs,
    top10,
    active: null,
    usHoldings,
    yields,
    stockDivs: STOCK_DIVS,
    usPricesTwd: new Map([['QQQ', 20_000], ['SMH', 10_000]]),
    usNames: new Map([['QQQ', 'Invesco QQQ Trust'], ['SMH', 'VanEck Semiconductor ETF']]),
  });

  assert.equal(xray.totalValue, 400_000);
  assert.deepEqual(xray.usDates, ['2026-11-25']);
  assert.equal(xray.hasUsTop25, false);
  assert.equal(xray.hasDateMismatch, true, '美股官網 2026-11-25 與月報 2026/10 並存');

  // NVDA：QQQ (200,000*9%=18,000) + 00830 (100,000*12%=12,000) + SMH (100,000*20%=20,000) = 50,000
  const nvda = xray.exposures.find(e => e.code === 'NVDA US');
  assert.ok(nvda, 'QQQ、00830 與 SMH 的 NVDA 應合併為單一列 NVDA US');
  assert.equal(nvda.displayCode, 'NVDA');
  assert.equal(nvda.market, 'foreign');
  assert.equal(nvda.marketLabel, '美股');
  assert.ok(Math.abs(nvda.amount - 50_000) < 1e-6);
  assert.equal(nvda.sources.length, 3);
  const nvdaQqq = nvda.sources.find(s => s.code === 'QQQ')!;
  assert.equal(nvdaQqq.kind, 'us');
  assert.equal(nvdaQqq.src, 'Invesco 官網');
  assert.equal(nvdaQqq.usBasis, 'full');
  assert.equal(nvdaQqq.asof, '2026-11-25');
  assert.equal(nvdaQqq.sourceCount, 5, 'QQQ 6 列中 GOOG＋GOOGL 合併後為 5 檔公司');
  assert.equal(
    formatUsHoldingsSource(nvdaQqq.src!, nvdaQqq.asof!, nvdaQqq.usBasis!, nvdaQqq.sourceCount),
    'Invesco 官網 2026-11-25（全部 5 檔）',
  );

  // AVGO：QQQ (10,000) + 00830 (10,000) = 20,000
  const avgo = xray.exposures.find(e => e.code === 'AVGO US');
  assert.ok(avgo);
  assert.ok(Math.abs(avgo.amount - 20_000) < 1e-6);

  // GOOG + GOOGL 在 QQQ 內合併成 GOOGL US (5.4% = 10,800)
  assert.equal(xray.exposures.some(e => e.code === 'GOOG US'), false);
  const googl = xray.exposures.find(e => e.code === 'GOOGL US');
  assert.ok(googl);
  assert.ok(Math.abs(googl.amount - 10_800) < 1e-6);
  assert.equal(
    formatShareClasses(googl.sources[0].shareClasses!, googl.sources[0].weightInSource),
    'A 股 2.80%＋C 股 2.60%＝5.40%',
  );

  // BRK/B 正規化為 BRK.B US
  const brk = xray.exposures.find(e => e.code === 'BRK.B US');
  assert.ok(brk);
  assert.equal(brk.displayCode, 'BRK.B');
  assert.ok(Math.abs(brk.amount - 3_000) < 1e-6);

  // TSM ADR：00830 (4,500) + SMH (10,000) = 14,500 全部併入台股 2330
  assert.equal(xray.exposures.some(e => e.code === 'TSM US'), false);
  const tsmc = xray.exposures.find(e => e.code === '2330');
  assert.ok(tsmc);
  assert.equal(tsmc.market, 'tw');
  assert.equal(tsmc.hasAdr, true);
  assert.ok(Math.abs(tsmc.amount - 14_500) < 1e-6);
  assert.equal(tsmc.sources.length, 2);

  // 覆蓋度驗證：
  // 台股穿透 (TSM ADR) = 14,500；海外個股 = QQQ 58,800 + 00830 22,000 + SMH 20,000 = 100,800；
  // 未揭露 = (200,000-58,800) + (100,000-26,500) + (100,000-30,000) = 284,700；合計 = 400,000 (100%)
  assert.ok(Math.abs(xray.penetratedEtfValue - 14_500) < 1e-6);
  assert.ok(Math.abs(xray.foreignStockValue - 100_800) < 1e-6);
  assert.ok(Math.abs(xray.unrevealedEtfValue - 284_700) < 1e-6);
  assert.equal(xray.unpenetrableValue, 0);
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct
    + xray.commodityPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);

  const bQqq = xray.breakdown.find(b => b.code === 'QQQ')!;
  assert.equal(bQqq.status, 'us');
  assert.equal(bQqq.src, 'Invesco 官網');
  assert.equal(bQqq.usBasis, 'full');
  assert.equal(bQqq.note, 'Invesco 官網 2026-11-25（全部 5 檔）');
});

test('美股 ETF 前 25 大（QQQI）＋未揭露、沒有資料的美股 ETF（VOO）仍無法穿透，覆蓋度加總 100%', () => {
  const usHoldings: UsEtfHoldingsData = {
    meta: { updated: '2026-11-28', count: 1 },
    etfs: {
      QQQI: {
        asof: '2026-11-30',
        src: 'NEOS 官網',
        basis: 'top25',
        rows: [
          ['AAPL', 'Apple Inc', 9.01],
          ['NVDA', 'NVIDIA Corp', 8.75],
          ['MSFT', 'Microsoft Corp', 7.24],
          // 模擬其餘 22 檔合計 40%，前 25 大股票總計 65%（剩餘 35% 為第 26 名以後＋選擇權＋現金）
          ['AMZN', 'Amazon.com Inc', 40.0],
        ],
      },
    },
  };

  // 投組總市值 = QQQI (200,000) + VOO (100,000，無資料) + GLD (100,000，商品) = 400,000
  const xray = buildPortfolioXray({
    holdings: [
      { code: 'QQQI', shares: 100, m: 'us' },
      { code: 'VOO', shares: 10, m: 'us' },
      { code: 'GLD', shares: 10, m: 'us' },
    ],
    etfs: [],
    top10: null,
    active: null,
    usHoldings,
    yields: null,
    stockDivs: null,
    usPricesTwd: new Map([['QQQI', 2_000], ['VOO', 10_000], ['GLD', 10_000]]),
    usNames: new Map([
      ['QQQI', 'NEOS Nasdaq-100 High Income ETF'],
      ['VOO', 'Vanguard S&P 500 ETF'],
      ['GLD', 'SPDR Gold Shares'],
    ]),
  });

  assert.equal(xray.totalValue, 400_000);
  assert.equal(xray.hasUsTop25, true);
  assert.equal(xray.hasLowerBound, false, '未使用台股月報前十大，hasLowerBound 維持 false');
  assert.deepEqual(xray.usDates, ['2026-11-30']);

  // QQQI：65% (130,000) 進海外個股曝險、35% (70,000) 進未揭露；VOO 100,000 無法穿透；GLD 100,000 商品
  assert.ok(Math.abs(xray.foreignStockValue - 130_000) < 1e-6);
  assert.ok(Math.abs(xray.unrevealedEtfValue - 70_000) < 1e-6);
  assert.equal(xray.unpenetrableValue, 100_000);
  assert.equal(xray.commodityValue, 100_000);
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct
    + xray.commodityPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9, '覆蓋度加總必須等於 100%');

  const bQqqi = xray.breakdown.find(b => b.code === 'QQQI')!;
  assert.equal(bQqqi.status, 'us');
  assert.equal(bQqqi.usBasis, 'top25');
  assert.equal(bQqqi.coveredPct, 65);
  assert.equal(bQqqi.note, 'NEOS 官網 2026-11-30（前 4 大）');

  const bVoo = xray.breakdown.find(b => b.code === 'VOO')!;
  assert.equal(bVoo.status, 'unpenetrable');
  assert.equal(bVoo.unpenetrableKind, 'us');
  assert.equal(bVoo.note, '美股 ETF（站內無成分股資料，無法穿透）');

  const bGld = xray.breakdown.find(b => b.code === 'GLD')!;
  assert.equal(bGld.status, 'unpenetrable');
  assert.equal(bGld.unpenetrableKind, 'commodity');
});

test('etfTopHoldings 與 parseUsEtfHoldingsData：配息試算面板支援展開美股 ETF（QQQ 全部、QQQI 前 25 大、無資料與商品回 empty）', () => {
  assert.equal(parseUsEtfHoldingsData(null), null);
  assert.equal(parseUsEtfHoldingsData({}), null);
  const parsed = parseUsEtfHoldingsData({
    meta: { updated: '2026-11-28' },
    etfs: {
      qqq: {
        asof: '2026-11-25',
        src: 'Invesco 官網',
        basis: 'full',
        rows: [
          ['nvda', 'NVIDIA Corp', 8.5],
          ['GOOGL', 'Alphabet Inc Class A', 2.8],
          ['GOOG', 'Alphabet Inc Class C', 2.6],
          ['BAD', 'Zero', 0],
        ],
      },
      QQQI: {
        asof: '2026-11-30',
        src: 'NEOS 官網',
        basis: 'top25',
        rows: [['AAPL', 'Apple Inc', 9.01]],
      },
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.etfs.QQQ.rows.length, 3);

  const qqqView = etfTopHoldings({
    code: 'QQQ', isUs: true, holdingValue: 200_000,
    top10: null, active: null, usHoldings: parsed, limit: 'all',
  });
  assert.equal(qqqView.status, 'ready');
  assert.equal(qqqView.view.kind, 'us');
  assert.equal(qqqView.view.usBasis, 'full');
  assert.equal(qqqView.view.totalCount, 2, 'GOOGL＋GOOG 合併為單一列，共 2 家公司');
  assert.equal(qqqView.view.sourceLabel, 'Invesco 官網 2026-11-25（全部 2 檔）');
  assert.equal(qqqView.view.rows[0].code, 'NVDA US');
  assert.ok(Math.abs(qqqView.view.rows[0].exposureAmount! - 17_000) < 1e-6);
  assert.equal(qqqView.view.rows[1].code, 'GOOGL US');
  assert.ok(Math.abs(qqqView.view.rows[1].pct - 5.4) < 1e-9);

  const qqqiView = etfTopHoldings({
    code: 'QQQI', isUs: true, holdingValue: 100_000,
    top10: null, active: null, usHoldings: parsed, limit: 'all',
  });
  assert.equal(qqqiView.status, 'ready');
  assert.equal(qqqiView.view.usBasis, 'top25');
  assert.equal(qqqiView.view.sourceLabel, 'NEOS 官網 2026-11-30（前 1 大）');
  assert.ok(Math.abs(qqqiView.view.rows[0].exposureAmount! - 9_010) < 1e-6);

  const vooEmpty = etfTopHoldings({
    code: 'VOO', isUs: true, holdingValue: 100_000,
    top10: null, active: null, usHoldings: parsed, limit: 'all',
  });
  assert.equal(vooEmpty.status, 'empty');
  assert.match(vooEmpty.reason, /QQQ/);

  const gldEmpty = etfTopHoldings({
    code: 'GLD', isUs: true, name: 'SPDR Gold Shares', holdingValue: 100_000,
    top10: null, active: null, usHoldings: parsed, limit: 'all',
  });
  assert.equal(gldEmpty.status, 'empty');
  assert.match(gldEmpty.reason, /商品/);
});

const US_HOLD_PATH = new URL('../public/data/us_etf_holdings.json', import.meta.url);
test('us_etf_holdings.json 真實資料整合：QQQ 全部持股與 QQQI 前 25 大皆可穿透且權重合理', {
  skip: !existsSync(US_HOLD_PATH) && '尚未產生 us_etf_holdings.json',
}, () => {
  const raw = JSON.parse(readFileSync(US_HOLD_PATH, 'utf8'));
  const usHoldings = parseUsEtfHoldingsData(raw);
  assert.ok(usHoldings, 'us_etf_holdings.json 應可正確解析');
  const qqq = usHoldings.etfs.QQQ;
  assert.ok(qqq && qqq.basis === 'full' && qqq.rows.length >= 90, 'QQQ 應至少 90 檔');
  const qqqSum = qqq.rows.reduce((s, r) => s + r[2], 0);
  assert.ok(qqqSum >= 95 && qqqSum <= 101, `QQQ 權重合計應在 95～101%，實際 ${qqqSum.toFixed(2)}%`);
  const view = etfTopHoldings({
    code: 'QQQ', isUs: true, holdingValue: 100_000, top10: null, active: null, usHoldings, limit: 'all',
  });
  assert.equal(view.status, 'ready');
  assert.equal(view.view.rows.some(r => r.code === 'GOOG US'), false, 'QQQ 的 Alphabet C 股應併入 GOOGL');
});

test('QQQ／QQQI／GLD 被誤存成 k:"stock" 時仍自動辨識為美股 ETF（穿透或商品），真實個股 GOLD 維持美股個股', () => {
  const usHoldings: UsEtfHoldingsData = {
    meta: { updated: '2026-11-28' },
    etfs: {
      QQQ: {
        asof: '2026-11-25',
        src: 'Invesco 官網',
        basis: 'full',
        rows: [
          ['NVDA', 'NVIDIA Corp', 10],
          ['GOOGL', 'Alphabet Inc Class A', 3],
          ['GOOG', 'Alphabet Inc Class C', 2],
        ],
      },
      QQQI: {
        asof: '2026-11-30',
        src: 'NEOS 官網',
        basis: 'top25',
        rows: [['NVDA', 'NVIDIA Corp', 20]],
      },
    },
  };

  // 情境 A：usNames 與 usHoldings 皆存在，但 QQQ／QQQI／GLD 在舊資料都被誤存成 k:'stock'
  const xray = buildPortfolioXray({
    holdings: [
      { code: 'QQQ', shares: 10, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: 'QQQI', shares: 50, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: 'GLD', shares: 10, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: 'GOLD', shares: 100, m: 'us', k: 'stock', acct: '帳戶A' },
    ],
    etfs: [],
    top10: null,
    active: null,
    usHoldings,
    yields: null,
    stockDivs: null,
    usPricesTwd: new Map([['QQQ', 10_000], ['QQQI', 2_000], ['GLD', 10_000], ['GOLD', 1_000]]),
    usNames: new Map([
      ['QQQ', 'Invesco QQQ Trust'],
      ['QQQI', 'NEOS Nasdaq-100 High Income ETF'],
      ['GLD', 'SPDR Gold Shares'],
    ]),
    usStockNames: new Map([['GOLD', 'Barrick Gold Corp']]),
  });

  assert.equal(xray.totalValue, 400_000);
  const bQqq = xray.breakdown.find(b => b.code === 'QQQ')!;
  assert.equal(bQqq.kind, 'us');
  assert.equal(bQqq.status, 'us');
  const bQqqi = xray.breakdown.find(b => b.code === 'QQQI')!;
  assert.equal(bQqqi.kind, 'us');
  assert.equal(bQqqi.status, 'us');
  assert.equal(bQqqi.usBasis, 'top25');
  const bGld = xray.breakdown.find(b => b.code === 'GLD')!;
  assert.equal(bGld.kind, 'us');
  assert.equal(bGld.status, 'unpenetrable');
  assert.equal(bGld.unpenetrableKind, 'commodity');
  const bGold = xray.breakdown.find(b => b.code === 'GOLD')!;
  assert.equal(bGold.kind, 'us-stock');
  assert.equal(bGold.status, 'direct');

  // NVDA 合併 QQQ (10,000) + QQQI (20,000) = 30,000；GOOGL 合併 QQQ 內 A+C 股 = 5,000；GOLD 直接持有 100,000
  assert.ok(Math.abs((xray.exposures.find(e => e.code === 'NVDA US')?.amount ?? 0) - 30_000) < 1e-6);
  assert.ok(Math.abs((xray.exposures.find(e => e.code === 'GOOGL US')?.amount ?? 0) - 5_000) < 1e-6);
  assert.equal(xray.exposures.some(e => e.code === 'QQQ US' || e.code === 'GLD US'), false);
  assert.ok(Math.abs((xray.exposures.find(e => e.code === 'GOLD US')?.amount ?? 0) - 100_000) < 1e-6);
  assert.equal(xray.commodityValue, 100_000);
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct
    + xray.commodityPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);

  // 情境 B：即使 usNames 尚未載入，只要 us_etf_holdings.json 有 QQQ，存成 k:'stock' 仍必須穿透
  const xrayHoldingsOnly = buildPortfolioXray({
    holdings: [{ code: 'QQQ', shares: 10, m: 'us', k: 'stock' }],
    etfs: [],
    top10: null,
    active: null,
    usHoldings,
    yields: null,
    stockDivs: null,
    usPricesTwd: new Map([['QQQ', 10_000]]),
    usNames: new Map(),
  });
  assert.equal(xrayHoldingsOnly.breakdown[0].kind, 'us');
  assert.equal(xrayHoldingsOnly.breakdown[0].status, 'us');
  assert.ok(Math.abs((xrayHoldingsOnly.exposures.find(e => e.code === 'NVDA US')?.amount ?? 0) - 10_000) < 1e-6);
});

test('十檔基準代號整合（QQQ/QQQI/0050/00830/009818/00988A/GLD/ANT/TSM/GOOG）：來源優先序、合併與覆蓋度 100%', () => {
  const etfs: Etf[] = [
    mkEtf('0050', '元大台灣50', 'cat-domestic'),
    mkEtf('00830', '國泰費城半導體', 'cat-foreign'),
    mkEtf('009818', '兆豐全球AI科技', 'cat-foreign'),
    mkEtf('00988A', '主動統一全球創新', 'cat-foreign', true),
  ];
  const active = {
    meta: { updated: '2026-11-26', minChange: 0.005, blocked: [], source: 'test', errors: [] },
    etfs: {
      '00988A': {
        name: '主動統一全球創新', issuer: '統一投信', asof: '2026-11-25', changes: [],
        holdings: [
          ['2330', '台積電', 1000, 4],
          ['MSFT US', 'Microsoft Corp', 1000, 8],
        ],
      },
    },
  } as unknown as ActiveData;
  const full: FullHoldingsData = {
    meta: { updated: '2026-11-27', quarterlyAsof: '2026Q3', source: 'test' },
    etfs: {
      '0050': {
        name: '元大台灣50', asof: '2026-11-27', src: '元大投信', basis: 'weight',
        holdings: [
          ['2330', '台積電', 1000, 60],
          ['2454', '聯發科', 1000, 10],
        ],
      },
      '00830': {
        name: '國泰費城半導體', asof: '2026Q3', src: '投信投顧公會季報', basis: 'quarterly1pct',
        holdings: [
          ['US67066G1040', 'NVIDIA CORP', 0, 15, '國外股票(含承銷)'],
          ['US8740391003', 'TAIWAN SEMICONDUCTOR-SP ADR', 0, 5, '國外股票(含承銷)'],
        ],
      },
      '009818': {
        name: '兆豐全球AI科技', asof: '2026Q3', src: '投信投顧公會季報', basis: 'quarterly1pct',
        holdings: [
          ['US02079K3059', 'ALPHABET INC-CL A', 0, 6, '國外股票(含承銷)'],
          ['US02079K1079', 'ALPHABET INC-CL C', 0, 4, '國外股票(含承銷)'],
          ['US67066G1040', 'NVIDIA CORP', 0, 10, '國外股票(含承銷)'],
        ],
      },
      '00988A': {
        name: '主動統一全球創新', asof: '2026Q3', src: '投信投顧公會季報', basis: 'quarterly1pct',
        holdings: [['2330', '台積電', 0, 1]],
      },
    },
  };
  const top10: Top10Data = {
    meta: { ym: '202610', updated: '2026-11-13', source: 'SITCA' },
    etfs: {
      '0050': { name: '元大台灣50', rows: [[1, '國內上市', '2330', '台積電', 50]] },
      '00830': { name: '國泰費城半導體', rows: [[1, '國外股票(含承銷)', 'US67066G1040', 'NVIDIA', 10]] },
      '009818': { name: '兆豐全球AI科技', rows: [[1, '國外股票(含承銷)', 'US02079K3059', 'ALPHABET A', 12]] },
      '00988A': { name: '主動統一全球創新', rows: [[1, '國內上市', '2330', '台積電', 2]] },
    },
  };
  const usHoldings: UsEtfHoldingsData = {
    meta: { updated: '2026-11-28' },
    etfs: {
      QQQ: {
        asof: '2026-11-25', src: 'Invesco 官網', basis: 'full',
        rows: [
          ['NVDA', 'NVIDIA Corp', 10],
          ['AAPL', 'Apple Inc', 10],
          ['GOOGL', 'Alphabet Inc Class A', 3],
          ['GOOG', 'Alphabet Inc Class C', 2],
        ],
      },
      QQQI: {
        asof: '2026-11-30', src: 'NEOS 官網', basis: 'top25',
        rows: [
          ['NVDA', 'NVIDIA Corp', 12],
          ['GOOGL', 'Alphabet Inc Class A', 8],
        ],
      },
    },
  };
  const isinMap: IsinTickerData = {
    meta: { updated: '2026-11-28', count: 4 },
    map: {
      US67066G1040: 'NVDA US',
      US8740391003: 'TSM US',
      US02079K3059: 'GOOGL US',
      US02079K1079: 'GOOG US',
    },
  };

  const xray = buildPortfolioXray({
    // 刻意將 QQQ／QQQI／GLD 以舊誤標 k:'stock' 帶入，驗證相容自動修正
    holdings: [
      { code: 'QQQ', shares: 10, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: 'QQQI', shares: 50, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: '0050', shares: 1000, acct: '帳戶A' },
      { code: '00830', shares: 2000, acct: '帳戶A' },
      { code: '009818', shares: 5000, acct: '帳戶A' },
      { code: '00988A', shares: 5000, acct: '帳戶A' },
      { code: 'GLD', shares: 10, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: 'ANT', shares: 100, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: 'TSM', shares: 20, m: 'us', k: 'stock', acct: '帳戶A' },
      { code: 'GOOG', shares: 20, m: 'us', k: 'stock', acct: '帳戶A' },
    ],
    etfs,
    top10,
    active,
    full,
    usHoldings,
    isinMap,
    yields: {
      meta: { asof: '2026-11-27' },
      yields: { '0050': { price: 100 }, '00830': { price: 50 }, '009818': { price: 20 }, '00988A': { price: 20 } },
    },
    stockDivs: STOCK_DIVS,
    usPricesTwd: new Map([
      ['QQQ', 10_000], ['QQQI', 2_000], ['GLD', 10_000],
      ['ANT', 1_000], ['TSM', 5_000], ['GOOG', 5_000],
    ]),
    usNames: new Map([
      ['QQQ', 'Invesco QQQ Trust'],
      ['QQQI', 'NEOS Nasdaq-100 High Income ETF'],
      ['GLD', 'SPDR Gold Shares'],
    ]),
    usStockNames: new Map([
      ['ANT', 'ANT Corp'],
      ['TSM', 'Taiwan Semiconductor Manufacturing ADR'],
      ['GOOG', 'Alphabet Inc Class C'],
    ]),
  });

  // 1. 穿透來源優先序：00988A daily → 0050 pcf → 00830/009818 quarterly；QQQ/QQQI us；GLD commodity；ANT/TSM/GOOG direct
  const statusOf = (code: string) => xray.breakdown.find(b => b.code === code)?.status;
  assert.equal(statusOf('00988A'), 'daily');
  assert.equal(statusOf('0050'), 'pcf');
  assert.equal(statusOf('00830'), 'quarterly');
  assert.equal(statusOf('009818'), 'quarterly');
  assert.equal(statusOf('QQQ'), 'us');
  assert.equal(statusOf('QQQI'), 'us');
  assert.equal(xray.breakdown.find(b => b.code === 'GLD')?.unpenetrableKind, 'commodity');
  assert.equal(statusOf('ANT'), 'direct');
  assert.equal(statusOf('TSM'), 'direct');
  assert.equal(statusOf('GOOG'), 'direct');

  // 2. ADR 併回：TSM 直接持有 (100,000) + 0050 (60,000) + 00830 ADR (5,000) + 00988A (4,000) = 169,000 進台股 2330
  const tsmc = xray.exposures.find(e => e.code === '2330')!;
  assert.equal(tsmc.market, 'tw');
  assert.equal(tsmc.isDirect, true);
  assert.equal(tsmc.hasAdr, true);
  assert.ok(Math.abs(tsmc.amount - 169_000) < 1e-6);
  assert.ok(Math.abs(tsmc.directAmount - 100_000) < 1e-6);
  assert.ok(Math.abs(tsmc.etfAmount - 69_000) < 1e-6);

  // 3. 股別合併：GOOG 直接 (100,000) + QQQ (5,000) + QQQI (8,000) + 009818 (10,000) = 123,000 進 GOOGL US
  const googl = xray.exposures.find(e => e.code === 'GOOGL US')!;
  assert.equal(googl.market, 'foreign');
  assert.equal(googl.isDirect, true);
  assert.ok(Math.abs(googl.amount - 123_000) < 1e-6);
  assert.equal(xray.exposures.some(e => e.code === 'GOOG US'), false);

  // 4. 跨台／美 ETF 合併：NVDA = QQQ (10,000) + QQQI (12,000) + 00830 (15,000) + 009818 (10,000) = 47,000
  const nvda = xray.exposures.find(e => e.code === 'NVDA US')!;
  assert.ok(Math.abs(nvda.amount - 47_000) < 1e-6);
  assert.equal(nvda.sources.length, 4);

  // 5. ANT 直接海外個股、GLD 商品不進個股曝險
  assert.ok(Math.abs((xray.exposures.find(e => e.code === 'ANT US')?.amount ?? 0) - 100_000) < 1e-6);
  assert.equal(xray.exposures.some(e => e.code === 'GLD US' || e.code === 'GLD'), false);

  // 6. 六類覆蓋度總和嚴格等於 100%
  assert.equal(xray.totalValue, 1_000_000);
  assert.ok(Math.abs(xray.directStockValue - 100_000) < 1e-6);
  assert.ok(Math.abs(xray.penetratedEtfValue - 79_000) < 1e-6);
  assert.ok(Math.abs(xray.foreignStockValue - 288_000) < 1e-6);
  assert.ok(Math.abs(xray.commodityValue - 100_000) < 1e-6);
  assert.ok(Math.abs(xray.unrevealedEtfValue - 433_000) < 1e-6);
  assert.equal(xray.unpenetrableValue, 0);
  assert.ok(Math.abs(
    xray.directStockPct + xray.penetratedEtfPct + xray.foreignStockPct
    + xray.commodityPct + xray.unrevealedEtfPct + xray.unpenetrablePct - 100,
  ) < 1e-9);
});
