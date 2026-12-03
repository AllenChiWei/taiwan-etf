# -*- coding: utf-8 -*-
u"""隔日加權指數漲跌幅：明天最高／最低／收盤可能到哪（給選擇權賣方挑偏離夠遠的履約價）。

    python scripts/fetch_nextday.py

寫到 app/public/data/nextday.json，**進版控**（每日更新流程的價平和那一塊順便跑，失敗只出警告）。

## 方法（2026-11-21 研究：D:/ai/_tmp/scripts_iso/nextday_study.py）

站在今天收盤看明天：H＝明天最高÷今收−1、L＝明天最低÷今收−1、C＝明天收盤÷今收−1。
比了三種估法，用 2023-11 以後約 3 年當樣本外：

    全歷史分位數        90% 區間上緣實際被突破 17%（應 10%）——波動大的時期整段失準
    近 20 日標準差調整  90% 13%／10%
    EWMA（λ=0.94）調整  90% 11%／9%、95% 6.3%／5.7%、99% 1.5%／1.7%   ← 採用

所以：先把每一天的 H、L、C 除以「當天的 EWMA 日標準差」變成倍數，取倍數的分位數，
再乘上今天的 EWMA 標準差。上下分開算（下跌的尾巴比較肥）。

**跨週末、連假要分開**：明天和今天差 3 個日曆日（週五→週一）、4 天以上（連假），
99% 倍數從 2.47 變 2.82、3.90。依「下一個交易日」決定用哪一組（證交所休市日 OpenAPI）。

## 資料

FinMind TaiwanStockPrice data_id=TAIEX（加權指數日線，2000 年起，一個請求；有 FINMIND_TOKEN 就帶）。
抓不到就不寫檔，網站保留前一版。
"""
import bisect
import io
import json
import math
import os
import sys
import urllib.parse
import urllib.request

import numpy as np                       # 狀態調整的 OLS（每日更新流程裝 finlab 時就有 numpy）
from datetime import date, datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'app', 'public', 'data', 'nextday.json')
AMP_OUT = os.path.join(ROOT, 'app', 'public', 'data', 'amp.json')
TPE = timezone(timedelta(hours=8))
UA = {'User-Agent': 'Mozilla/5.0 (compatible; TaiwanETF/1.0; +https://allenchiwei.github.io/taiwan-etf/) next-day range'}
FINMIND_API = 'https://api.finmindtrade.com/api/v4/data'
FINMIND_TOKEN = os.environ.get('FINMIND_TOKEN', '').strip()
HOLIDAY_API = 'https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule'
LAMBDA = 0.94
PS = [0.90, 0.95, 0.99, 0.995, 0.999]
CHECK_YEARS = 3
SERIES_DAYS = 500              # 通道推移圖：最近幾個交易日
LIMIT = 0.10                     # 個股漲跌停 10%，指數一天不會超過
MAINT_LOW = 165                  # 大盤融資維持率（證交所口徑）低於這個數＝低維持率日；網站 11-07 起維持率一律證交所口徑，
                                 # 研究的自算 160 換算（官方 ≈ 23.55＋0.885×自算）＝165＝籌碼頁「正常區」下緣 MAINT_T.calm
MAINT_CALL = 139                 # 同上換算自算 140＝籌碼頁 MAINT_T.call（斷頭區）
CHIPS_URL = 'https://allenchiwei.github.io/taiwan-etf/data/chips.json'
ATM_PATH = os.path.join(ROOT, 'app', 'public', 'data', 'atm.json')


def log(m):
    print(m, flush=True)


def get_json(url):
    req = urllib.request.Request(url, headers=UA)
    return json.loads(urllib.request.urlopen(req, timeout=120).read().decode('utf-8'))


def load_taiex():
    params = {'dataset': 'TaiwanStockPrice', 'data_id': 'TAIEX', 'start_date': '2000-01-01',
              'end_date': datetime.now(TPE).date().isoformat()}
    if FINMIND_TOKEN:
        params['token'] = FINMIND_TOKEN
    doc = get_json(FINMIND_API + '?' + urllib.parse.urlencode(params))
    if doc.get('msg') != 'success':
        raise RuntimeError(u'FinMind 回應不是 success：%s' % str(doc.get('msg'))[:60])
    rows = []
    for r in doc.get('data') or []:
        h, l, c = float(r.get('max') or 0), float(r.get('min') or 0), float(r.get('close') or 0)
        if r.get('date') and 0 < l <= c <= h:
            rows.append((r['date'], h, l, c, float(r.get('open') or 0) or None))
    rows.sort()
    if len(rows) < 3000:
        raise RuntimeError(u'FinMind 只回 %d 天' % len(rows))
    return rows


def holidays():
    u"""證交所休市日（名稱含「交易日」的是開始／最後交易日，不算休市）；抓不到回空集合（只扣週末）。"""
    out = set()
    try:
        for o in get_json(HOLIDAY_API):
            name, d = o.get('Name', ''), str(o.get('Date', '')).strip()
            if u'交易日' in name or len(d) < 7:
                continue
            out.add(date(int(d[:-4]) + 1911, int(d[-4:-2]), int(d[-2:])))
    except Exception as e:                                    # noqa: BLE001
        log(u'  ⚠ 休市日抓不到（%s），只扣週末' % str(e)[:60])
    return out


