/* 外連網址只放行 http／https（2026-12-05 資安）：爬蟲資料裡的網址萬一是 javascript: 之類，點下去會在本站執行。 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { safeUrl } from '../src/lib/format.ts';

test('一般的 https／http 網址照原樣', () => {
  for (const u of [
    'https://news.cnyes.com/news/id/5800000',
    'http://www.example.com.tw/',
    'https://mopsov.twse.com.tw/mops/web/t05st01?firstin=1&co_id=2330',
  ]) assert.equal(safeUrl(u), u);
});

test('javascript:、data:、vbscript: 一律擋掉（含大小寫、前後空白、夾 tab／換行）', () => {
  for (const u of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    '  javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///C:/Windows/win.ini',
  ]) assert.equal(safeUrl(u), undefined, JSON.stringify(u));
});

test('空值與解析不了的回 undefined；相對路徑以本站解析（https）', () => {
  assert.equal(safeUrl(''), undefined);
  assert.equal(safeUrl(null), undefined);
  assert.equal(safeUrl(undefined), undefined);
  assert.equal(safeUrl('/taiwan-etf/#/news'), '/taiwan-etf/#/news');
  assert.equal(safeUrl('//www.cnyes.com/'), '//www.cnyes.com/');
});
