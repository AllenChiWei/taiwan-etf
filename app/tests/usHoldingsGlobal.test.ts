/* 全球型美股 ETF（VT，Vanguard 全部持股）的成分代號分流：
 * 台股「2330 TT」→ 純代號（併回台股）、海外「7203 JP」原樣、美股補 US、對不上交易所的國家保留 ISIN。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { usHoldingsOf } from '../src/lib/overlap.ts';
import type { UsEtfHoldingsData } from '../src/lib/usEtfHoldings.ts';

const data = {
  meta: { updated: '2026-12-03', count: 1, source: 'test', errors: [] },
  etfs: {
    VT: {
      asof: '2026-10-31',
      src: 'Vanguard 官網',
      basis: 'full',
      rows: [
        ['AAPL', 'Apple Inc', 4.31],
        ['2330 TT', 'Taiwan Semiconductor Manufacturing Co Ltd', 1.5],
        ['7203 JP', 'Toyota Motor Corp', 0.18],
        ['700 HK', 'Tencent Holdings Ltd', 0.26],
        ['BRK.B', 'Berkshire Hathaway Inc', 0.6],
        ['SA14TG012N13', 'Saudi Arabian Oil Co', 0.05],
      ],
    },
  },
} as unknown as UsEtfHoldingsData;

test('usHoldingsOf（VT）：台股轉純代號、海外保留交易所、美股補 US、ISIN 原樣', () => {
  const hs = usHoldingsOf('VT', data);
  assert.ok(hs);
  const keys = [...hs.w.keys()].sort();
  assert.deepEqual(keys, ['2330', '700 HK', '7203 JP', 'AAPL US', 'BRK.B US', 'SA14TG012N13'].sort());
  assert.equal(hs.w.get('2330')?.pct, 1.5);
  assert.equal(hs.usBasis, 'full');
});