def next_trading_day(d, hol):
    x = d + timedelta(days=1)
    while x.weekday() >= 5 or x in hol:
        x += timedelta(days=1)
    return x


def regime_of(gap):
    return 'normal' if gap <= 2 else 'weekend' if gap == 3 else 'holiday'


def quantile(xs, p):
    u"""線性內插分位數（同 numpy 預設）"""
    s = sorted(xs)
    if not s:
        return float('nan')
    k = (len(s) - 1) * p
    f = int(math.floor(k))
    c = min(f + 1, len(s) - 1)
    return s[f] + (s[c] - s[f]) * (k - f)


def load_maint():
    u"""{日期: 大盤融資維持率（證交所口徑）}，從網站 chips.json 的 margin.keepHist（官方＋換算，2009 起；網站所有維持率都用這個）。
    抓不到回 {}（不做維持率調整）"""
    try:
        doc = get_json(CHIPS_URL)
        return dict((r[0], float(r[1])) for r in (doc.get('margin') or {}).get('keepHist') or [] if r[1])
    except Exception as e:                                    # noqa: BLE001
        log(u'  ⚠ 融資維持率抓不到（%s），不做維持率調整' % str(e)[:60])
        return {}


def load_iv():
    u"""{日期: 選擇權隱含的日波動}，從 atm.json（同一步驟剛更新）：最近到期合約（r＝0、未到期、配對夠）的價平和
    ÷ (0.8 × 加權指數 × √到期交易日數)（ATM 跨式 ≈ 0.8·S·σ·√T；日曆天 × 5/7 當交易日）。週三、週五兩個系列取較小（較近的）。
    2026-11-21 研究（D:/ai/_tmp/scripts_iso/nextday_iv_study.py）：預測隔日振幅 R² 0.40，EWMA 0.16；美國 VIX 比 EWMA 差（不用）"""
    try:
        atm = json.load(io.open(ATM_PATH, encoding='utf-8'))
    except Exception as e:                                    # noqa: BLE001
        log(u'  ⚠ atm.json 讀不到（%s），不用隱含波動' % str(e)[:60])
        return {}
    tx = atm.get('taiex') or {}
    out = {}
    for r in atm.get('rows') or []:
        if r.get('r') != 0 or (r.get('dte') or 0) <= 0 or r.get('thin') or r.get('d') not in tx or not r.get('sum'):
            continue
        s = r['sum'] / (0.8 * tx[r['d']] * math.sqrt(max(1.0, r['dte'] * 5.0 / 7)))
        out[r['d']] = min(out.get(r['d'], 9.0), s)
    return out


# ── 狀態調整（2026-11-21 使用者：增加預測隔日漲跌的數據、看 IC）────────────────
# IC 研究（D:/ai/_tmp/scripts_iso/nextday_ic.py，2009 起逐年 Spearman）：在已經除以 EWMA 之後，
#   下檔（隔日最大跌幅÷σ）：維持率 1 日變化 −0.080（18 年 89% 同號）、今天報酬 −0.077（94%）、今天跳空 −0.072、下跌家數占比 +0.069（94%）；
#   上檔（隔日最大漲幅÷σ）：5 日報酬 −0.086（94%）、維持率 5 日變化 −0.085、收盤位置 −0.081；EWMA 本身 −0.07（大波動後 EWMA 偏大）。
# 做法：log(倍數) 對這些特徵做 OLS → 調整係數 exp(Σβ·標準化x)（夾在 0.6～2.0）；倍數分位改用「倍數÷調整係數」。
# 樣本外（nextday_model.py，2009～2019 估、2020～ 測 1,671 天；2009～2016 估、2017～ 測）：12 組分位數損失全部下降 1.4～9.7%，
#   壓力日（大跌 2% 或維持率掉 2 點）的突破率下降（下緣 95% 10.2%→8.6%），平常日區間平均窄 5～10%。
FEAT_DN = ('dkeep1', 'ret', 'gapo', 'dnshare', 'lsig', 'wk')
FEAT_UP = ('ret5', 'dkeep5', 'clv', 'dnshare', 'lsig', 'wk')
FEAT_LABEL = {'dkeep1': u'維持率今天變化', 'ret': u'今天漲跌', 'gapo': u'今天跳空', 'dnshare': u'下跌家數占比',
              'lsig': u'近期波動水準', 'wk': u'隔天跨週末', 'ret5': u'5 日漲跌', 'dkeep5': u'維持率 5 日變化', 'clv': u'收盤位置'}
FAC_MIN, FAC_MAX = 1.0, 2.0          # 只放寬不收窄：0.6 版最近 3 年樣本外突破率變高（平常日收太窄），賣方不能接受


def load_chips():
    u"""網站 chips.json（部署流程每天更新）；抓不到回 {}（不做維持率與漲跌家數相關的調整）"""
    try:
        return get_json(CHIPS_URL)
    except Exception as e:                                    # noqa: BLE001
        log(u'  ⚠ 籌碼資料（chips.json）抓不到（%s），不做維持率與漲跌家數調整' % str(e)[:60])
        return {}


