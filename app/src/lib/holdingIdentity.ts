/* 台股／美股 ETF 與個股的統一身分判斷與舊資料自動修正。
 *
 * 純函式，不依賴 React、fetch 或 localStorage，供配息試算、搜尋選單、持股健檢、
 * 市值走勢與測試共用。相對匯入保留 .ts 副檔名以支援 node --test 直接執行。
 *
 * 核心不變量：
 * 1. 任何美股代號只要出現在 us_etfs.json（usNames）或 us_etf_holdings.json（usHoldings），
 *    一律視為「美股 ETF」，即使舊資料或誤選入口曾存入 k:'stock' 也必須自動清掉 k。
 * 2. 任何台股代號只要符合 00 開頭 ETF 格式（/^00\d{2,4}[A-Z]?$/）或出現在台股 ETF 清單，
 *    一律視為「台股 ETF」，且台股不應帶有美股個股標記 k:'stock'。
 */

import type { AcctEntry } from './accounts.ts';
import type { HoldingsSnapshot } from './holdingsLog.ts';
import type { UsEtfHoldingsData } from './usEtfHoldings.ts';

/** 台股掛牌 ETF 代號格式（0050、00830、009818、00988A、00679B、00631L 等） */
export const TW_ETF_CODE_RE = /^00\d{2,4}[A-Z]?$/;

/** 統一正規化持股代號（去空白並轉大寫）。 */
export function normalizeHoldingCode(code: string): string {
  return code.trim().toUpperCase();
}

/** 判斷台股代號是否為 ETF（符合 00 開頭規則或存在於已知台股 ETF 清單）。 */
export function isTwEtfCode(code: string, twEtfCodes?: ReadonlySet<string>): boolean {
  const norm = normalizeHoldingCode(code);
  if (!norm) return false;
  return Boolean(twEtfCodes?.has(norm)) || TW_ETF_CODE_RE.test(norm);
}

/** 收集所有已知美股 ETF 代號（us_etfs.json 與 us_etf_holdings.json 的聯集，統一大寫）。 */
export function collectUsEtfCodes(
  usNames?: ReadonlyMap<string, string> | null,
  usHoldings?: UsEtfHoldingsData | null,
): Set<string> {
  const out = new Set<string>();
  if (usNames) {
    for (const code of usNames.keys()) {
      const norm = normalizeHoldingCode(code);
      if (norm) out.add(norm);
    }
  }
  if (usHoldings) {
    for (const code of Object.keys(usHoldings.etfs)) {
      const norm = normalizeHoldingCode(code);
      if (norm) out.add(norm);
    }
  }
  return out;
}

/** 判斷代號是否屬於已知美股 ETF。 */
export function isKnownUsEtf(code: string, usEtfCodes: ReadonlySet<string>): boolean {
  const norm = normalizeHoldingCode(code);
  return Boolean(norm) && usEtfCodes.has(norm);
}

/**
 * 判斷一筆持股是否為「美股個股」：
 * - 必須同時為 m === 'us' 且 k === 'stock'
 * - 若代號已列於已知美股 ETF 清單（us_etfs.json ∪ us_etf_holdings.json），一律改判為美股 ETF（回傳 false）。
 */
export function resolveUsHoldingIsStock(
  entry: Pick<AcctEntry, 'code' | 'm' | 'k'>,
  usEtfCodes: ReadonlySet<string>,
): boolean {
  if (entry.m !== 'us' || entry.k !== 'stock') return false;
  return !isKnownUsEtf(entry.code, usEtfCodes);
}

/**
 * 正規化單筆持股紀錄：
 * - 代號去空白轉大寫
 * - 台股（m !== 'us'）或已知美股 ETF 一律清除誤標的 k:'stock'
 * 若完全無須修正，回傳原物件參考。
 */
export function normalizeHoldingEntry(
  entry: AcctEntry,
  usEtfCodes: ReadonlySet<string>,
): AcctEntry {
  const normCode = normalizeHoldingCode(entry.code);
  const stripK = entry.k !== undefined && (entry.m !== 'us' || isKnownUsEtf(normCode, usEtfCodes));
  if (normCode === entry.code && !stripK) return entry;
  const next: AcctEntry = { code: normCode, shares: entry.shares };
  if (entry.m === 'us') {
    next.m = 'us';
    if (entry.k === 'stock' && !stripK) next.k = 'stock';
  }
  if (entry.acct !== undefined) next.acct = entry.acct;
  return next;
}

/** 批次修正持股清單中的代號大小寫與誤標 k:'stock' 的已知美股 ETF／台股。 */
export function normalizeHoldings(
  entries: readonly AcctEntry[],
  usEtfCodes: ReadonlySet<string>,
): { entries: AcctEntry[]; changed: boolean } {
  let changed = false;
  const out = entries.map(e => {
    const next = normalizeHoldingEntry(e, usEtfCodes);
    if (next !== e) changed = true;
    return next;
  });
  return { entries: out, changed };
}

/** 批次修正持股變動紀錄（twetf.holdingsLog）各日快照裡的誤標身分，不動股數與日期。 */
export function normalizeHoldingsLog(
  log: readonly HoldingsSnapshot[],
  usEtfCodes: ReadonlySet<string>,
): { log: HoldingsSnapshot[]; changed: boolean } {
  let changed = false;
  const out = log.map(snap => {
    const res = normalizeHoldings(snap.holdings, usEtfCodes);
    if (!res.changed) return snap;
    changed = true;
    return { ...snap, holdings: res.entries };
  });
  return { log: out, changed };
}
