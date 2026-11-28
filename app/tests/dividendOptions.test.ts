/* 配息試算選單項目與已持有註記的測試（lib/dividendOptions.ts）。 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { addHolding, type AcctEntry } from '../src/lib/accounts.ts';
import type { CalcIndex } from '../src/lib/backtest.ts';
import type { EtfDividendData, StockDividendData } from '../src/lib/dividend.ts';
import type { UsStocksDataset } from '../src/lib/usStocks.ts';
import {
  buildDividendOptions,
  buildDividendTailOption,
  heldNote,
} from '../src/lib/dividendOptions.ts';

const INDEX_CODES: CalcIndex['codes'] = {
  '0056': { name: '元大高股息', kind: 'etf', first: '2010-01', ttmYield: 8, payouts: 4 },
  '0050': { name: '元大台灣50', kind: 'etf', first: '2010-01', ttmYield: 3, payouts: 2 },
  '2884': { name: '玉山金', kind: 'stock', first: '2010-01', ttmYield: 4, payouts: 1 },
};

const STOCK_DIVS: StockDividendData = {
  meta: { updated: '2026-11-28', source: 'test', note: '' },
  stocks: {
    '2330': { n: '台積電', m: 'twse', c: 1000, ev: [['2026-09-12', 4.5, 1]] },
    '9999': { n: '無息股', m: 'tpex', c: 10, ev: [] },
  },
};

const NEW_ETFS = new Map<string, { name: string; freq: string }>([
  ['00999', { name: '新上市測試ETF', freq: '月配' }],
]);

const ETF_DIVS: EtfDividendData = {
  dividends: { '00999': [['2026-10-15', 0.2, 1]] },
};

const US_NAMES = new Map<string, string>([
  ['QQQI', 'NEOS Nasdaq-100 High Income ETF'],
  ['SCHD', 'Schwab U.S. Dividend Equity ETF'],
]);

const US_STOCKS: UsStocksDataset = {
  meta: { updated: '2026-11-28', source: 'test' },
  stocks: [
    { code: 'NVDA', name: 'NVIDIA', mcap: 3e12 },
    { code: 'AAPL', name: 'Apple', mcap: 3e12 },
  ],
};

const US_STOCK_NAMES = new Map(US_STOCKS.stocks.map(s => [s.code, s.name] as const));

test('別帳戶已持有的代號仍出現在選單並標註其他帳戶（涵蓋全部六類來源）', () => {
  const entries: AcctEntry[] = [
    { code: '0056', shares: 1000, acct: '國泰' },
    { code: '2884', shares: 2000, acct: '國泰' },
    { code: '2330', shares: 500, acct: '國泰' },
    { code: '00999', shares: 3000, acct: '國泰' },
    { code: 'QQQI', shares: 100, m: 'us', acct: '國泰' },
    { code: 'NVDA', shares: 10, m: 'us', k: 'stock', acct: '國泰' },
    { code: 'NVDA', shares: 5, m: 'us', k: 'stock', acct: '元大' },
  ];

  const opts = buildDividendOptions({
    indexCodes: INDEX_CODES,
    entries,
    acct: '永豐',
    stockDivs: STOCK_DIVS,
    newEtfs: NEW_ETFS,
    etfDivs: ETF_DIVS,
    usNames: US_NAMES,
    usStocks: US_STOCKS,
    cutoff: '2025-08-01',
  });
  const byValue = new Map(opts.map(o => [o.value, o]));

  assert.equal(byValue.get('0056')?.hint, '元大高股息・其他帳戶已持有（國泰）');
  assert.equal(byValue.get('2884')?.hint, '玉山金・其他帳戶已持有（國泰）');
  assert.equal(byValue.get('2330')?.hint, '台積電・其他帳戶已持有（國泰）');
  assert.equal(byValue.get('00999')?.hint, '新上市測試ETF・新上市・其他帳戶已持有（國泰）');
  assert.equal(byValue.get('us:QQQI')?.hint, 'NEOS Nasdaq-100 High Income ETF・其他帳戶已持有（國泰）');
  assert.equal(byValue.get('uss:NVDA')?.hint, 'NVIDIA・其他帳戶已持有（國泰、元大）');

  // 未持有者不加註
  assert.equal(byValue.get('0050')?.hint, '元大台灣50');
  assert.equal(byValue.get('uss:AAPL')?.hint, 'Apple');
});

test('同帳戶已持有在提示文字加註股數與帳戶名，且同檔也在別帳戶時以同帳戶為主', () => {
  const entries: AcctEntry[] = [
    { code: '0056', shares: 1000, acct: '永豐' },
    { code: 'QQQI', shares: 50, m: 'us', acct: '永豐' },
    { code: 'QQQI', shares: 20, m: 'us', acct: '國泰' },
    { code: '9999', shares: 1500, acct: '永豐' },
  ];

  const opts = buildDividendOptions({
    indexCodes: INDEX_CODES,
    entries,
    acct: '永豐',
    stockDivs: STOCK_DIVS,
    newEtfs: NEW_ETFS,
    etfDivs: ETF_DIVS,
    usNames: US_NAMES,
    usStocks: US_STOCKS,
    cutoff: '2025-08-01',
  });
  const byValue = new Map(opts.map(o => [o.value, o]));

  assert.equal(byValue.get('0056')?.hint, '元大高股息・已持有 1,000 股（永豐），加入會加到原本股數');
  assert.equal(
    byValue.get('us:QQQI')?.hint,
    'NEOS Nasdaq-100 High Income ETF・已持有 50 股（永豐），加入會加到原本股數',
  );
  assert.equal(
    byValue.get('9999')?.hint,
    '無息股・近期未配息・已持有 1,500 股（永豐），加入會加到原本股數',
  );

  // 市場隔離：持有台股代號不影響美股判定，反之亦然
  assert.equal(heldNote(entries, '永豐', 'QQQI', false), '');
  assert.equal(heldNote(entries, '永豐', '0056', true), '');
});

test('自由輸入代號（tailOption）：清單已有不重複，已持有時仍出現並加註', () => {
  const entries: AcctEntry[] = [
    { code: 'QQQI', shares: 100, m: 'us', acct: '國泰' },
    { code: 'XYZZ', shares: 20, m: 'us', k: 'stock', acct: '國泰' },
  ];

  // 清單（usNames / usStockNames）已有時照舊回 null，不重複出現
  assert.equal(buildDividendTailOption({
    searchQuery: 'QQQI',
    usNames: US_NAMES,
    usStockNames: US_STOCK_NAMES,
    entries,
    acct: '永豐',
  }), null);
  assert.equal(buildDividendTailOption({
    searchQuery: 'nvda',
    usNames: US_NAMES,
    usStockNames: US_STOCK_NAMES,
    entries,
    acct: '永豐',
  }), null);

  // 別帳戶已持有的自由輸入代號仍出現，並標註其他帳戶
  const otherTail = buildDividendTailOption({
    searchQuery: 'xyzz',
    usNames: US_NAMES,
    usStockNames: US_STOCK_NAMES,
    entries,
    acct: '永豐',
  });
  assert.deepEqual(otherTail, {
    value: 'ussc:XYZZ',
    label: 'XYZZ',
    group: '美股個股',
    hint: '美股代號 XYZZ（直接查詢 FinMind）・其他帳戶已持有（國泰）',
  });

  // 同一帳戶已持有的自由輸入代號也出現，並標註原本股數
  const sameTail = buildDividendTailOption({
    searchQuery: 'XYZZ',
    usNames: US_NAMES,
    usStockNames: US_STOCK_NAMES,
    entries,
    acct: '國泰',
  });
  assert.deepEqual(sameTail, {
    value: 'ussc:XYZZ',
    label: 'XYZZ',
    group: '美股個股',
    hint: '美股代號 XYZZ（直接查詢 FinMind）・已持有 20 股（國泰），加入會加到原本股數',
  });

  // 未持有與不合法字串
  assert.equal(buildDividendTailOption({
    searchQuery: 'abc',
    usNames: US_NAMES,
    usStockNames: US_STOCK_NAMES,
    entries,
    acct: '永豐',
  })?.hint, '美股代號 ABC（直接查詢 FinMind）');
  assert.equal(buildDividendTailOption({
    searchQuery: '2330',
    usNames: US_NAMES,
    usStockNames: US_STOCK_NAMES,
    entries,
    acct: '永豐',
  }), null);
});

test('跨帳戶新增與同帳戶加碼後股數合併，選單註記同步反映', () => {
  let entries: AcctEntry[] = [{ code: 'QQQI', shares: 100, m: 'us', acct: '國泰' }];
  const getQqqiHint = (acct: string) => buildDividendOptions({
    indexCodes: INDEX_CODES,
    entries,
    acct,
    stockDivs: STOCK_DIVS,
    newEtfs: NEW_ETFS,
    etfDivs: ETF_DIVS,
    usNames: US_NAMES,
    usStocks: US_STOCKS,
    cutoff: '2025-08-01',
  }).find(o => o.value === 'us:QQQI')?.hint;

  // 在永豐搜尋 QQQI：找得到，標示其他帳戶已持有（國泰）
  assert.equal(getQqqiHint('永豐'), 'NEOS Nasdaq-100 High Income ETF・其他帳戶已持有（國泰）');

  // 加入永豐 50 股 → 另成一筆
  entries = addHolding(entries, { code: 'QQQI', shares: 50, m: 'us', acct: '永豐' });
  assert.equal(entries.length, 2);
  assert.equal(
    getQqqiHint('永豐'),
    'NEOS Nasdaq-100 High Income ETF・已持有 50 股（永豐），加入會加到原本股數',
  );

  // 同帳戶永豐再加碼 30 股 → 股數合併成 80 股，不重複列
  entries = addHolding(entries, { code: 'QQQI', shares: 30, m: 'us', acct: '永豐' });
  assert.equal(entries.length, 2);
  assert.equal(entries.find(e => e.acct === '永豐' && e.code === 'QQQI')?.shares, 80);
  assert.equal(
    getQqqiHint('永豐'),
    'NEOS Nasdaq-100 High Income ETF・已持有 80 股（永豐），加入會加到原本股數',
  );
  assert.equal(
    getQqqiHint('國泰'),
    'NEOS Nasdaq-100 High Income ETF・已持有 100 股（國泰），加入會加到原本股數',
  );
});