def fit_model(sample, feats, side):
    u"""log(max(倍數, 0.1)) 對特徵做 OLS；回 (平均, 標準差, 係數) 或 None"""
    xs, ys = [], []
    for o in sample:
        x = o['x']
        if x is None or any(x.get(k) is None for k in feats):
            continue
        z = o['H'] / o['s'] if side == 'u' else -o['L'] / o['s']
        xs.append([x[k] for k in feats]); ys.append(math.log(max(z, 0.1)))
    if len(xs) < 500:
        return None
    X = np.array(xs, float); y = np.array(ys, float)
    mu, sd = X.mean(0), X.std(0)
    sd[sd == 0] = 1
    A = np.c_[np.ones(len(X)), (X - mu) / sd]
    beta = np.linalg.lstsq(A, y, rcond=None)[0]
    return mu, sd, beta, feats


def model_fac(model, x):
    if model is None or x is None or any(x.get(k) is None for k in model[3]):
        return 1.0, []
    mu, sd, beta, feats = model
    zx = (np.array([x[k] for k in feats], float) - mu) / sd
    contrib = beta[1:] * zx
    f = float(np.exp(contrib.sum()))
    return min(FAC_MAX, max(FAC_MIN, f)), [(feats[k], float(contrib[k]), float(x[feats[k]])) for k in range(len(feats))]


