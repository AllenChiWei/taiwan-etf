/* 統一身分判斷與舊資料自動修正測試（lib/holdingIdentity.ts）。 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { AcctEntry } from '../src/lib/accounts.ts';
import type { HoldingsSnapshot } from '../src/lib/holdingsLog.ts';
import type { UsEtfHoldingsData } from '../src/lib/usEtfHoldings.ts';
import {
  collectUsEtfCodes,
  isKnownUsEtf,
  isTwEtfCode,
  normalizeHoldings,
  normalizeHoldingsLog,
  resolveUsHoldingIsStock,
} from '../src/lib/holdingIdentity.ts';

const US_NAMES = new Map<string, string>([
  ['QQQ', 'Invesco QQQ Trust'],
  ['GLD', 'SPDR Gold Shares'],
]);

const US_HOLDINGS: UsEtfHoldingsData = {
  meta: { updated: '2026-11-28' },
  etfs: {
    QQQI: {
      asof: '2026-11-30',
      src: 'NEOS 官網',
      basis: 'top25',
      rows: [['NVDA', 'NVIDIA Corp', 10]],
    },
  },
};

test('isTwEtfCode：00 開頭台股代號與台股 ETF 清單均視為 ETF，台股個股與美股為 false', () => {
  assert.equal(isTwEtfCode('0050'), true);
  assert.equal(isTwEtfCode('00830'), true);
  assert.equal(isTwEtfCode('009818'), true);
  assert.equal(isTwEtfCode('00988A'), true);
  assert.equal(isTwEtfCode(' 00988a '), true);
  assert.equal(isTwEtfCode('00679B'), true);
  assert.equal(isTwEtfCode('2330'), false);
  assert.equal(isTwEtfCode('2884'), false);
  assert.equal(isTwEtfCode('QQQ'), false);
  assert.equal(isTwEtfCode('TSM'), false);
  assert.equal(isTwEtfCode('CUSTOM', new Set(['CUSTOM'])), true);
});

test('collectUsEtfCodes 與 resolveUsHoldingIsStock：us_etfs 與 us_etf_holdings 聯集一律視為美股 ETF', () => {
  const usEtfCodes = collectUsEtfCodes(US_NAMES, US_HOLDINGS);
  assert.equal(isKnownUsEtf('qqq', usEtfCodes), true);
  assert.equal(isKnownUsEtf('QQQI', usEtfCodes), true);
  assert.equal(isKnownUsEtf('GLD', usEtfCodes), true);
  assert.equal(isKnownUsEtf('ANT', usEtfCodes), false);
  assert.equal(isKnownUsEtf('TSM', usEtfCodes), false);
  assert.equal(isKnownUsEtf('GOOG', usEtfCodes), false);

  // 即使存了 k:'stock'，已知美股 ETF 仍不得被視為個股
  assert.equal(resolveUsHoldingIsStock({ code: 'QQQ', m: 'us', k: 'stock' }, usEtfCodes), false);
  assert.equal(resolveUsHoldingIsStock({ code: 'QQQI', m: 'us', k: 'stock' }, usEtfCodes), false);
  assert.equal(resolveUsHoldingIsStock({ code: 'GLD', m: 'us', k: 'stock' }, usEtfCodes), false);

  // 真實美股個股保留為個股
  assert.equal(resolveUsHoldingIsStock({ code: 'ANT', m: 'us', k: 'stock' }, usEtfCodes), true);
  assert.equal(resolveUsHoldingIsStock({ code: 'TSM', m: 'us', k: 'stock' }, usEtfCodes), true);
  assert.equal(resolveUsHoldingIsStock({ code: 'GOOG', m: 'us', k: 'stock' }, usEtfCodes), true);

  // 台股一律不是美股個股
  assert.equal(resolveUsHoldingIsStock({ code: '0050' }, usEtfCodes), false);
  assert.equal(resolveUsHoldingIsStock({ code: '0050', k: 'stock' }, usEtfCodes), false);
});

test('normalizeHoldings 與 normalizeHoldingsLog：自動移除已知美股 ETF 誤標的 k:"stock" 並具冪等性', () => {
  const usEtfCodes = collectUsEtfCodes(US_NAMES, US_HOLDINGS);
  const dirty: AcctEntry[] = [
    { code: 'qqq', shares: 10, m: 'us', k: 'stock', acct: '國泰' },
    { code: 'QQQI', shares: 20, m: 'us', k: 'stock', acct: '國泰' },
    { code: 'GLD', shares: 5, m: 'us', k: 'stock', acct: '國泰' },
    { code: 'ANT', shares: 15, m: 'us', k: 'stock', acct: '國泰' },
    { code: 'TSM', shares: 8, m: 'us', k: 'stock', acct: '永豐' },
    { code: 'GOOG', shares: 4, m: 'us', k: 'stock', acct: '永豐' },
    { code: '0050', shares: 1000, k: 'stock', acct: '國泰' },
  ];

  const fixed = normalizeHoldings(dirty, usEtfCodes);
  assert.equal(fixed.changed, true);
  assert.deepEqual(fixed.entries, [
    { code: 'QQQ', shares: 10, m: 'us', acct: '國泰' },
    { code: 'QQQI', shares: 20, m: 'us', acct: '國泰' },
    { code: 'GLD', shares: 5, m: 'us', acct: '國泰' },
    { code: 'ANT', shares: 15, m: 'us', k: 'stock', acct: '國泰' },
    { code: 'TSM', shares: 8, m: 'us', k: 'stock', acct: '永豐' },
    { code: 'GOOG', shares: 4, m: 'us', k: 'stock', acct: '永豐' },
    { code: '0050', shares: 1000, acct: '國泰' },
  ]);

  // 再次正規化不會多報 changed
  const second = normalizeHoldings(fixed.entries, usEtfCodes);
  assert.equal(second.changed, false);

  const log: HoldingsSnapshot[] = [
    {
      date: '2026-11-27',
      holdings: [
        { code: 'QQQ', shares: 10, m: 'us', k: 'stock', acct: '國泰' },
        { code: 'ANT', shares: 15, m: 'us', k: 'stock', acct: '國泰' },
      ],
    },
  ];
  const fixedLog = normalizeHoldingsLog(log, usEtfCodes);
  assert.equal(fixedLog.changed, true);
  assert.deepEqual(fixedLog.log, [
    {
      date: '2026-11-27',
      holdings: [
        { code: 'QQQ', shares: 10, m: 'us', acct: '國泰' },
        { code: 'ANT', shares: 15, m: 'us', k: 'stock', acct: '國泰' },
      ],
    },
  ]);
  assert.equal(normalizeHoldingsLog(fixedLog.log, usEtfCodes).changed, false);
});
