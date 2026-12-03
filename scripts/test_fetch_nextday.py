#!/usr/bin/env python3
# -*- coding: utf-8 -*-
u"""純邏輯單元測試：scripts/fetch_nextday.py 每日振幅分布與均值回歸統計（不發網路請求）。"""
import math
import os
import random
import sys
import unittest
from datetime import date, timedelta

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)

import fetch_nextday as fn  # noqa: E402


def make_synthetic_rows(amps_pct, start=date(2020, 1, 2)):
    u"""由指定的每日振幅（%）序列構造 (date, high, low, close, open) 測試列。"""
    rows = [(start.isoformat(), 10000.0, 10000.0, 10000.0, 10000.0)]
    cur_d = start
    close = 10000.0
    for idx, amp in enumerate(amps_pct):
        cur_d += timedelta(days=1)
        while cur_d.weekday() >= 5:
            cur_d += timedelta(days=1)
        span = close * (amp / 100.0)
        # 收盤微幅正負交替，保持在 [low, high] 內
        shift = span * (0.15 if idx % 2 == 0 else -0.15)
        nxt_c = round(close + shift, 2)
        hi = round(nxt_c + span * 0.5, 2)
        lo = round(hi - span, 2)
        rows.append((cur_d.isoformat(), hi, lo, nxt_c, close))
        close = nxt_c
    return rows


class FetchNextdayAmpTests(unittest.TestCase):
    def test_moments_and_jarque_bera_exact_chi2_p(self):
        # 對稱均勻樣本：偏態應接近 0、超額峰態為負、JB 符合公式且 jbP == exp(-JB/2)
        xs = [float(i) for i in range(1, 101)]
        m = fn.amp_moments(xs)
        self.assertAlmostEqual(m['mean'], 50.5, places=3)
        self.assertAlmostEqual(m['skew'], 0.0, places=3)
        self.assertLess(m['kurt'], -1.0)
        expected_jb = (100 / 6.0) * (m['skew'] ** 2 + (m['kurt'] ** 2) / 4.0)
        self.assertAlmostEqual(m['jb'], expected_jb, places=0)
        # 用輸出的 jb（偏態、峰態四捨五入前算的）比，不用四捨五入後的 skew／kurt 反推（12-03 Claude：那樣差 6e-5）
        self.assertAlmostEqual(m['jbP'], math.exp(-m['jb'] / 2.0), places=3)

    def test_lognormal_series_has_much_lower_log_skew_and_jb(self):
        rng = random.Random(42)
        amps = [math.exp(rng.gauss(0.2, 0.45)) for _ in range(1500)]
        rows = make_synthetic_rows(amps)
        doc = fn.build_amp(rows, today=date(2026, 12, 3))
        raw = doc['all']['normality']['raw']
        lg = doc['all']['normality']['log']
        # 對數常態資料：原始分布明顯右偏且 JB 極大；取對數後偏態接近 0、JB 大幅縮小
        self.assertGreater(raw['skew'], 1.0)
        self.assertLess(abs(lg['skew']), 0.2)
        self.assertLess(lg['jb'], raw['jb'] * 0.05)

    def test_ar1_log_and_half_life(self):
        # 產生 y_{t+1} = 0.5 * y_t + ε（理論半衰期 = -ln(2)/ln(0.5) = 1.0 天）
        rng = random.Random(7)
        y = 0.0
        amps = []
        for _ in range(2500):
            y = 0.5 * y + rng.gauss(0.0, 0.35)
            amps.append(math.exp(0.1 + y))
        res = fn.amp_ar1_log(amps)
        self.assertEqual(res['n'], len(amps) - 1)
        self.assertIsNotNone(res['ar1'])
        self.assertIsNotNone(res['halfLife'])
        self.assertAlmostEqual(res['ar1'], 0.5, delta=0.05)
        self.assertAlmostEqual(res['halfLife'], 1.0, delta=0.15)

    def test_build_amp_structure_histogram_and_quintiles(self):
        rng = random.Random(123)
        y = 0.0
        amps = []
        for _ in range(1600):
            y = 0.55 * y + rng.gauss(0.0, 0.4)
            amps.append(max(0.15, math.exp(0.15 + y)))
        # 最後一天故意設為高振幅 4.5%
        amps[-1] = 4.5
        rows = make_synthetic_rows(amps, start=date(2019, 1, 2))
        doc = fn.build_amp(rows, today=date(2026, 12, 3))

        self.assertEqual(doc['meta']['days'], len(amps))
        self.assertEqual(len(doc['days']), len(amps))
        self.assertAlmostEqual(doc['today']['amp'], 4.5, places=1)
        self.assertGreater(doc['today']['pctAll'], 90.0)
        self.assertEqual(doc['today']['quintileAll'], 5)

        for key in ('all', 'y5'):
            st = doc[key]
            h = st['hist']
            self.assertEqual(len(h['counts']), fn.AMP_BINS)
            self.assertEqual(sum(h['counts']) + h['overflow'], st['n'])
            self.assertEqual(len(h['curve']['norm']), fn.AMP_CURVE_N)
            self.assertEqual(len(h['curve']['lognorm']), fn.AMP_CURVE_N)
            self.assertTrue(all(v >= 0 for v in h['curve']['norm']))
            self.assertTrue(all(v >= 0 for v in h['curve']['lognorm']))

            qs = st['reversion']['quintiles']
            self.assertEqual(len(qs), 5)
            self.assertEqual(sum(q['n'] for q in qs), st['n'] - 1)
            # 最高五等分的隔日平均振幅應明顯低於今日平均（均值回歸）
            self.assertLess(qs[4]['nextMean'], qs[4]['curMean'])
            # 最低五等分的隔日平均振幅應高於今日平均（往上回歸）
            self.assertGreater(qs[0]['nextMean'], qs[0]['curMean'])

        # 分位數單調遞增
        q_all = doc['all']['quantiles']
        ordered = [q_all[k] for k in ('p5', 'p10', 'p25', 'p50', 'p75', 'p90', 'p95', 'p99')]
        self.assertEqual(ordered, sorted(ordered))

    def test_exact_daily_amplitude_formula(self):
        # 前收 20000，今日高 20500、低 20100、收 20200 → 振幅 400/20000 = 2.00%、漲跌幅 200/20000 = 1.00%
        rows = make_synthetic_rows([1.0] * 35)
        prev_c = rows[-1][3]
        rows.append(('2026-12-02', prev_c * 1.025, prev_c * 1.005, prev_c * 1.01, prev_c))
        doc = fn.build_amp(rows, today=date(2026, 12, 3))
        self.assertEqual(doc['days'][-1], ['2026-12-02', 2.0, 1.0])
        self.assertEqual(doc['today']['amp'], 2.0)
        self.assertEqual(doc['today']['chg'], 1.0)

    def test_acf_and_regime_persist(self):
        # 12-03 Claude：波動群聚——連續的高波動期之後仍高於長期平均，隔 20 天自相關仍高
        xs = [1.0] * 200 + [4.0] * 100 + [1.0] * 200
        acf = dict(fn.amp_acf_log(xs, (1, 20)))
        self.assertGreater(acf[1], 0.9)
        self.assertGreater(acf[20], 0.5)
        p = fn.amp_regime_persist(xs, mult=2.0, window=20, ahead=(20, 60))
        self.assertGreater(p['days'], 0)
        self.assertGreater(dict(p['after'])[20], p['longMean'])
        self.assertIsNone(fn.amp_regime_persist([1.0, 2.0], window=20, ahead=(20,)))


if __name__ == '__main__':
    unittest.main()