def build(rows, hol, today=None, maint=None, iv=None, chips=None):
    n = len(rows)
    ds = [r[0] for r in rows]
    cl = [r[3] for r in rows]
    hi = [r[1] for r in rows]
    lo = [r[2] for r in rows]
    op = [r[4] if len(r) > 4 else None for r in rows]
    chips = chips or {}
    if maint is None:
        maint = dict((r[0], float(r[1])) for r in (chips.get('margin') or {}).get('keepHist') or [] if r[1])
    breadth = dict((r[0], r[2] / (r[1] + r[2])) for r in (chips.get('tw') or {}).get('breadth') or [] if (r[1] + r[2]) > 0)
    # 每天的融資維持率：當天的；還沒公布（晚上才有）就用最近 5 個日曆日內的前一筆
    mt, md = [None] * n, [None] * n
    last_m, last_d = None, None
    for i, dd in enumerate(ds):
        if dd in maint:
            last_m, last_d = maint[dd], dd
        if last_d and (date.fromisoformat(dd) - date.fromisoformat(last_d)).days <= 5:
            mt[i], md[i] = last_m, last_d
    # EWMA 日標準差（含當天報酬），前 60 天的變異數當起點
    rets = [0.0] + [cl[i] / cl[i - 1] - 1 for i in range(1, n)]
    v = sum(x * x for x in rets[1:61]) / 60
    sig = [float('nan')] * n
    for i in range(1, n):
        v = LAMBDA * v + (1 - LAMBDA) * rets[i] ** 2
        sig[i] = math.sqrt(v)

    def feats_at(i, wk):
        u"""第 i 天收盤時已知的特徵（缺的是 None）"""
        if i < 5:
            return None
        def dk(k):
            return mt[i] - mt[i - k] if mt[i] is not None and mt[i - k] is not None else None
        return {'dkeep1': dk(1), 'dkeep5': dk(5), 'ret': cl[i] / cl[i - 1] - 1,
                'gapo': op[i] / cl[i - 1] - 1 if op[i] else None, 'dnshare': breadth.get(ds[i]),
                'lsig': math.log(sig[i]), 'wk': 1.0 if wk else 0.0, 'ret5': cl[i] / cl[i - 5] - 1,
                'clv': (cl[i] - lo[i]) / (hi[i] - lo[i]) if hi[i] > lo[i] else None}

    # 第 i 天看第 i+1 天
    obs = []
    for i in range(61, n - 1):
        gap = (date.fromisoformat(ds[i + 1]) - date.fromisoformat(ds[i])).days
        obs.append({'i': i, 'd': ds[i], 'd1': ds[i + 1], 'reg': regime_of(gap), 's': sig[i], 'm': mt[i],
                    'low': mt[i] is not None and mt[i] < MAINT_LOW, 'x': feats_at(i, gap >= 3), 'fu': 1.0, 'fd': 1.0,
                    'H': rows[i + 1][1] / cl[i] - 1, 'L': rows[i + 1][2] / cl[i] - 1, 'C': cl[i + 1] / cl[i] - 1})

    def set_fac(mu_, md_):
        for o in obs:
            o['fu'] = model_fac(mu_, o['x'])[0]
            o['fd'] = model_fac(md_, o['x'])[0]

    def zq(sample, reg, adj=True):
        u"""某一組的倍數分位數 {p: (上, 下, |收盤|)}；adj＝倍數先除以狀態調整係數"""
        g = [o for o in sample if o['reg'] == reg]
        fu = (lambda o: o['fu']) if adj else (lambda o: 1.0)
        fd = (lambda o: o['fd']) if adj else (lambda o: 1.0)
        return len(g), dict((p, (quantile([o['H'] / o['s'] / fu(o) for o in g], p),
                                 quantile([o['L'] / o['s'] / fd(o) for o in g], 1 - p),
                                 quantile([abs(o['C']) / o['s'] / max(fu(o), fd(o)) for o in g], p))) for p in PS)

    regs = ('normal', 'weekend', 'holiday')
    last = date.fromisoformat(ds[-1])
    nxt = next_trading_day(last, hol)
    reg = regime_of((nxt - last).days)
    iv = iv or {}
    s_e = sig[-1]
    iv_now = iv.get(ds[-1])
    s = max(s_e, iv_now) if iv_now else s_e

    # ── 明天：模型用全部資料估 ──
    m_up, m_dn = fit_model(obs, FEAT_UP, 'u'), fit_model(obs, FEAT_DN, 'd')
    set_fac(m_up, m_dn)
    zs = dict((r, zq(obs, r)) for r in regs)
    zs_raw = dict((r, zq(obs, r, adj=False)) for r in regs)
    x_now = feats_at(n - 1, (nxt - last).days >= 3)
    fu_now, why_u = model_fac(m_up, x_now)
    fd_now, why_d = model_fac(m_dn, x_now)
    cnt, z = zs[reg]
    z0 = zs_raw[reg][1]
    bands = []
    for p in PS:
        up, dn, cc = z[p]
        u0, d0, _ = z0[p]
        bands.append({'p': p, 'up': round(min(up * fu_now * s, LIMIT), 5), 'dn': round(max(dn * fd_now * s, -LIMIT), 5),
                      'c': round(min(cc * max(fu_now, fd_now) * s, LIMIT), 5),
                      'up0': round(min(u0 * s, LIMIT), 5), 'dn0': round(max(d0 * s, -LIMIT), 5),
                      'upE': round(min(u0 * s_e, LIMIT), 5), 'dnE': round(max(d0 * s_e, -LIMIT), 5)})

    # 隱含波動的驗證（不含狀態調整，看隱含波動本身）
    iv_check = []
    iv_obs = [o for o in obs if o['d'] in iv and o['reg'] != 'holiday']
    if iv_obs:
        first = min(o['d'] for o in iv_obs)
        zpre = dict((r, zq([o for o in obs if o['d1'] < first], r, adj=False)[1]) for r in ('normal', 'weekend'))
        for p in (0.90, 0.95, 0.99):
            def rate(fn):
                return (round(sum(1 for o in iv_obs if o['H'] > zpre[o['reg']][p][0] * fn(o)) / len(iv_obs), 4),
                        round(sum(1 for o in iv_obs if o['L'] < zpre[o['reg']][p][1] * fn(o)) / len(iv_obs), 4))
            ue, de = rate(lambda o: o['s'])
            um, dm = rate(lambda o: max(o['s'], iv[o['d']]))
            iv_check.append({'p': p, 'upE': ue, 'dnE': de, 'up': um, 'dn': dm})

    # 樣本外驗證：最近 CHECK_YEARS 年；模型與倍數都只用之前的資料。up0/dn0＝沒有狀態調整；stress＝大跌 2% 或維持率一天掉 2 點的日子
    split = (last - timedelta(days=365 * CHECK_YEARS)).isoformat()
    train = [o for o in obs if o['d'] <= split]
    test = [o for o in obs if o['d'] > split]
    set_fac(fit_model(train, FEAT_UP, 'u'), fit_model(train, FEAT_DN, 'd'))
    ztr = dict((r, zq(train, r)[1]) for r in regs)
    ztr0 = dict((r, zq(train, r, adj=False)[1]) for r in regs)
    stress = [o for o in test if o['x'] and (o['x']['ret'] <= -0.02 or (o['x']['dkeep1'] is not None and o['x']['dkeep1'] <= -2))]

    def brk(sample, p, adj):
        if not sample:
            return None, None
        zt = ztr if adj else ztr0
        return (round(sum(1 for o in sample if o['H'] > zt[o['reg']][p][0] * (o['fu'] if adj else 1) * o['s']) / len(sample), 4),
                round(sum(1 for o in sample if o['L'] < zt[o['reg']][p][1] * (o['fd'] if adj else 1) * o['s']) / len(sample), 4))
    check = []
    for p in (0.90, 0.95, 0.99):
        u1, d1 = brk(test, p, True)
        u0_, d0_ = brk(test, p, False)
        su1, sd1 = brk(stress, p, True)
        su0, sd0 = brk(stress, p, False)
        check.append({'p': p, 'up': u1, 'dn': d1, 'up0': u0_, 'dn0': d0_,
                      'stressUp0': su0, 'stressDn0': sd0, 'stressUp': su1, 'stressDn': sd1})

    # 通道推移：最近 SERIES_DAYS 天；模型用通道開始以前的資料估，倍數只用「那天收盤以前」已經知道的隔日資料
    def sq(sorted_xs, p):
        if not sorted_xs:
            return float('nan')
        k = (len(sorted_xs) - 1) * p
        f = int(math.floor(k))
        c = min(f + 1, len(sorted_xs) - 1)
        return sorted_xs[f] + (sorted_xs[c] - sorted_xs[f]) * (k - f)

    start = max(0, len(obs) - SERIES_DAYS)
    set_fac(fit_model(obs[:start], FEAT_UP, 'u'), fit_model(obs[:start], FEAT_DN, 'd'))
    known = dict((r, ([], [])) for r in regs)

    def learn(o):
        bisect.insort(known[o['reg']][0], o['H'] / o['s'] / o['fu'])
        bisect.insort(known[o['reg']][1], o['L'] / o['s'] / o['fd'])

    for o in obs[:start]:
        learn(o)

    def channel(reg_, s_, base, fu_, fd_):
        hz, lz = known[reg_]
        return dict((k, round(base * (1 + v), 1)) for k, v in (
            ('u95', min(sq(hz, 0.95) * fu_ * s_, LIMIT)), ('d95', max(sq(lz, 0.05) * fd_ * s_, -LIMIT)),
            ('u99', min(sq(hz, 0.99) * fu_ * s_, LIMIT)), ('d99', max(sq(lz, 0.01) * fd_ * s_, -LIMIT))))

    series, recent = [], []
    for j in range(start, len(obs)):
        o = obs[j]
        if j > start:
            learn(obs[j - 1])                          # 前一天的答案今天收盤時已經知道
        base = cl[o['i']]
        s_o = max(o['s'], iv[o['d']]) if o['d'] in iv else o['s']
        ch = channel(o['reg'], s_o, base, o['fu'], o['fd'])
        series.append(dict({'d': o['d1'], 'b': base, 'h': rows[o['i'] + 1][1], 'l': rows[o['i'] + 1][2],
                            'c': cl[o['i'] + 1], 'r': o['reg'][0], 'mt': o['m'], 'fu': round(o['fu'], 3), 'fd': round(o['fd'], 3)}, **ch))
        if j >= len(obs) - 10:
            recent.append({'d': o['d'], 'd1': o['d1'], 'close': base, 'reg': o['reg'],
                           'H': round(o['H'], 5), 'L': round(o['L'], 5), 'C': round(o['C'], 5),
                           'up95': round(ch['u95'] / base - 1, 5), 'dn95': round(ch['d95'] / base - 1, 5),
                           'up99': round(ch['u99'] / base - 1, 5), 'dn99': round(ch['d99'] / base - 1, 5)})
    b95 = next(b for b in bands if b['p'] == 0.95); b99 = next(b for b in bands if b['p'] == 0.99)
    tomorrow = {'d': nxt.isoformat(), 'b': cl[-1], 'r': reg[0], 'f': 1, 'mt': mt[-1], 'fu': round(fu_now, 3), 'fd': round(fd_now, 3),
                'u95': round(cl[-1] * (1 + b95['up']), 1), 'd95': round(cl[-1] * (1 + b95['dn']), 1),
                'u99': round(cl[-1] * (1 + b99['up']), 1), 'd99': round(cl[-1] * (1 + b99['dn']), 1)}

    def ext(key, best):
        o = best(obs, key=lambda x: x[key])
        return {'v': round(o[key], 5), 'd': o['d'], 'd1': o['d1']}

    def why(items):
        return [{'k': k, 'label': FEAT_LABEL.get(k, k), 'x': round(x, 5), 'c': round(c, 4)}
                for k, c, x in sorted(items, key=lambda t: -abs(t[1]))]

    m_now = mt[-1]
    return {
        'meta': {
            'updated': (today or datetime.now(TPE).date()).isoformat(),
            'date': ds[-1], 'close': cl[-1], 'next': nxt.isoformat(), 'gap': (nxt - last).days, 'regime': reg,
            'sigma': round(s, 5), 'sigmaE': round(s_e, 5), 'sigmaIv': round(iv_now, 5) if iv_now else None, 'lambda': LAMBDA, 'since': ds[0], 'samples': cnt,
            'counts': dict((r, zs[r][0]) for r in regs),
            'mult99': dict((r, [round(zs[r][1][0.99][0], 3), round(zs[r][1][0.99][1], 3)]) for r in regs),
            'limit': LIMIT, 'checkFrom': split, 'checkDays': len(test), 'stressDays': len(stress),
            'source': u'FinMind TaiwanStockPrice TAIEX（加權指數日線）；休市日：證交所 OpenAPI；維持率、漲跌家數：網站籌碼資料',
        },
        'bands': bands,
        'check': check,
        'recent': recent,
        # 通道推移圖：d＝那一天（被預測的日子），b＝前一日收盤，h/l/c＝實際，u95/d95/u99/d99＝當時估的通道（點位），
        # r＝n 一般／w 跨週末／h 連假，fu/fd＝那天的狀態調整係數。最後一列是明天（f＝1，沒有 h/l/c）
        'series': series + [tomorrow],
        # 狀態調整（2026-11-21 IC 研究）：今天的上／下緣係數與各特徵的貢獻（log 尺度，正＝放寬）
        'state': {'fu': round(fu_now, 3), 'fd': round(fd_now, 3), 'whyUp': why(why_u), 'whyDn': why(why_d)},
        # 選擇權隱含波動（臺指 VIX 長期歷史要向期交所申請，改用 atm.json 價平和反推、同一種東西）
        'iv': {'days': len(iv_obs), 'from': min((o['d'] for o in iv_obs), default=None), 'check': iv_check,
               'note': u'σ＝max(EWMA, 價平和隱含)；價平和 ÷ (0.8 × 指數 × √到期交易日)'},
        'maint': {
            'value': m_now, 'date': md[-1], 'thr': MAINT_LOW, 'low': m_now is not None and m_now < MAINT_LOW,
            'lowDays': sum(1 for o in obs if o['low'] and o['reg'] != 'holiday'),
            'below140': {'days': len([o for o in obs if o['m'] is not None and o['m'] < MAINT_CALL]),
                         'avgC': round(sum(o['C'] for o in obs if o['m'] is not None and o['m'] < MAINT_CALL)
                                       / max(1, len([o for o in obs if o['m'] is not None and o['m'] < MAINT_CALL])), 5)},
            'call': MAINT_CALL,
            'source': u'網站籌碼資料 margin.keepHist（大盤融資維持率，證交所口徑：官方＋換算，2009 起）',
        },
        'extremes': {'H': ext('H', max), 'L': ext('L', min), 'Cup': ext('C', max), 'Cdn': ext('C', min)},
    }



