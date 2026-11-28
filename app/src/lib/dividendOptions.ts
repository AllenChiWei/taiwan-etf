/* 配息試算的「加入持股」搜尋選單項目與已持有提示文字。
 *
 * 純函式，不依賴 React，供 DividendPlanner 與 tests/dividendOptions.test.ts 共用。
 *
 * 不再排除已持有的代號：使用者可以把同一檔加到另一個帳戶，或在同帳戶加碼
 * （lib/accounts.ts 的 addHolding 會依 entryKey 合併同帳戶股數、不同帳戶另成一筆），
 * 改在提示文字（hint）標註目前持有狀態。
 */

import type { AcctEntry } from './accounts.ts';
import type { CalcIndex } from './backtest.ts';
import { activePayer, type EtfDividendData, type StockDividendData } from './dividend.ts';
import { parseCustomUsTicker, type UsStocksDataset } from './usStocks.ts';

/** 與 SearchableSelect 的 SelectOption 相容（lib/ 不 import 元件） */
export interface DividendOption {
  value: string;
  label: string;
  hint: string;
  group: string;
}

export interface BuildDividendOptionsInput {
  indexCodes: CalcIndex['codes'];
  entries: readonly AcctEntry[];
  /** 目前「配息進」選中的帳戶名稱 */
  acct: string;
  stockDivs: StockDividendData | null;
  newEtfs: ReadonlyMap<string, { name: string; freq: string }>;
  etfDivs: EtfDividendData | null;
  usNames: ReadonlyMap<string, string>;
  usStocks: UsStocksDataset | null;
  /** 最近 15 個月判斷近期未配息的截止日（YYYY-MM-DD）；未傳則依目前時間往前推 456 天 */
  cutoff?: string;
}

export interface BuildTailOptionInput {
  searchQuery: string;
  usNames: ReadonlyMap<string, string>;
  usStockNames: ReadonlyMap<string, string>;
  entries: readonly AcctEntry[];
  /** 目前「配息進」選中的帳戶名稱 */
  acct: string;
}

const shareFmt = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 4 });

function indexEntries(entries: readonly AcctEntry[]): Map<string, AcctEntry[]> {
  const map = new Map<string, AcctEntry[]>();
  for (const e of entries) {
    const key = `${e.m === 'us' ? 'us' : 'tw'}:${e.code}`;
    const list = map.get(key);
    if (list) list.push(e);
    else map.set(key, [e]);
  }
  return map;
}

function formatHeldNote(matched: readonly AcctEntry[] | undefined, acct: string): string {
  if (!matched || matched.length === 0) return '';

  const same = matched.filter(e => e.acct === acct);
  if (same.length > 0) {
    const shares = same.reduce((sum, e) => sum + e.shares, 0);
    return `已持有 ${shareFmt.format(shares)} 股（${acct}），加入會加到原本股數`;
  }

  const otherAccts: string[] = [];
  for (const e of matched) {
    const name = (e.acct ?? '').trim();
    if (name && !otherAccts.includes(name)) otherAccts.push(name);
  }
  return otherAccts.length > 0
    ? `其他帳戶已持有（${otherAccts.join('、')}）`
    : '其他帳戶已持有';
}

function appendHeldNote(baseHint: string, note: string): string {
  if (!note) return baseHint;
  return baseHint ? `${baseHint}・${note}` : note;
}

/**
 * 依目前選中帳戶（acct）與既有持股（entries），產生單一標的的已持有註記：
 * - 同一帳戶已持有 → 「已持有 N 股（帳戶名），加入會加到原本股數」
 * - 只在其他帳戶持有 → 「其他帳戶已持有（帳戶名）」
 * - 未持有 → ''
 */
export function heldNote(
  entries: readonly AcctEntry[],
  acct: string,
  code: string,
  isUs: boolean,
): string {
  const matched = entries.filter(e => e.code === code && (e.m === 'us') === isUs);
  return formatHeldNote(matched, acct);
}

/**
 * 建立「加入持股」下拉選單選項（台股個股、台股 ETF、新上市 ETF、美股 ETF、美股個股）。
 * 不排除已持有的代號，改於 hint 尾端加註目前持有狀態。
 */
export function buildDividendOptions(input: BuildDividendOptionsInput): DividendOption[] {
  const { indexCodes, entries, acct, stockDivs, newEtfs, etfDivs, usNames, usStocks } = input;
  const byKey = indexEntries(entries);
  const noteOf = (code: string, isUs: boolean) =>
    formatHeldNote(byKey.get(`${isUs ? 'us' : 'tw'}:${code}`), acct);

  const pick = (kind: 'etf' | 'stock', group: string): DividendOption[] => Object.keys(indexCodes)
    .filter(c => indexCodes[c].kind === kind)
    .sort()
    .map(c => {
      const base = indexCodes[c].name + ((indexCodes[c].payouts ?? 0) > 0 ? '' : '・尚未配息');
      return { value: c, label: c, group, hint: appendHeldNote(base, noteOf(c, false)) };
    });

  // 全部上市櫃個股；最近 15 個月內沒除過息的標「近期未配息」
  const cutoff = input.cutoff ?? new Date(Date.now() - 456 * 86_400_000).toISOString().slice(0, 10);
  const all: DividendOption[] = stockDivs
    ? Object.entries(stockDivs.stocks)
      .filter(([c]) => !(c in indexCodes))
      .map(([c, s]) => {
        const base = s.n + (activePayer(s, cutoff) ? '' : '・近期未配息');
        return { value: c, label: c, group: '個股', hint: appendHeldNote(base, noteOf(c, false)) };
      })
    : [];

  const fresh: DividendOption[] = [...newEtfs].map(([c, v]) => {
    const base = v.name + ((etfDivs?.dividends[c]?.length ?? 0) > 0 ? '・新上市' : '・尚未配息');
    return { value: c, label: c, group: 'ETF', hint: appendHeldNote(base, noteOf(c, false)) };
  });

  const etfs = [...pick('etf', 'ETF'), ...fresh].sort((a, b) => a.value.localeCompare(b.value));

  // 美股 ETF（us:）與美股個股（uss:）各自加前綴，跟台股代號與彼此分開（加入時再拿掉）
  const us: DividendOption[] = [...usNames].map(([c, n]) => ({
    value: `us:${c}`,
    label: c,
    hint: appendHeldNote(n, noteOf(c, true)),
    group: '美股 ETF',
  }));

  const usStockOpts: DividendOption[] = usStocks
    ? usStocks.stocks
      .filter(s => !usNames.has(s.code))
      .map(s => ({
        value: `uss:${s.code}`,
        label: s.code,
        hint: appendHeldNote(s.name, noteOf(s.code, true)),
        group: '美股個股',
      }))
    : [];

  return [...pick('stock', '個股'), ...all, ...etfs, ...us, ...usStockOpts];
}

/**
 * 清單裡沒有、但長得像美股代號（英數、可含 .／-，1～6 碼）時，於選單最末端提供直接向 FinMind 查詢。
 * 清單已有該代號時照舊不重複出現；已持有時仍保留並於提示文字加註持有狀態。
 */
export function buildDividendTailOption(input: BuildTailOptionInput): DividendOption | null {
  const { searchQuery, usNames, usStockNames, entries, acct } = input;
  const code = parseCustomUsTicker(searchQuery);
  if (!code) return null;
  if (usNames.has(code) || usStockNames.has(code)) return null;
  const base = `美股代號 ${code}（直接查詢 FinMind）`;
  return {
    value: `ussc:${code}`,
    label: code,
    hint: appendHeldNote(base, heldNote(entries, acct, code, true)),
    group: '美股個股',
  };
}