# ── 每日振幅分布與均值回歸（2026-12-03，輸出至 app/public/data/amp.json）────────
# 獨立成檔的理由：2000 年起約 6,600+ 交易日序列約 170 KB；nextday.json（87 KB）同時給市場總覽與
# 對帳單頁讀，拆開可避免拖慢其他頁，也不動既有的通道模型與欄位。共用同一次 FinMind 請求，不多花額度。
AMP_BIN_STEP = 0.25
AMP_BIN_MAX = 6.0
AMP_BINS = 24
AMP_CURVE_STEP = 0.1
AMP_CURVE_X0 = 0.05
AMP_CURVE_N = 60
AMP_QUINTILE_LABELS = (u'最低 20%', u'20–40%', u'40–60%', u'60–80%', u'最高 20%')


def amp_moments(xs):
    u"""平均、樣本標準差、偏態、超額峰態、Jarque-Bera 與精確卡方(df=2) p-value（exp(-JB/2)）。"""
    n = len(xs)
    if n < 2:
        return {'mean': 0.0, 'sd': 0.0, 'skew': 0.0, 'kurt': 0.0, 'jb': 0.0, 'jbP': 1.0}
    mu = sum(xs) / n
    diffs = [x - mu for x in xs]
    m2 = sum(d * d for d in diffs) / n
    sd = math.sqrt(m2 * n / (n - 1))
    if m2 <= 0:
        return {'mean': round(mu, 4), 'sd': 0.0, 'skew': 0.0, 'kurt': 0.0, 'jb': 0.0, 'jbP': 1.0}
    m3 = sum(d * d * d for d in diffs) / n
    m4 = sum(d * d * d * d for d in diffs) / n
    skew = m3 / (m2 ** 1.5)
    kurt = m4 / (m2 * m2) - 3.0
    jb = (n / 6.0) * (skew * skew + (kurt * kurt) / 4.0)
    jb_p = math.exp(-jb / 2.0) if jb < 700.0 else 0.0
    return {
        'mean': round(mu, 4),
        'sd': round(sd, 4),
        'skew': round(skew, 3),
        'kurt': round(kurt, 3),
        'jb': round(jb, 1),
        'jbP': round(jb_p, 6),
    }


def amp_ar1_log(xs):
    u"""對數振幅一階自回歸 ln(a_{t+1}) = α + φ·ln(a_t) + ε 與半衰期 -ln(2)/ln(φ)（天）。"""
    pairs = [(math.log(xs[i]), math.log(xs[i + 1]))
             for i in range(len(xs) - 1) if xs[i] > 0 and xs[i + 1] > 0]
    n = len(pairs)
    if n < 10:
        return {'n': n, 'ar1': None, 'r2': None, 'halfLife': None}
    mu_x = sum(p[0] for p in pairs) / n
    mu_y = sum(p[1] for p in pairs) / n
    sxx = sum((p[0] - mu_x) ** 2 for p in pairs)
    syy = sum((p[1] - mu_y) ** 2 for p in pairs)
    sxy = sum((p[0] - mu_x) * (p[1] - mu_y) for p in pairs)
    if sxx <= 0:
        return {'n': n, 'ar1': 0.0, 'r2': 0.0, 'halfLife': None}
    phi = sxy / sxx
    r2 = (sxy * sxy) / (sxx * syy) if syy > 0 else 0.0
    hl = (-math.log(2.0) / math.log(phi)) if 0.0 < phi < 1.0 else None
    return {
        'n': n,
        'ar1': round(phi, 4),
        'r2': round(r2, 4),
        'halfLife': round(hl, 2) if hl is not None else None,
    }


def amp_acf_log(xs, lags):
    u"""對數振幅在各落後天數的自相關 [[lag, r], …]（樣本不足的 lag 略過）。"""
    lx = [math.log(x) for x in xs if x > 0]
    out = []
    for lag in lags:
        n = len(lx) - lag
        if n < 30:
            continue
        a, b = lx[:-lag], lx[lag:]
        ma, mb = sum(a) / n, sum(b) / n
        sab = sum((p - ma) * (q - mb) for p, q in zip(a, b))
        saa = sum((p - ma) ** 2 for p in a)
        sbb = sum((q - mb) ** 2 for q in b)
        if saa > 0 and sbb > 0:
            out.append([lag, round(sab / math.sqrt(saa * sbb), 3)])
    return out


def amp_regime_persist(xs, mult=2.0, window=20, ahead=(20, 60)):
    u"""高波動期延續：window 日均振幅 ≥ 長期平均 × mult 的日子，之後 N 天的平均振幅（事後歷史統計，日子會重疊）。"""
    n = len(xs)
    if n < window + max(ahead) + 10:
        return None
    mean = sum(xs) / n
    thr = mean * mult
    run = sum(xs[:window])
    idx = []
    for i in range(window - 1, n - max(ahead)):
        if i >= window:
            run += xs[i] - xs[i - window]
        if run / window >= thr:
            idx.append(i)
    if not idx:
        return {'mult': mult, 'window': window, 'thr': round(thr, 2), 'days': 0, 'longMean': round(mean, 2), 'after': []}
    after = [[k, round(sum(sum(xs[i + 1:i + 1 + k]) / k for i in idx) / len(idx), 2)] for k in ahead]
    return {'mult': mult, 'window': window, 'thr': round(thr, 2), 'days': len(idx), 'longMean': round(mean, 2), 'after': after}


def amp_pct_rank(xs, val):
    u"""中位百分位（0～100）：(小於次數 + 0.5×等於次數) ÷ 總數 × 100。"""
    if not xs:
        return None
    below = sum(1 for x in xs if x < val)
    equal = sum(1 for x in xs if x == val)
    return round((below + 0.5 * equal) / len(xs) * 100.0, 1)


def _quintile_index(val, cuts):
    for i, c in enumerate(cuts):
        if val <= c:
            return i + 1
    return 5


def amp_period_stats(sub_days):
    u"""單一期間（全期或近 5 年）的振幅分布、常態／對數常態檢定、直方圖與五等分條件均值回歸表。"""
    amps = [x[1] for x in sub_days]
    n = len(amps)
    pos = [a for a in amps if a > 0]
    log_amps = [math.log(a) for a in pos]
    raw_m = amp_moments(amps)
    log_m = amp_moments(log_amps)

    qs = {
        'p5': round(quantile(amps, 0.05), 2),
        'p10': round(quantile(amps, 0.10), 2),
        'p25': round(quantile(amps, 0.25), 2),
        'p50': round(quantile(amps, 0.50), 2),
        'p75': round(quantile(amps, 0.75), 2),
        'p90': round(quantile(amps, 0.90), 2),
        'p95': round(quantile(amps, 0.95), 2),
        'p99': round(quantile(amps, 0.99), 2),
    }

    counts = [0] * AMP_BINS
    overflow = 0
    for a in amps:
        if a >= AMP_BIN_MAX:
            overflow += 1
        else:
            idx = max(0, min(AMP_BINS - 1, int(a / AMP_BIN_STEP)))
            counts[idx] += 1

    # 擬合密度曲線使用未四捨五入的 μ、σ，避免參數取整累積誤差
    mu_r = sum(amps) / n
    sd_r = math.sqrt(sum((a - mu_r) ** 2 for a in amps) / max(1, n - 1))
    mu_l = sum(log_amps) / len(log_amps) if log_amps else 0.0
    sd_l = (math.sqrt(sum((z - mu_l) ** 2 for z in log_amps) / max(1, len(log_amps) - 1))
            if len(log_amps) > 1 else 0.0)
    inv_rt2pi = 1.0 / math.sqrt(2.0 * math.pi)
    norm_curve, lognorm_curve = [], []
    for k in range(AMP_CURVE_N):
        xv = AMP_CURVE_X0 + k * AMP_CURVE_STEP
        ny = (inv_rt2pi / sd_r) * math.exp(-0.5 * ((xv - mu_r) / sd_r) ** 2) if sd_r > 0 else 0.0
        ly = ((inv_rt2pi / (xv * sd_l)) * math.exp(-0.5 * ((math.log(xv) - mu_l) / sd_l) ** 2)
              if sd_l > 0 and xv > 0 else 0.0)
        norm_curve.append(round(ny, 4))
        lognorm_curve.append(round(ly, 4))

    pairs = [(amps[i], amps[i + 1]) for i in range(n - 1)]
    cur_vals = [p[0] for p in pairs]
    cuts = [quantile(cur_vals, p) for p in (0.20, 0.40, 0.60, 0.80)] if cur_vals else [0.0, 0.0, 0.0, 0.0]
    cuts_r = [round(c, 2) for c in cuts]
    buckets = [[] for _ in range(5)]
    for a0, a1 in pairs:
        q = _quintile_index(round(a0, 2), cuts_r) - 1
        buckets[q].append((a0, a1))
    lo_all = min(cur_vals) if cur_vals else 0.0
    hi_all = max(cur_vals) if cur_vals else 0.0
    bounds = [
        (lo_all, cuts_r[0]), (cuts_r[0], cuts_r[1]), (cuts_r[1], cuts_r[2]),
        (cuts_r[2], cuts_r[3]), (cuts_r[3], hi_all),
    ]
    quintiles = []
    for q in range(5):
        grp = buckets[q]
        lo_b, hi_b = bounds[q]
        c_mean = round(sum(p[0] for p in grp) / len(grp), 2) if grp else 0.0
        n_mean = round(sum(p[1] for p in grp) / len(grp), 2) if grp else 0.0
        n_med = round(quantile([p[1] for p in grp], 0.5), 2) if grp else 0.0
        quintiles.append({
            'q': q + 1,
            'label': AMP_QUINTILE_LABELS[q],
            'lo': round(lo_b, 2),
            'hi': round(hi_b, 2),
            'n': len(grp),
            'curMean': c_mean,
            'nextMean': n_mean,
            'nextMedian': n_med,
        })

    rev = amp_ar1_log(amps)
    rev['cuts'] = cuts_r
    rev['quintiles'] = quintiles
    # 2026-12-03 Claude 驗收：只看隔一天的 AR(1)（半衰期約 1 天）會誤導——log 振幅自相關衰退很慢
    # （全期 1 天 0.58、20 天 0.44、120 天 0.33），高波動期會延續數週到數月 → 另給多個落後天數的自相關與「高波動期之後」的平均振幅
    rev['acf'] = amp_acf_log(amps, (1, 5, 20, 60, 120))
    rev['persist'] = amp_regime_persist(amps, mult=2.0, window=20, ahead=(20, 60))

    return {
        'n': n,
        'from': sub_days[0][0],
        'to': sub_days[-1][0],
        'mean': round(raw_m['mean'], 2),
        'median': qs['p50'],
        'sd': round(raw_m['sd'], 2),
        'skew': raw_m['skew'],
        'kurt': raw_m['kurt'],
        'quantiles': qs,
        'normality': {'raw': raw_m, 'log': log_m},
        'hist': {
            'step': AMP_BIN_STEP,
            'max': AMP_BIN_MAX,
            'counts': counts,
            'overflow': overflow,
            'curve': {
                'step': AMP_CURVE_STEP,
                'x0': AMP_CURVE_X0,
                'norm': norm_curve,
                'lognorm': lognorm_curve,
            },
        },
        'reversion': rev,
    }


def build_amp(rows, today=None):
    u"""由加權指數日線計算每日振幅分布與均值回歸統計（全期＋近 5 年），輸出至 amp.json。"""
    raw_days = []
    for i in range(1, len(rows)):
        prev_c = rows[i - 1][3]
        if prev_c <= 0:
            continue
        d, h, l, c = rows[i][0], rows[i][1], rows[i][2], rows[i][3]
        raw_days.append((d, (h - l) / prev_c * 100.0, abs(c - prev_c) / prev_c * 100.0))
    if len(raw_days) < 30:
        raise RuntimeError(u'振幅有效交易日不足：%d 天' % len(raw_days))

    last_d = date.fromisoformat(raw_days[-1][0])
    cut_5y = (last_d - timedelta(days=1826)).isoformat()
    days_5y = [x for x in raw_days if x[0] >= cut_5y]
    if len(days_5y) < 30:
        days_5y = raw_days

    all_stats = amp_period_stats(raw_days)
    y5_stats = amp_period_stats(days_5y)
    amps_all = [x[1] for x in raw_days]
    amps_5y = [x[1] for x in days_5y]
    cur_a = raw_days[-1][1]
    cur_c = raw_days[-1][2]
    cur_a_r = round(cur_a, 2)
    ma20 = sum(amps_all[-20:]) / min(20, len(amps_all))
    ma60 = sum(amps_all[-60:]) / min(60, len(amps_all))

    return {
        'meta': {
            'updated': (today or datetime.now(TPE).date()).isoformat(),
            'date': raw_days[-1][0],
            'since': raw_days[0][0],
            'days': len(raw_days),
            'y5From': days_5y[0][0],
            'y5Days': len(days_5y),
            'source': u'FinMind TaiwanStockPrice TAIEX（加權指數日線）',
            'formula': u'每日振幅 = (最高 − 最低) ÷ 前一日收盤（%）；漲跌幅 = |收盤 − 前收| ÷ 前收（%）',
        },
        'today': {
            'date': raw_days[-1][0],
            'amp': cur_a_r,
            'chg': round(cur_c, 2),
            'ma20': round(ma20, 2),
            'ma60': round(ma60, 2),
            'pctAll': amp_pct_rank(amps_all, cur_a),
            'pct5y': amp_pct_rank(amps_5y, cur_a),
            'quintileAll': _quintile_index(cur_a_r, all_stats['reversion']['cuts']),
            'quintile5y': _quintile_index(cur_a_r, y5_stats['reversion']['cuts']),
        },
        'all': all_stats,
        'y5': y5_stats,
        'days': [[d, round(a, 2), round(c, 2)] for d, a, c in raw_days],
    }


def main():
    try:
        rows = load_taiex()
    except Exception as e:                                    # noqa: BLE001
        log(u'⚠ 加權指數日線抓不到（%s），nextday.json 與 amp.json 保留前一版' % str(e)[:80])
        return 0
    doc = build(rows, holidays(), iv=load_iv(), chips=load_chips())
    with io.open(OUT, 'w', encoding='utf-8') as fh:
        fh.write(json.dumps(doc, ensure_ascii=False, separators=(',', ':')))
    m = doc['meta']
    b99 = next(b for b in doc['bands'] if b['p'] == 0.99)
    log(u'%s：%s 收 %.2f → 下一個交易日 %s（%s，日波動 %.2f%%＝EWMA 與隱含取大）；99%% 最高 %+.2f%%、最低 %+.2f%%；'
        u'樣本外 99%% 突破 上 %.2f%%／下 %.2f%%；狀態調整 上 ×%.2f 下 ×%.2f'
        % (OUT, m['date'], m['close'], m['next'], m['regime'], m['sigma'] * 100, b99['up'] * 100, b99['dn'] * 100,
           doc['check'][2]['up'] * 100, doc['check'][2]['dn'] * 100, doc['state']['fu'], doc['state']['fd']))
    amp_doc = build_amp(rows)
    with io.open(AMP_OUT, 'w', encoding='utf-8') as fh:
        fh.write(json.dumps(amp_doc, ensure_ascii=False, separators=(',', ':')))
    at = amp_doc['today']
    ar = amp_doc['all']['reversion']
    log(u'%s：%s 振幅 %.2f%%（PR %.1f，20日均 %.2f%%，長期均 %.2f%%）；全期 %d 天對數 AR(1)=%s、半衰期 %s 天'
        % (AMP_OUT, at['date'], at['amp'], at['pctAll'] or 0.0, at['ma20'], amp_doc['all']['mean'],
           amp_doc['meta']['days'], ar['ar1'], ar['halfLife']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
