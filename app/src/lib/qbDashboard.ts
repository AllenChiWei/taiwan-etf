// @ts-nocheck
/* QT 策略層評價看板（本機 QB_Report\qb_dashboard.html 與網站 #/QT 共用這一份）。
 *
 * mountQbDashboard(root, data, echarts, loadWeek)：
 *   data      qb_dashboard.py 產生的主資料（設定清單、組合日損益、各策略月損益、各策略每週評價前損益…）
 *   echarts   ECharts 模組（網站：npm 打包、只在 QT 頁載入；本機：CDN 的全域 echarts）
 *   loadWeek  (設定代號) => Promise<number[][]>：該設定下各策略的每週損益（千元），點到才載入
 * 回傳 unmount()。
 *
 * 這支是從原本的單檔 HTML 搬過來的 DOM 程式，型別檢查關掉（ts-nocheck）：它不碰網站其他狀態，
 * 所有選取器都限定在 root 底下，樣式也全部包在 .qbd 裡，不會影響其他頁面。
 */

const CSS = `
.qbd { color-scheme: light; --bg:#f4f4f2; --surface:#fcfcfb; --sunken:#efeeea; --line:#e2e1dc; --line-strong:#c9c8c1;
  --ink:#0b0b0b; --ink-2:#52514e; --ink-3:#85847e; --a:#2a78d6; --b:#eb6834; --c:#4a3aa7; --up:#c9302c; --down:#1f8a3b;
  background:var(--bg); color:var(--ink); font:14px/1.5 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif;
  border-radius:14px; padding:16px; }
.qbd * { box-sizing:border-box; }
.qbd { max-width:100%; overflow-x:clip; }
.qbd h1 { font-size:20px; margin:0 0 4px; } .qbd h2 { font-size:15px; margin:0 0 2px; }
.qbd .sub { color:var(--ink-2); font-size:12.5px; } .qbd .note { color:var(--ink-3); font-size:12px; }
.qbd .card { background:var(--surface); border:1px solid var(--line); border-radius:12px; padding:14px 16px; }
.qbd .grid { display:grid; gap:12px; } .qbd .g2 { grid-template-columns:minmax(0,1fr); }
@media (min-width: 1100px) { .qbd .g2 { grid-template-columns:minmax(0,1fr) minmax(0,1fr); } }
.qbd .filters { position:sticky; top:0; z-index:5; display:flex; flex-wrap:wrap; gap:10px 18px; align-items:center;
  background:var(--surface); border:1px solid var(--line); border-radius:12px; padding:10px 14px; margin:14px 0; }
.qbd .filters label, .qbd .filters .lbl { display:flex; align-items:center; gap:6px; font-size:13px; color:var(--ink-2); }
.qbd select { font:inherit; font-size:13px; padding:4px 8px; border:1px solid var(--line-strong); border-radius:8px; background:var(--surface); color:var(--ink); max-width:100%; }
.qbd .seg { display:inline-flex; border:1px solid var(--line-strong); border-radius:8px; overflow:hidden; }
.qbd .seg button { font:inherit; font-size:13.5px; border:0; background:var(--surface); padding:6px 14px; min-height:36px; cursor:pointer; color:var(--ink-2); touch-action:manipulation; }
.qbd .seg button + button { border-left:1px solid var(--line); }
.qbd .filters label { min-width:0; max-width:100%; white-space:nowrap; } .qbd .filters select { min-width:0; flex:1 1 auto; }
@media (max-width: 640px) {
  .qbd { padding:10px; }
  .qbd .seg button { min-height:40px; padding:8px 14px; } .qbd select { min-height:40px; }
  /* 手機上篩選列有半個螢幕高，固定在上方會擋住內容 → 不固定；選單撐滿一列 */
  .qbd .filters { position:static; }
  .qbd .filters label { width:100%; } .qbd .filters select { width:100%; }
}
.qbd .seg button[aria-pressed="true"] { background:var(--ink); color:var(--surface); }
.qbd .dot { display:inline-block; width:10px; height:10px; border-radius:50%; }
.qbd .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; }
.qbd .kpi { background:var(--surface); border:1px solid var(--line); border-radius:12px; padding:10px 12px; }
.qbd .kpi .k { font-size:12px; color:var(--ink-2); }
.qbd .kpi .v { display:flex; justify-content:space-between; gap:8px; font-variant-numeric:tabular-nums; margin-top:2px; }
.qbd .kpi .v span { font-size:13px; color:var(--ink-2); } .qbd .kpi .v b { font-size:16px; color:var(--ink); }
.qbd .kpi .d { font-size:12px; margin-top:2px; font-variant-numeric:tabular-nums; }
.qbd .better { color:var(--up); } .qbd .worse { color:var(--down); } .qbd .same { color:var(--ink-3); }
.qbd .chart { width:100%; height:320px; overflow:hidden; } .qbd .chart.tall { height:820px; } .qbd .chart.short { height:180px; }
.qbd .tbl-wrap { overflow-x:auto; }
.qbd table { border-collapse:collapse; width:100%; font-size:12.5px; font-variant-numeric:tabular-nums; }
.qbd th, .qbd td { padding:5px 8px; border-bottom:1px solid var(--line); text-align:right; white-space:nowrap; }
.qbd th { color:var(--ink-2); font-weight:600; cursor:pointer; user-select:none; background:var(--surface); }
.qbd th:first-child, .qbd td:first-child { text-align:left; }
.qbd tr.sel-a td:first-child { box-shadow:inset 3px 0 0 var(--a); } .qbd tr.sel-b td:first-child { box-shadow:inset 3px 0 0 var(--b); }
.qbd tr.clickable { cursor:pointer; } .qbd tr.clickable:hover td { background:var(--sunken); }
.qbd tr.cur td { background:#fff4ec; }
.qbd ul.val-notes { margin:8px 0 12px; padding-left:20px; } .qbd ul.val-notes li { margin:4px 0; }
.qbd [data-tab="val"] .seg button { white-space:nowrap; }
.qbd table.val td:first-child, .qbd table.val th:first-child { white-space:normal; min-width:7.5em; }
.qbd table.val th:not(:first-child), .qbd table.val td:not(:first-child) { text-align:right; }
.qbd .pos { color:var(--up); } .qbd .neg { color:var(--down); }
.qbd .tag { font-size:11px; padding:1px 6px; border-radius:6px; background:var(--sunken); color:var(--ink-2); margin-left:4px; }
.qbd .verdict { border-left:4px solid var(--a); } .qbd .verdict ul { margin:6px 0 0; padding-left:18px; }
.qbd .legend-row { display:flex; gap:14px; flex-wrap:wrap; align-items:center; font-size:12.5px; color:var(--ink-2); margin:4px 0 6px; }
.qbd .mt { margin-top:12px; }
.qbd input[type=number] { font:inherit; font-size:13px; padding:4px 8px; border:1px solid var(--line-strong); border-radius:8px;
  background:var(--surface); color:var(--ink); width:9.5em; min-height:34px; }
.qbd .calc { display:grid; gap:4px 16px; grid-template-columns:minmax(0,1fr); margin-top:8px; font-size:13px; }
@media (min-width: 700px) { .qbd .calc { grid-template-columns:minmax(0,1fr) minmax(0,1fr); } }
.qbd .calc b { font-variant-numeric:tabular-nums; }
.qbd .best td { background:#fff4ec; }
.qbd table.yr td:first-child, .qbd table.yr th:first-child { position:sticky; left:0; background:var(--surface); z-index:1; }
.qbd table.yr tr.tot td { font-weight:600; border-top:2px solid var(--line-strong); }
.qbd table.yr td.gap, .qbd table.yr th.gap { border-left:2px solid var(--line-strong); }
.qbd .ov { display:grid; gap:12px; grid-template-columns:minmax(0,5fr) minmax(0,6fr); align-items:start; }
@media (max-width: 980px) { .qbd .ov { grid-template-columns:minmax(0,1fr); } }
.qbd table.kpi th, .qbd table.kpi td { padding:6px 8px; font-size:13px; }
.qbd table.kpi td b { font-size:14px; }
.qbd table.kpi .d { font-size:12px; white-space:nowrap; }
.qbd .tabs { display:flex; flex-wrap:wrap; gap:4px; margin:16px 0 10px; border-bottom:1px solid var(--line); }
.qbd .tabs button { font:inherit; font-size:14px; font-weight:600; border:0; background:none; color:var(--ink-2); padding:8px 14px;
  border-bottom:3px solid transparent; margin-bottom:-1px; cursor:pointer; min-height:40px; }
.qbd .tabs button[aria-selected="true"] { color:var(--ink); border-bottom-color:var(--b); }
.qbd .chart.mid { height:270px; } .qbd .chart.dd { height:170px; }
.qbd th.sortable { white-space:nowrap; }
.qbd .dinl { display:none; }
@media (max-width: 640px) {
  .qbd .tabs { flex-wrap:nowrap; overflow-x:auto; -webkit-overflow-scrolling:touch; }
  .qbd .tabs button { flex:0 0 auto; padding:8px 12px; }
  .qbd table.kpi .dcol { display:none; }
  .qbd .dinl { display:block; font-size:11px; font-weight:400; white-space:nowrap; }
  .qbd table.kpi th, .qbd table.kpi td { padding:5px 6px; font-size:12.5px; }
}
`;

const HTML = `
<h1 data-id="title">QT 策略層評價看板</h1>
<div class="sub" data-id="meta"></div>
<div class="note" data-id="srcNote">資料：Export\\*.csv（每個策略拆成多方 _L、空方 _S；<b>Activate\\ 未使用</b>，避免事後挑選的偏差）。
  所有分數只用「前一天收盤以前」的資料。「QT 序位」「QT 分多空」照 QT 規則逐日模擬（名次、名額、部位歸零才出、取整）；
  沒有計入 QT 專案層的動能配置上限。</div>
<div class="filters">
  <label><span class="dot" style="background:var(--a)"></span>A<select data-id="selA"></select></label>
  <label><span class="dot" style="background:var(--b)"></span>B<select data-id="selB"></select></label>
  <label><span class="dot" style="background:var(--c)"></span>C＝B＋<select data-id="selC"></select></label>
  <div class="lbl">期間 <span class="seg" data-id="segPeriod"></span></div>
  <div class="lbl">部位大小 <span class="seg" data-id="segScale"></span></div>
</div>
<div class="ov">
  <div class="card">
    <h2>重點指標（A → B → C）</h2>
    <div class="tbl-wrap"><table class="kpi" data-id="tKpi"></table></div>
    <div class="note mt" data-id="kpiNote"></div>
  </div>
  <div class="card">
    <h2>累積損益與回撤</h2><div class="note">單位：萬元；回撤＝離前高多遠，越淺越好</div>
    <div data-id="cEquity" class="chart mid"></div>
    <div data-id="cDD" class="chart dd"></div>
  </div>
</div>
<div class="tabs" role="tablist" data-id="tabs"></div>

<div data-tab="year">
  <div class="grid g2">
    <div class="card"><h2>各年度損益</h2><div class="note">單位：萬元</div><div data-id="cYear" class="chart"></div></div>
    <div class="card"><h2>近 24 個月 每月損益</h2><div class="note">單位：萬元</div><div data-id="cMonth" class="chart"></div></div>
  </div>
  <div class="card mt">
    <h2>每年績效（評價前 → A → B → C）</h2>
    <div class="note">整個策略組合每一年的淨利與當年最大回撤（萬元）。評價前＝每個策略固定 1 倍。紅＝賺、綠＝賠；差額欄紅字代表比較好。部位大小跟著上方「原始／同曝險」。</div>
    <div class="tbl-wrap"><table class="yr" data-id="tYearTot"></table></div>
    <h2 class="mt">每個策略每年損益</h2>
    <div class="legend-row"><span>顯示 <span class="seg" data-id="segYMode"></span></span><span>單位：萬元；點策略名稱看績效曲線</span></div>
    <div class="tbl-wrap"><table class="yr" data-id="tStratYear"></table></div>
    <h2 class="mt">每個策略每月損益</h2>
    <div class="legend-row"><label>年度 <select data-id="selMYear"></select></label><span>顯示方式同上（評價前／B 評價後／B − 評價前）</span></div>
    <div class="tbl-wrap"><table class="yr" data-id="tStratMonth"></table></div>
    <div class="note">策略加總與上方組合數字可能差幾萬：QT 序位設定的組合損益含取整後的實際口數，策略明細用「動能倍數 × 原始損益」估算。</div>
  </div>
</div>

<div data-tab="side" hidden>
  <div class="card">
    <h2>多單與空單：A → B → C</h2>
    <div class="note" data-id="sideNote"></div>
    <div class="tbl-wrap mt"><table class="kpi" data-id="tSideKpi"></table></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><h2>多方 累積損益</h2><div class="note">單位：萬元</div><div data-id="cSideL" class="chart"></div></div>
    <div class="card"><h2>空方 累積損益</h2><div class="note">單位：萬元</div><div data-id="cSideS" class="chart"></div></div>
  </div>
  <div class="card mt">
    <h2>每年損益：多方 vs 空方</h2>
    <div class="note">單位：萬元。紅＝賺、綠＝賠；年度最大回撤是該年內的多方（或空方）損益曲線回撤。</div>
    <div class="tbl-wrap"><table class="yr" data-id="tSideYear"></table></div>
  </div>
</div>

<div data-tab="lev" hidden>
  <div class="card">
    <h2>總帳戶自動槓桿（Level-2）：套在目前的 B 上</h2>
    <div class="note" data-id="levNote"></div>
    <div class="tbl-wrap mt"><table data-id="tLev"></table></div>
    <div class="note mt">目前 C 的槓桿倍數（0＝停止下單）</div>
    <div data-id="cLevL" class="chart short"></div>
  </div>
  <div class="card mt" data-id="lev7Card" hidden>
    <h2>第四輪：三個策略池都穩健的自動槓桿？（原本／合併／盲測）</h2>
    <div class="note" data-id="lev7Note"></div>
    <ul class="note val-notes" data-id="lev7Notes"></ul>
    <div class="legend-row"><span>點欄位名稱排序</span></div>
    <div class="tbl-wrap"><table class="val" data-id="tLev7"></table></div>
    <div class="note mt"><b>三池、前後半六段全部改善的參數</b>（改善＝淨利/回撤 相對 B；括號為前半／後半）</div>
    <div class="tbl-wrap"><table class="val" data-id="tLev7Top"></table></div>
  </div>
  <div class="card mt" data-id="levResCard" hidden>
    <h2>研究結論：哪一類自動槓桿在兩種 QT 都有效</h2>
    <div class="note" data-id="levResNote"></div>
    <div class="legend-row"><span>篩選 <span class="seg" data-id="segLevRes"></span></span><span>點欄位名稱排序</span></div>
    <div class="tbl-wrap"><table data-id="tLevRes"></table></div>
    <ul class="note mt" data-id="levResDefs" style="padding-left:18px;margin:6px 0 0"></ul>
  </div>
  <div class="card mt" data-id="cmpCard" hidden>
    <h2>複利方式比較（進階篇[2][3][4]、QT「實際操作資金步進調整」）</h2>
    <div class="note" data-id="cmpNote"></div>
    <div class="legend-row"><span>情境 <span class="seg" data-id="segCmpScen"></span></span><span>對象 <span class="seg" data-id="segCmpSet"></span></span></div>
    <div class="tbl-wrap"><table data-id="tCmp"></table></div>
    <div class="note mt">權益（起始本金＝1，對數刻度）</div>
    <div data-id="cCmp" class="chart"></div>
  </div>
</div>

<div data-tab="strat" hidden>
  <div class="card" data-id="stratCard">
    <h2>單一策略績效曲線（評價前 vs 評價後）</h2>
    <div class="legend-row">
      <label>策略 <select data-id="selStrat"></select></label>
      <span>在下方「每個策略的貢獻」表格、或熱圖左邊的策略名稱點一下也可以切換</span>
    </div>
    <div class="note" data-id="stratNote"></div>
    <div data-id="cStrat" class="chart"></div>
    <div class="note">B 的動能倍數（每月平均；0＝關閉，沒在 QT 訊號列表裡）</div>
    <div data-id="cStratW" class="chart short"></div>
  </div>
  <div class="card mt">
    <h2>每個策略的貢獻（所選期間）</h2>
    <div class="note">評價前＝固定 1 倍；A、B＝套用該設定後的貢獻。開啟比例＝B 在期間內有給倍數的月份比例。點欄位名稱排序；<b>點列看該策略的績效曲線</b>。</div>
    <div class="tbl-wrap"><table data-id="tStrat"></table></div>
  </div>
  <div class="card mt">
    <h2>B 的策略開關時間軸</h2>
    <div class="note">每格＝該策略該月的平均動能倍數（0＝關閉；空白＝策略還沒開始）。游標移上去看該月評價前／評價後損益；點左邊策略名稱看曲線。</div>
    <div data-id="cOnOff" class="chart tall"></div>
  </div>
  <div class="card mt">
    <h2>每個策略每月損益（近 24 個月）</h2>
    <div class="legend-row"><span>顯示 <span class="seg" data-id="segHeat"></span></span><span>紅＝賺、綠＝賠（台股慣例），顏色越深金額越大</span></div>
    <div data-id="cHeat" class="chart tall"></div>
  </div>
</div>

<div data-tab="cfg" hidden>
  <div class="card verdict" data-id="verdict"></div>
  <div class="card mt">
    <h2>QT 序位 × Sortino 回溯期（所選期間）</h2>
    <div class="note">每格：Sharpe ／ 淨利÷回撤 ／ 虧損月比例。紅字＝比評價前好、綠字＝比評價前差（台股慣例）。點格子設為 B。
      「門檻」＝最小動能門檻（分數 &gt; 0 才做）；「前 N」＝單一分類，策略有部位、名次 ≤ N、列表有空位就進入，部位歸零才移出。</div>
    <div class="tbl-wrap"><table data-id="tMatrix"></table></div>
    <h2 class="mt">QT 分多空（多方、空方兩個策略分類，各自序位）</h2>
    <div class="note">_L 策略放「多方」分類、_S 放「空方」分類，各自設序位 N（QT 已支援，不用改程式）。</div>
    <div class="tbl-wrap"><table data-id="tMatrixLS"></table></div>
    <h2 class="mt">QT 分多空：多方、空方不同序位</h2>
    <div class="note">空方策略比較少、績效也較差 → 空方序位設小一點，讓排序篩選對空方也有作用（QT 每個分類可各設序位）。第二列另外加「空方最小動能 0.75」（空方策略動能低於 0.75 不進列表）。點格子設為 B，C 會跟著用這個 B 重算。</div>
    <div class="tbl-wrap"><table data-id="tMatrixLSA"></table></div>
    <h2 class="mt">QT 分多空：序位依策略池比例</h2>
    <div class="note">各策略池的多空策略數不同，序位改用比例：多方序位＝多方策略數 × 比例（四捨五入），空方同理；括號是本池實際序位。第二列另外加空方最小動能 0.75。點格子設為 B。</div>
    <div class="tbl-wrap"><table data-id="tMatrixLSP"></table></div>
  </div>
  <div class="card mt">
    <h2>所有設定比較</h2>
    <div class="note">點欄位名稱排序；點列可設為 B。「同曝險」＝把平均在場倍數調成與評價前相同後的淨利與回撤（淨利才可比；Sharpe、淨利/回撤不受部位大小影響）。</div>
    <div class="tbl-wrap"><table data-id="tCfg"></table></div>
  </div>
</div>

<div data-tab="val" hidden>
  <div class="card">
    <h2>盲測驗證：真實池找到的設定，換一池策略還成立嗎？</h2>
    <div class="note" data-id="valMeta"></div>
    <ul class="note val-notes" data-id="valNotes"></ul>
    <div class="tbl-wrap"><table data-id="tValConcl"></table></div>
  </div>
  <div class="card mt">
    <h2>各項設定在三個策略池的表現</h2>
    <div class="note">每一池各自最好的值用紅色粗體標出。「3 年勝率」＝每季起算一個 3 年視窗，勝過對照組的比例（① 對前一步，其餘對 A 評價前）。</div>
    <div class="note">指標：全期／前半／後半＝淨利÷最大回撤；勝率＝3 年視窗勝率。</div>
    <div class="legend-row"><span><span class="seg" data-id="segValM"></span></span></div>
    <div data-id="valSecs"></div>
  </div>
  <div class="card mt">
    <h2>複利方式（三池對照）</h2>
    <div class="note">本金 2,800 萬；起始規模讓「不複利」全期最大回撤＝本金 20%；容量上限統一為起始規模 3 倍（與「自動槓桿」分頁的 30 口上限不同）。每一池最好的值用紅色粗體。</div>
    <div class="legend-row"><span><span class="seg" data-id="segValCS"></span></span></div>
    <div class="legend-row"><span><span class="seg" data-id="segValCM"></span></span></div>
    <div class="tbl-wrap"><table data-id="tValComp"></table></div>
  </div>
</div>

<div data-tab="blend" hidden>
  <div class="card" data-id="blendCard">
    <h2>v18 ＋ QT 組合（資金層級）</h2>
    <div class="note" data-id="blendNote"></div>
    <div class="legend-row"><span>QT 用 <span class="seg" data-id="segBlend"></span></span></div>
    <div class="tbl-wrap"><table data-id="tBlend"></table></div>
    <div class="note mt">組合權益（對數刻度，起點 = 1）</div>
    <div data-id="cBlend" class="chart"></div>
    <h2 class="mt">資金配置計算器</h2>
    <div class="note">依「兩邊年化波動的比例」算出 QT 專案的動能轉換率與大約口數（QT 為上面所選的設定）。</div>
    <div class="legend-row">
      <span>v18 資金 <input type="number" data-id="inV18" value="10000000" step="1000000"></span>
      <span>QT 專案資金 <input type="number" data-id="inQB" value="10000000" step="1000000"></span>
      <span>v18 佔波動 <select data-id="inW"><option value="0.8">80%</option><option value="0.7">70%</option>
        <option value="0.6">60%</option><option value="0.5" selected>50%</option><option value="0.4">40%</option></select></span>
    </div>
    <div class="calc" data-id="calcOut"></div>
  </div>
</div>

<div data-tab="qt" hidden>
  <div class="card">
    <h2>QT 引擎重播：B 的資金方式 × C 的槓桿（參考用，不是定案）</h2>
    <div class="note" data-id="qtMeta"></div>
    <ul class="note val-notes" data-id="qtNotes"></ul>
    <div class="legend-row"><span>帳戶 <span class="seg" data-id="segQtAcct"></span></span></div>
    <div class="note">顏色＝和 ★ 實盤定案（B 轉換率 1.5，QT 2026.10.14.1）比較（紅＝較好、綠＝較差）。<b>判斷好壞看「年化÷回撤%（MAR）」，再看後半 MAR 是否也較好</b>（實盤會經歷的是部位已經長大的後段）；金額型的淨利÷回撤對複利不公平，只當參考。勾選的列會畫在下方權益圖。</div>
    <div class="tbl-wrap"><table class="val" data-id="tQt"></table></div>
    <div class="note mt">權益（對數刻度，起點＝本金 1 倍）</div>
    <div data-id="cQt" class="chart"></div>
  </div>
</div>
`;

export function mountQbDashboard(root, D, echarts, loadWeek, loadBlend, opts = {}) {
  const style = document.createElement('style');
  style.textContent = CSS;
  root.classList.add('qbd');
  root.innerHTML = HTML;
  root.prepend(style);
  const $ = id => root.querySelector(`[data-id="${id}"]`);
  // 同一份看板也給 Activate 版（#/QTA）用：標題與資料說明可以換
  if (opts.title) $('title').textContent = opts.title;
  if (opts.note) $('srcNote').innerHTML = opts.note;
  const cfgByKey = Object.fromEntries(D.configs.map(c => [c.key, c]));
  const KIND = { baseline: '評價前', x1: 'X1 設定', qb: 'QT 設定', theory: '理論（QT 未支援）' };
  const C = { a: '#2a78d6', b: '#eb6834', c: '#4a3aa7', up: '#c9302c', down: '#1f8a3b', ink2: '#52514e', ink3: '#85847e',
              line: '#e2e1dc', surface: '#fcfcfb', before: '#85847e' };
  const fmtW = v => v == null || !isFinite(v) ? '—' : (Math.round(v / 1e4) || 0).toLocaleString('zh-TW');   // || 0：不顯示「-0」
  // 2026-12-05 資安：資料裡的純文字欄位（設定名稱、說明、策略名、代號、池名）塞進 innerHTML 前先跳脫。
  // 研究腳本寫的說明（notes、note）本來就帶 <b> 等標記，那些照舊當 HTML，不要套這個。
  const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const fmt2 = v => v == null || !isFinite(v) ? '—' : v.toFixed(2);
  const fmt1 = v => v == null || !isFinite(v) ? '—' : v.toFixed(1);
  const pct0 = v => v == null || !isFinite(v) ? '—' : (v * 100).toFixed(0) + '%';
  const pct1 = v => v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1) + '%';
  // 預設 B：使用者定案的設定（10/05：分多空各序位 15、Sortino 250），沒有就退回其他
  const defB = ['LS15_250', 'LS10_500', 'GATE15_250'].find(k => cfgByKey[k]) ?? D.configs[1].key;
  const state = { a: 'EQ', b: defB, period: '全期', scaled: false, heat: 'before', strat: 0, ymode: 'b', c: 'scaleC', tab: 'year', myear: D.months[D.months.length - 1].slice(0, 4) };
  const PERIODS = ['全期', '近5年', '近2年', '近1年'];
  const weekCache = {};
  // w_<設定>：舊格式＝各策略每週損益陣列；新格式（10/05）＝{ w: 每週陣列, dL: 多方每日損益, dS: 空方每日損益 }
  const getWeek = key => (weekCache[key] ||= Promise.resolve(loadWeek(key)).then(x => (Array.isArray(x) ? { w: x } : x)));

  $('meta').textContent = `評估期 ${D.range[0]} ～ ${D.range[1]}（${D.warmup_start} 起的前 500 個交易日當暖機）　·　策略 ${D.strategies.length} 個（多空分拆）　·　產生於 ${D.generated}`;

  for (const id of ['selA', 'selB']) {
    const sel = $(id);
    const groups = {};
    for (const c of D.configs) {
      const g = c.key.startsWith('GATE') ? 'QT 序位（單一分類）' : c.key.startsWith('LSA') ? 'QT 分多空（多空不同序位）' : c.key.startsWith('LSM') ? 'QT 分多空＋空方最小動能 0.75' : c.key.startsWith('LSPM') ? 'QT 分多空（依比例）＋空方最小動能 0.75' : c.key.startsWith('LSP') ? 'QT 分多空（序位依策略池比例）' : c.key.startsWith('LS') ? 'QT 分多空序位'
        : c.key.startsWith('CUT') ? 'QT 最小動能門檻' : KIND[c.kind];
      if (!groups[g]) { groups[g] = document.createElement('optgroup'); groups[g].label = g; sel.appendChild(groups[g]); }
      groups[g].appendChild(new Option(c.name, c.key));
    }
  }
  const TABS = [['year', '年度／月度'], ['side', '多空'], ['lev', '自動槓桿'], ['strat', '策略明細'], ['cfg', '設定比較'], ['val', '盲測驗證'], ['blend', 'v18＋QT'], ['qt', 'QT 重播']];
  function showTab(t) {
    state.tab = t;
    root.querySelectorAll('[data-tab]').forEach(el => { el.hidden = el.dataset.tab !== t; });
    $('tabs').querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === t)));
    requestAnimationFrame(() => Object.values(charts).forEach(c => c.resize()));   // 隱藏時建立的圖要重算大小
    saveState?.();
  }
  for (const [t, label] of TABS) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.t = t; b.textContent = label; b.setAttribute('role', 'tab');
    if (t === 'blend' || t === 'val' || t === 'qt') b.hidden = true;
    b.onclick = () => showTab(t);
    $('tabs').appendChild(b);
  }
  $('selA').onchange = e => { state.a = e.target.value; render(); };
  $('selB').onchange = e => { state.b = e.target.value; render(); };
  D.strategies.forEach((s, j) => $('selStrat').add(new Option(s, String(j))));
  $('selStrat').onchange = e => { state.strat = +e.target.value; renderStrat(); };

  function seg(el, opts, getv, setv) {
    el.innerHTML = '';
    for (const [v, label] of opts) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.setAttribute('aria-pressed', String(getv() === v));
      b.onclick = () => {
        if (getv() === v) return;
        setv(v);
        el.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        requestAnimationFrame(() => setTimeout(render, 0));   // 先讓按下的狀態畫出來
      };
      el.appendChild(b);
    }
  }
  function periodStart(p) {
    const y = { '近5年': 5, '近2年': 2, '近1年': 1 }[p];
    if (!y) return D.range[0];
    const d = new Date(D.range[1]); d.setFullYear(d.getFullYear() - y);
    return d.toISOString().slice(0, 10);
  }
  function idxRange() {
    const s = periodStart(state.period);
    let i0 = D.dates.findIndex(d => d >= s); if (i0 < 0) i0 = 0;
    return [i0, D.dates.length];
  }
  function series(key) {
    const k = state.scaled ? cfgByKey[key].scale : 1;
    const [i0, i1] = idxRange();
    return D.daily[key].slice(i0, i1).map(v => v * k);
  }
  function metrics(x, dates) {
    let eq = 0, peak = 0, mdd = 0, s = 0, s2 = 0;
    const cum = [], dd = [];
    for (const v of x) { eq += v; peak = Math.max(peak, eq); mdd = Math.max(mdd, peak - eq); cum.push(eq); dd.push(eq - peak); s += v; s2 += v * v; }
    const n = x.length, mean = s / n, sd = Math.sqrt(Math.max(0, (s2 - n * mean * mean) / (n - 1)));
    const mon = new Map();
    x.forEach((v, i) => { const m = dates[i].slice(0, 7); mon.set(m, (mon.get(m) || 0) + v); });
    const mv = [...mon.values()].filter(v => v !== 0);
    return { net: eq, mdd, nd: mdd > 0 ? eq / mdd : null, sharpe: sd > 0 ? mean / sd * Math.sqrt(252) : null,
             loseM: mv.length ? mv.filter(v => v < 0).length / mv.length : null,
             worstM: mv.length ? Math.min(...mv) : null, cum, dd, mon, ...acctMetrics(x, dates) };
  }
  // 2026-10-14：帳戶層指標（本金 2,800 萬、規模 K 0.05，權益＝本金＋K×累計損益）。評估複利要看這些：
  // 金額型的淨利÷回撤、Sharpe 會因為後期部位變大而必然變差，回撤%／年化／年化÷回撤%／報酬率 Sharpe 才公平
  function acctMetrics(x, dates, k = 0.05, c0 = 28e6) {
    let eq = c0, peak = c0, mddPct = 0, s = 0, s2 = 0, n = 0;
    for (const v of x) {
      const r = eq > 0 ? k * v / eq : 0;
      eq += k * v; peak = Math.max(peak, eq);
      mddPct = Math.max(mddPct, peak > 0 ? (peak - eq) / peak : 0);
      s += r; s2 += r * r; n++;
    }
    const yrs = dates.length > 1 ? (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / (365.25 * 864e5) : 0;
    const cagr = yrs > 0 && eq > 0 ? Math.pow(eq / c0, 1 / yrs) - 1 : null;
    const mean = n ? s / n : 0, sd = n > 1 ? Math.sqrt(Math.max(0, (s2 - n * mean * mean) / (n - 1))) : 0;
    return { cagr, mddPct, mar: cagr != null && mddPct > 0 ? cagr / mddPct : null, sharpeR: sd > 0 ? mean / sd * Math.sqrt(252) : null };
  }
  // ── C＝B 再套用總帳戶自動槓桿（Level-2）。全部在瀏覽器即時算，所以任何 B 都能套任何方法。──
  // 參考帳戶＝B 的權益（槓桿 1 倍）；回撤門檻以「參考帳戶至今的年化波動」為單位（0.25 ≈ 年化波動 20% 時的 5%）；
  // 每天只用前一天收盤以前的資料。「慢速恢復海龜」＝ MultiCharts 指標 @QB_Level2_Turtle 預設（2026-10-05 lev3_study 選定）。
  function refWalk(x, fn) {
    const lev = new Array(x.length).fill(1);
    let eq = 0, pk = 0, s1 = 0, s2 = 0, cur = 1;
    for (let i = 0; i < x.length; i++) {
      lev[i] = cur;
      eq += x[i]; pk = Math.max(pk, eq); s1 += x[i]; s2 += x[i] * x[i];
      const n = i + 1, vol = n > 1 ? Math.sqrt(Math.max(0, (s2 - s1 * s1 / n) / (n - 1))) * Math.sqrt(252) : 0;
      cur = n >= 60 && vol > 0 ? fn({ i, eq, dd: pk - eq, ddv: (pk - eq) / vol, cur, vol }) : 1;
    }
    return lev;
  }
  const turtle = (step, cut, up = 1) => x => refWalk(x, r => {
    const tgt = Math.max(0.2, 1 - cut * Math.floor(r.ddv / step));
    return tgt < r.cur ? tgt : Math.min(tgt, r.cur + up);
  });
  const linearDD = k => x => refWalk(x, r => Math.max(0.2, 1 - k * r.ddv));
  // 拉回減碼＋上漲加碼：沒有回撤（未滿一階）時 up 倍，回撤中照海龜往下縮（lev3_study「海龜＋順勢加碼」）
  const turtleBoost = (step, cut, up) => x => refWalk(x, r => {
    const k = Math.floor(r.ddv / step);
    return k === 0 ? up : Math.max(0.2, 1 - cut * k);
  });
  const nearHigh = (near, up) => x => refWalk(x, r => (r.ddv < near ? up : 1));
  const dipAdd = (step, add, cap) => x => refWalk(x, r => Math.min(cap, 1 + add * Math.floor(r.ddv / step)));
  const breaker = (off, on) => x => { let st = 1; return refWalk(x, r => (st = st ? (r.ddv >= off ? 0 : 1) : (r.ddv <= on ? 1 : 0))); };
  const cumEq = x => { let t = 0; return x.map(v => (t += v)); };
  // ── 第三輪（lev5_study.py）新增的方法 ──
  const tgtOf = (r, step, cut) => Math.max(0.2, 1 - cut * Math.floor(r.ddv / step));
  const hwmRestore = (step, cut) => x => refWalk(x, r => (r.dd <= 0 ? 1 : Math.min(r.cur, tgtOf(r, step, cut))));
  const coolDown = (step, cut, days) => x => { let hold = 0; return refWalk(x, r => {
    const t = tgtOf(r, step, cut);
    if (t < r.cur) { hold = days; return t; }
    if (hold > 0) { hold--; return r.cur; }
    return t; }); };
  const cppiRule = (fv, m) => x => refWalk(x, r => Math.min(1, Math.max(0.2, m * (fv - r.ddv) / fv)));
  function crashBrake(n, k, low, days = 5) {           // 近 n 天損益 < −k × 年化波動 × √(n/252) → low 倍、維持 days 天
    return x => { const cs = [0]; x.forEach(v => cs.push(cs[cs.length - 1] + v)); let hold = 0;
      return refWalk(x, r => { const t = r.i;
        if (t + 1 >= n && cs[t + 1] - cs[t + 1 - n] < -k * r.vol * Math.sqrt(n / 252)) hold = days;
        if (hold > 0) { hold--; return low; } return 1; }); };
  }
  const lossStreak = (n, low) => x => { let st = 0; return refWalk(x, r => { st = x[r.i] < 0 ? st + 1 : 0; return st >= n ? low : 1; }); };
  function volSpike(ns, nl, th, low) {
    return x => x.map((_, i) => (i <= nl ? 1 : (sdOf(x.slice(i - ns, i)) / sdOf(x.slice(i - nl, i)) > th ? low : 1)));
  }
  const prodLev = (f, g) => x => { const a = f(x), b = g(x); return a.map((v, i) => v * b[i]); };
  function bandRule(x, n, low, lower, mid) {           // 權益跌破下緣 → low 倍；回到中線以上恢復（只用前一天）
    const eq = cumEq(x), lev = new Array(x.length).fill(1);
    let on = true;
    for (let i = 0; i < x.length; i++) {
      lev[i] = on ? 1 : low;
      if (i < n) continue;
      const w = eq.slice(i - n, i);
      if (on && eq[i] < lower(w)) on = false;
      else if (!on && eq[i] > mid(w)) on = true;
    }
    return lev;
  }
  const meanOf = w => w.reduce((t, v) => t + v, 0) / w.length;
  const sdOf = w => { const m = meanOf(w); return Math.sqrt(w.reduce((t, v) => t + (v - m) ** 2, 0) / (w.length - 1)); };
  const chan = (n, low) => x => bandRule(x, n, low, w => Math.min(...w), w => (Math.min(...w) + Math.max(...w)) / 2);
  const boll = (n, k, low) => x => bandRule(x, n, low, w => meanOf(w) - k * sdOf(w), meanOf);
  const maRule = (n, low) => x => { const eq = cumEq(x); return x.map((_, i) => i <= n ? 1 : (eq[i - 1] < meanOf(eq.slice(i - n, i)) ? low : 1)); };
  function volTarget(n) {
    return x => { const lev = new Array(x.length).fill(1); let sum = 0, cnt = 0;
      for (let i = n + 1; i < x.length; i++) { const s = sdOf(x.slice(i - n, i)); if (!(s > 0)) continue; sum += s; cnt++; lev[i] = Math.min(1.5, Math.max(0.5, (sum / cnt) / s)); }
      return lev; };
  }
  // 2026-10-13：定案集成（與 QT 內建、research lev7_robust.ensemble 同算法）：波動目標用「n 日標準差的歷史中位數 ÷ 今天的 n 日標準差」
  function volTargetMed(n, lo = 0.5, hi = 1.5) {
    return x => {
      const T = x.length, raw = new Array(T).fill(1), hist = [];
      let c1 = 0, c2 = 0;
      for (let t = 0; t < T; t++) {
        c1 += x[t]; c2 += x[t] * x[t];
        const cnt = t + 1, cv = cnt > 1 ? Math.sqrt(Math.max(0, (c2 - c1 * c1 / cnt) / (cnt - 1))) : 0;
        if (t < n - 1) continue;
        const s = sdOf(x.slice(t - n + 1, t + 1));
        let lo2 = 0, hi2 = hist.length;
        while (lo2 < hi2) { const m = (lo2 + hi2) >> 1; if (hist[m] < s) lo2 = m + 1; else hi2 = m; }
        hist.splice(lo2, 0, s);
        // 同 pandas expanding(min_periods=n).median()：累積滿 n 個標準差才有中位數
        if (hist.length < n || !(cnt >= 60 && cv > 0)) continue;
        const L = hist.length, med = L % 2 ? hist[(L - 1) >> 1] : (hist[L / 2 - 1] + hist[L / 2]) / 2;
        raw[t] = s > 0 ? Math.min(hi, Math.max(lo, med / s)) : (med > 0 ? hi : 1);
      }
      return [1, ...raw.slice(0, T - 1)];
    };
  }
  const ensemble = (...fs) => x => { const ls = fs.map(f => f(x)); return x.map((_, i) => ls.reduce((t, l) => t + l[i], 0) / ls.length); };
  // 2026-10-13：帳戶回撤熔斷（5%→0.5、10%→0.25、15%→出場凍結 7 天），依實際帳戶權益（本金 2,800 萬、K 0.05≈30 口小台），同 qb_breaker_test／QT 內建
  function breakerMult(x, base, k = 0.05, c0 = 28e6) {
    const out = new Array(x.length).fill(1);
    let mult = 1, eq = c0, peak = c0, freeze = 0;
    for (let t = 0; t < x.length; t++) {
      out[t] = mult;
      eq += k * base[t] * mult * x[t];
      peak = Math.max(peak, eq);
      const dd = (peak - eq) / peak;
      if (freeze > 0) { freeze--; mult = freeze > 0 ? 0 : 0.25; continue; }
      if (dd >= 0.15) { mult = 0; freeze = 7; continue; }
      mult = dd >= 0.10 ? 0.25 : dd >= 0.05 ? 0.5 : 1;
    }
    return out;
  }
  // 2026-10-14 定版「穩定放大部位」：複利倍數（C 權益 ÷ 本金，變動超過 10% 才換）× 熔斷（8%→0.5、12%→0.25、不出場、回升緩衝 3%）
  // 依實際帳戶權益（本金 2,800 萬、K 0.05）；同 research/final_lev.scale_mult。網站沒有每日口數，290 口容量上限無法模擬
  function scaleMult(x, base, k = 0.05, c0 = 28e6, band = 0.10, hyst = 0.03) {
    const out = new Array(x.length).fill(1);
    let comp = 1, brk = 1, eq = c0, peak = c0;
    for (let t = 0; t < x.length; t++) {
      out[t] = comp * brk;
      eq += k * base[t] * comp * brk * x[t];
      peak = Math.max(peak, eq);
      const dd = (peak - eq) / peak;
      let raw = dd >= 0.12 ? 0.25 : dd >= 0.08 ? 0.5 : 1;
      if (raw > brk && ((brk === 0.5 && dd > 0.08 - hyst) || (brk === 0.25 && dd > 0.12 - hyst))) raw = brk;
      brk = raw;
      const tgt = Math.max(0, eq / c0);
      if (Math.abs(tgt - comp) > band * comp) comp = tgt;
    }
    return out;
  }
  const ensFinal = ensemble(turtle(0.15, 0.25, 0.03), volTargetMed(40), crashBrake(3, 2.5, 0.5));
  // 2026-10-13：多空分邊的 C（需要 base.json 的 sides：同一個 B 只有多方／只有空方的每日損益）
  // 空方績效開關：到前一天收盤為止的近 n 天損益 < 0 → 這一側只做 g 倍（同 research/qb_side_split.py）
  const sideGate = (x, g = 0.25, n = 250) => {
    const cs = [0]; x.forEach((v, i) => cs.push(cs[i] + v));
    return x.map((_, t) => (t >= n && cs[t] - cs[Math.max(0, t - n)] < 0 ? g : 1));
  };
  const withBrk = (y, lev) => { const m = breakerMult(y, y.map(() => 1)); return { pnl: y.map((v, i) => v * m[i]), lev: lev.map((v, i) => v * m[i]) }; };
  // 有效槓桿（顯示用）：兩側依部位大小加權
  const mixLev = (xl, xs, ll, ls) => xl.map((_, i) => { const a = Math.abs(xl[i]), b = Math.abs(xs[i]); return a + b > 0 ? (a * ll[i] + b * ls[i]) / (a + b) : (ll[i] + ls[i]) / 2; });
  function splitC(xl, xs) {
    const ll = ensFinal(xl), ls = ensFinal(xs);
    return { pnl: xl.map((v, i) => v * ll[i] + xs[i] * ls[i]), lev: mixLev(xl, xs, ll, ls) };
  }
  function gateC(xl, xs) {
    const g = sideGate(xs), cg = xl.map((v, i) => v + xs[i] * g[i]), lv = ensFinal(cg);
    return { pnl: cg.map((v, i) => v * lv[i]), lev: mixLev(xl, xs, lv, lv.map((v, i) => v * g[i])) };
  }
  const LEV = [
    ['ensBrk', '原定案集成＋帳戶回撤熔斷（5%→0.5、10%→0.25、15%→出場 7 天；照實盤規模 2,800 萬／約 30 口小台，請關閉「同曝險」看）',
      x => { const base = ensFinal(x), m = breakerMult(x, base); return base.map((v, i) => v * m[i]); }],
    ['ens', '原定案｜集成（慢速恢復海龜 0.15／0.25／+0.03＋波動目標 40 日＋急跌 3 日 2.5σ，三者平均；QT 內建）', ensFinal],
    ['off', '關閉（C＝B）', x => x.map(() => 1)],
    ['gateSlowBrk', '空方績效開關＋慢速恢復海龜 0.10＋熔斷（空方近 250 天賠錢 → 空方 0.25 倍，再合併走 C；只適用「分多空」的 B）', null, (xl, xs) => {
      const g = sideGate(xs), cg = xl.map((v, i) => v + xs[i] * g[i]), lv = turtle(0.10, 0.20, 0.03)(cg);
      return withBrk(cg.map((v, i) => v * lv[i]), mixLev(xl, xs, lv, lv.map((v, i) => v * g[i]))); }],
    ['gateBrk', '空方績效開關＋原定案集成＋熔斷（空方近 250 天賠錢 → 空方 0.25 倍，再合併走 C；只適用「分多空」的 B）', null, (xl, xs) => { const r = gateC(xl, xs); return withBrk(r.pnl, r.lev); }],
    ['gate', '空方績效開關＋原定案集成（空方近 250 天賠錢 → 空方 0.25 倍；只適用「分多空」的 B）', null, gateC],
    ['splitBrk', '多空分開走 C＋熔斷（多方、空方各自原定案集成後相加，熔斷看總帳戶；只適用「分多空」的 B）', null, (xl, xs) => { const r = splitC(xl, xs); return withBrk(r.pnl, r.lev); }],
    ['split', '多空分開走 C（多方、空方各自原定案集成後相加；只適用「分多空」的 B）', null, splitC],
    ['slow', '拉回減碼｜慢速恢復海龜（舊 MC 指標版：一階 0.20、縮 20%、每日 +0.03）', turtle(0.20, 0.20, 0.03)],
    ['slow10', '拉回減碼｜慢速恢復海龜（一階 0.10、縮 20%、每日 +0.03）', turtle(0.10, 0.20, 0.03)],
    // 2026-10-13 使用者：慢速海龜 0.10 加熔斷（熔斷照實盤規模 2,800 萬、K 0.05，請關閉「同曝險」看）
    ['scaleC', '2026-10-14 定版（研究規模 K 0.05）｜慢速海龜 0.10 × C 複利（倍數變動超過 10% 才調整）× 熔斷 8%→0.5、12%→0.25、不出場（網站沒有口數與成本、沒有 290 口上限；實盤是 B 轉換率 1.5 版，精確結果看「QT 重播」分頁；請關閉「同曝險」看）',
      x => { const base = turtle(0.10, 0.20, 0.03)(x), m = scaleMult(x, base); return base.map((v, i) => v * m[i]); }],
    ['slow10Brk', '原定案（2026-10-13）｜慢速恢復海龜（一階 0.10、縮 20%、每日 +0.03）＋帳戶回撤熔斷 5/10/15 出場（不複利；請關閉「同曝險」看）',
      x => { const base = turtle(0.10, 0.20, 0.03)(x), m = breakerMult(x, base); return base.map((v, i) => v * m[i]); }],
    ['t25', '拉回減碼｜海龜（舊版指標：一階 0.25、縮 10%、立刻恢復）', turtle(0.25, 0.10)],
    ['t10', '拉回減碼｜海龜（一階 0.10、縮 10%、立刻恢復）', turtle(0.10, 0.10)],
    ['lin', '拉回減碼｜線性（回撤越深越小，k＝1）', linearDD(1)],
    ['slowAgg', '拉回減碼｜慢速恢復海龜（積極：一階 0.15、縮 30%、每日 +0.01）', turtle(0.15, 0.30, 0.01)],
    ['hwm', '拉回減碼｜新高才恢復（一階 0.20、縮 20%）', hwmRestore(0.20, 0.20)],
    ['cool', '拉回減碼｜冷卻期（一階 0.15、縮 20%，縮完維持 20 天）', coolDown(0.15, 0.20, 20)],
    ['cppi', '拉回減碼｜CPPI（底線＝高點 −1 年化波動）', cppiRule(1.0, 1.0)],
    ['slowVs', '拉回減碼×波動突升｜慢速恢復海龜 × 10/60 日波動比 > 1.5 → 0.5', prodLev(turtle(0.20, 0.20, 0.03), volSpike(10, 60, 1.5, 0.5))],
    ['crash', '短期煞車｜急跌：近 5 日跌幅 > 2σ → 0.5 倍 5 天', crashBrake(5, 2.0, 0.5)],
    ['streak', '短期煞車｜連虧 4 天 → 0.5 倍', lossStreak(4, 0.5)],
    ['vspike', '短期煞車｜波動突升：10/60 日波動比 > 1.5 → 0.5 倍', volSpike(10, 60, 1.5, 0.5)],
    ['tb15', '拉回減碼＋上漲加碼｜海龜（一階 0.20、縮 15%）＋無回撤時 1.25 倍', turtleBoost(0.20, 0.15, 1.25)],
    ['tb10', '拉回減碼＋上漲加碼｜海龜（一階 0.20、縮 10%）＋無回撤時 1.25 倍', turtleBoost(0.20, 0.10, 1.25)],
    ['ma20', '權益曲線｜均線 20 日以下 → 0.5 倍', maRule(20, 0.5)],
    ['ma60', '權益曲線｜均線 60 日以下 → 0.5 倍', maRule(60, 0.5)],
    ['ch15', '權益曲線｜高低通道 15 日破低 → 0.5 倍', chan(15, 0.5)],
    ['ch20', '權益曲線｜高低通道 20 日破低 → 0.5 倍', chan(20, 0.5)],
    ['ch30', '權益曲線｜高低通道 30 日破低 → 0.5 倍', chan(30, 0.5)],
    ['bb20', '權益曲線｜布林 20 日 −2σ → 0.5 倍', boll(20, 2, 0.5)],
    ['bb60', '權益曲線｜布林 60 日 −2σ → 0.5 倍', boll(60, 2, 0.5)],
    ['near', '上漲加碼｜離高點 < 0.25 年化波動時 1.5 倍', nearHigh(0.25, 1.5)],
    ['dip', '拉回加碼｜每回撤 0.25 年化波動 +0.5 倍（上限 2）', dipAdd(0.25, 0.5, 2)],
    ['vol', '波動目標｜20 日（0.5～1.5 倍）', volTarget(20)],
    ['brk', '熔斷｜回撤 ≥ 0.5 年化波動停止，≤ 0.25 恢復', breaker(0.5, 0.25)],
  ];
  const levByKey = Object.fromEntries(LEV.map(([k, n, f, sf]) => [k, { name: n, f, sf }]));
  const levCache = {};
  function levOf(key, method) {                       // 全期（含暖機前的歷史）算好再切期間
    const k = state.scaled ? cfgByKey[key].scale : 1, ck = key + '|' + k + '|' + method;
    if (!levCache[ck]) {
      const e = levByKey[method], sd = D.sides && D.sides[key];
      if (e.sf && sd) levCache[ck] = e.sf(sd.L.map(v => v * k), sd.S.map(v => v * k));
      else {
        // 分邊的方法遇到沒有分邊資料的 B（單一分類、X1 等）→ 改用定案集成（加熔斷的就加熔斷）
        const f = e.f || (method.endsWith('Brk') ? levByKey.ensBrk.f : ensFinal);
        const full = D.daily[key].map(v => v * k), lv = f(full);
        levCache[ck] = { pnl: full.map((v, i) => v * lv[i]), lev: lv, fallback: !!e.sf };
      }
    }
    return levCache[ck];
  }
  function seriesC(key, method = state.c) { const [i0, i1] = idxRange(); return levOf(key, method).pnl.slice(i0, i1); }
  const narrow = () => root.clientWidth < 700;
  const cName = () => narrow() ? 'C' : 'C B＋' + levByKey[state.c].name;
  const sName = (tag, cfg) => narrow() ? tag : tag + ' ' + cfg.name;
  LEV.forEach(([k, n]) => $('selC').add(new Option(n, k)));
  $('selC').onchange = e => { state.c = e.target.value; render(); };
  const curDates = () => { const [i0, i1] = idxRange(); return D.dates.slice(i0, i1); };

  const charts = {};
  const chart = id => (charts[id] ||= echarts.init($(id), null, { renderer: 'canvas' }));
  const onResize = () => Object.values(charts).forEach(c => c.resize());
  window.addEventListener('resize', onResize);
  const axisCommon = { axisLine: { lineStyle: { color: C.line } }, axisTick: { show: false },
    axisLabel: { color: C.ink3, fontSize: 11 }, splitLine: { lineStyle: { color: C.line } } };
  // confine：提示框限制在圖內。Safari 會把隱藏中、但位置在圖外的提示框算進頁面寬度 → 點過圖之後整頁被撐寬、手機畫面縮小（10/05 實際發生）
  const tooltipCommon = { confine: true, backgroundColor: C.surface, borderColor: C.line, textStyle: { color: '#0b0b0b', fontSize: 12 } };
  const legend = { top: 0, right: 0, textStyle: { color: C.ink2, fontSize: 12 }, icon: 'circle', itemWidth: 9, itemHeight: 9 };
  const lineSeries = (name, data, color, width = 2) => ({ name, type: 'line', data, showSymbol: false, sampling: 'lttb',
    lineStyle: { width, color }, itemStyle: { color }, emphasis: { disabled: true } });
  const barS = (name, data, color) => ({ name, type: 'bar', data, barGap: '8%', barMaxWidth: 18, itemStyle: { color, borderRadius: [3, 3, 0, 0] } });
  const tl = { ...tooltipCommon, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: C.ink3 } }, valueFormatter: v => fmtW(v) + ' 萬' };
  const tb = { ...tooltipCommon, trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: v => fmtW(v) + ' 萬' };
  const yW = { type: 'value', ...axisCommon, axisLabel: { ...axisCommon.axisLabel, formatter: v => fmtW(v) } };

  function selectStrategy(j, scroll = true) {
    state.strat = j;
    $('selStrat').value = String(j);
    renderStrat();
    renderStratTableHighlight();
    if (state.tab !== 'strat') showTab('strat');
    if (scroll) $('stratCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let stratToken = 0;
  async function renderStrat() {
    const token = ++stratToken;
    const j = state.strat, s = D.strategies[j];
    const ps = periodStart(state.period);
    const wi = D.weeks.map((w, i) => [w, i]).filter(([w]) => w >= ps).map(([, i]) => i);
    $('stratNote').textContent = `${s}：載入中…`;
    let wa, wb;
    try { [wa, wb] = await Promise.all([getWeek(state.a), getWeek(state.b)]); }
    catch (e) { $('stratNote').textContent = `載入失敗：${e.message || e}`; return; }
    if (token !== stratToken) return;
    const cum = arr => { let t = 0; return wi.map(i => (t += arr[i]) * 1e3); };
    const before = cum(D.strat_week_before[j]), A = cum(wa.w[j]), B = cum(wb.w[j]);
    const last = a => a.length ? a[a.length - 1] : 0;
    const mdd = a => { let p = 0, m = 0; for (const v of a) { p = Math.max(p, v); m = Math.max(m, p - v); } return m; };
    $('stratNote').innerHTML = `${esc(s)}　·　${esc(state.period)}　·　評價前 ${fmtW(last(before))} 萬（回撤 ${fmtW(mdd(before))}）`
      + `　·　<span style="color:${C.a}">A ${fmtW(last(A))} 萬（回撤 ${fmtW(mdd(A))}）</span>`
      + `　·　<span style="color:${C.b}">B ${fmtW(last(B))} 萬（回撤 ${fmtW(mdd(B))}）</span>`
      + `　·　單位：萬元，原始部位（不做同曝險調整）`;
    const x = wi.map(i => D.weeks[i]);
    chart('cStrat').setOption({
      animation: false, grid: { left: 54, right: 14, top: 28, bottom: 52 }, tooltip: tl, legend,
      xAxis: { type: 'category', data: x, ...axisCommon, splitLine: { show: false } }, yAxis: yW,
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, borderColor: C.line }],
      series: [lineSeries('評價前（固定 1 倍）', before, C.before), lineSeries('A ' + cfgByKey[state.a].name, A, C.a),
               lineSeries('B ' + cfgByKey[state.b].name, B, C.b)],
    }, true);
    const pm0 = ps.slice(0, 7);
    const mIdx = D.months.map((m, i) => [m, i]).filter(([m]) => m >= pm0).map(([, i]) => i);
    chart('cStratW').setOption({
      animation: false, grid: { left: 54, right: 14, top: 10, bottom: 24 },
      tooltip: { ...tooltipCommon, trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: v => (+v).toFixed(2) + ' 倍' },
      xAxis: { type: 'category', data: mIdx.map(i => D.months[i]), ...axisCommon, splitLine: { show: false } },
      yAxis: { type: 'value', ...axisCommon, min: 0 },
      series: [{ type: 'bar', name: 'B 動能倍數', data: mIdx.map(i => D.strat_weight[state.b][j][i]), barMaxWidth: 8,
                 itemStyle: { color: C.b, borderRadius: [2, 2, 0, 0] } }],
    }, true);
  }

  function render() {
    seg($('segPeriod'), PERIODS.map(p => [p, p]), () => state.period, v => state.period = v);
    seg($('segScale'), [[false, '原始'], [true, '同曝險']], () => state.scaled, v => state.scaled = v);
    seg($('segHeat'), [['before', '評價前'], ['b', 'B 評價後'], ['diff', 'B − 評價前']], () => state.heat, v => state.heat = v);
    $('selA').value = state.a; $('selB').value = state.b; $('selC').value = state.c;
    const dates = curDates();
    const A = metrics(series(state.a), dates), B = metrics(series(state.b), dates), Cm = metrics(seriesC(state.b), dates);
    const ca = cfgByKey[state.a], cb = cfgByKey[state.b];
    const all = D.configs.map(c => ({ c, m: metrics(series(c.key), dates) }));
    const base = all.find(r => r.c.key === 'EQ').m;
    const beat = all.filter(r => r.c.key !== 'EQ' && r.m.sharpe > base.sharpe);
    const bestND = [...all].sort((x, y) => (y.m.nd ?? -1e9) - (x.m.nd ?? -1e9))[0];
    const bestSh = [...all].sort((x, y) => (y.m.sharpe ?? -1e9) - (x.m.sharpe ?? -1e9))[0];
    $('verdict').innerHTML = `<h2>${state.period}：評價後有沒有比較好？</h2><ul>
      <li class="note"><b>口徑：這一頁是「看板理論值」</b>（2026-11-01 統一標準的 ②）：策略每日損益 × 動能，不扣 QT 交易成本，而且假設 B 吃得到策略盤中的每一次進出（QT 實際是每天 13:45 用收盤部位整合一次）。數字會比實盤樂觀，只用來比較「選哪些策略、怎麼加權」的相對好壞；<b>實盤近似（QT 引擎、扣成本，定案用）看「QT 重播」分頁</b>，兩者不能混著比。</li>
      <li>評價前（平均分配）：淨利 ${fmtW(base.net)} 萬、最大回撤 ${fmtW(base.mdd)} 萬、淨利/回撤 ${fmt1(base.nd)}、Sharpe ${fmt2(base.sharpe)}、虧損月 ${pct0(base.loseM)}。</li>
      <li>Sharpe 贏過評價前的設定：${beat.length} 組（共 ${all.length - 1} 組）。</li>
      <li>淨利/回撤最好：<b>${esc(bestND.c.name)}</b>（${fmt1(bestND.m.nd)}）；Sharpe 最好：<b>${esc(bestSh.c.name)}</b>（${fmt2(bestSh.m.sharpe)}）。</li>
      <li class="note">提醒：設定越多、期間切得越短，排名越容易只是運氣；要看前半、後半、近期是否都成立。</li></ul>`;

    const lc = levOf(state.b, state.c).lev, [li0, li1] = idxRange(), lseg = lc.slice(li0, li1);
    $('kpiNote').innerHTML = `<span style="color:${C.a}">A</span>＝${esc(ca.name)}；<span style="color:${C.b}">B</span>＝${esc(cb.name)}（${esc(cb.desc)}）；`
      + `<span style="color:${C.c}">C</span>＝B＋${esc(levByKey[state.c].name)}${levOf(state.b, state.c).fallback ? '<b>（這個 B 不是分多空，沒有多空分邊資料，改用定案集成計算）</b>' : ''}（所選期間平均槓桿 ${(lseg.reduce((t, v) => t + v, 0) / lseg.length).toFixed(2)} 倍；`
      + `在「自動槓桿」分頁點任一方法就會換成 C）。${state.scaled ? '同曝險：部位乘上一個固定倍數，讓平均在場倍數與評價前相同（不是複利）。' : '原始部位，不調整。'}`
      + `<br>帳戶層四列以本金 2,800 萬、規模 K 0.05 計算；<b>比較複利（定版 C）要看帳戶年化、回撤%、年化÷回撤%、報酬率 Sharpe</b>，金額型的淨利÷回撤與 Sharpe 會因後期部位變大而必然變差。這一頁是看板理論值：沒有扣交易成本與口數上限、假設盤中進出都吃到；實盤規模的結果（QT 引擎、扣成本）看「QT 重播」分頁。`;
    const kp = [['淨利（萬）', A.net, B.net, Cm.net, fmtW, true], ['最大回撤（萬）', A.mdd, B.mdd, Cm.mdd, fmtW, false],
                ['淨利 / 回撤', A.nd, B.nd, Cm.nd, fmt1, true], ['Sharpe', A.sharpe, B.sharpe, Cm.sharpe, fmt2, true],
                ['虧損月比例', A.loseM, B.loseM, Cm.loseM, pct0, false], ['最差單月（萬）', A.worstM, B.worstM, Cm.worstM, fmtW, true],
                // 2026-10-14 帳戶層（本金 2,800 萬、K 0.05）：評估複利用這幾列
                ['帳戶年化', A.cagr, B.cagr, Cm.cagr, pct1, true], ['帳戶最大回撤%', A.mddPct, B.mddPct, Cm.mddPct, pct1, false],
                ['年化 ÷ 回撤%', A.mar, B.mar, Cm.mar, fmt2, true], ['Sharpe（報酬率）', A.sharpeR, B.sharpeR, Cm.sharpeR, fmt2, true]];
    const delta = (x, y, hib) => {
      const diff = (y ?? 0) - (x ?? 0);
      if (x == null || y == null || Math.abs(diff) < 1e-9) return '<td class="d same">相同</td>';
      const good = hib ? diff > 0 : diff < 0;
      const rel = x ? `${diff / Math.abs(x) * 100 >= 0 ? '+' : ''}${(diff / Math.abs(x) * 100).toFixed(1)}%` : '';
      return `<td class="d ${good ? 'better' : 'worse'}">${good ? '▲' : '▼'} ${rel}</td>`;
    };
    const inl = (x, y, hib) => delta(x, y, hib).replace(/^<td class="d ([a-z]+)">(.*)<\/td>$/, '<span class="dinl $1">$2</span>');
    $('tKpi').innerHTML = `<thead><tr><th>指標</th><th style="color:${C.a}">A</th><th style="color:${C.b}">B</th><th style="color:${C.c}">C</th>
        <th class="dcol">B 比 A</th><th class="dcol">C 比 B</th></tr></thead>
      <tbody>${kp.map(([k, a, b, c, f, hib]) => `<tr><td>${k}</td><td>${f(a)}</td><td><b>${f(b)}</b>${inl(a, b, hib)}</td><td><b>${f(c)}</b>${inl(b, c, hib)}</td>
        ${delta(a, b, hib).replace('<td class="d', '<td class="dcol d')}${delta(b, c, hib).replace('<td class="d', '<td class="dcol d')}</tr>`).join('')}</tbody>`;

    chart('cEquity').setOption({ animation: false, grid: { left: 70, right: 14, top: 28, bottom: 52 }, tooltip: tl, legend,
      xAxis: { type: 'category', data: dates, ...axisCommon, splitLine: { show: false } }, yAxis: yW,
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, borderColor: C.line }],
      series: [lineSeries(sName('A', ca), A.cum, C.a), lineSeries(sName('B', cb), B.cum, C.b), lineSeries(cName(), Cm.cum, C.c)] }, true);
    chart('cDD').setOption({ animation: false, grid: { left: 70, right: 14, top: 28, bottom: 52 }, tooltip: tl, legend,
      xAxis: { type: 'category', data: dates, ...axisCommon, splitLine: { show: false } }, yAxis: { ...yW, max: 0 },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, borderColor: C.line }],
      series: [lineSeries(sName('A', ca), A.dd, C.a), lineSeries(sName('B', cb), B.dd, C.b), lineSeries(cName(), Cm.dd, C.c)] }, true);
    const yearAgg = x => { const m = new Map(); x.forEach((v, i) => { const y = dates[i].slice(0, 4); m.set(y, (m.get(y) || 0) + v); }); return m; };
    const ya = yearAgg(series(state.a)), yb = yearAgg(series(state.b)), yc = yearAgg(seriesC(state.b)), years = [...ya.keys()];
    chart('cYear').setOption({ animation: false, grid: { left: 54, right: 14, top: 28, bottom: 28 }, tooltip: tb, legend,
      xAxis: { type: 'category', data: years, ...axisCommon, splitLine: { show: false } }, yAxis: yW,
      series: [barS(sName('A', ca), years.map(y => ya.get(y)), C.a), barS(sName('B', cb), years.map(y => yb.get(y)), C.b),
               barS(cName(), years.map(y => yc.get(y)), C.c)] }, true);
    const fullA = metrics(D.daily[state.a].map(v => v * (state.scaled ? ca.scale : 1)), D.dates).mon;
    const fullB = metrics(D.daily[state.b].map(v => v * (state.scaled ? cb.scale : 1)), D.dates).mon;
    const fullC = metrics(levOf(state.b, state.c).pnl, D.dates).mon;
    const m24 = [...fullA.keys()].slice(-24);
    chart('cMonth').setOption({ animation: false, grid: { left: 54, right: 14, top: 28, bottom: 28 }, tooltip: tb, legend,
      xAxis: { type: 'category', data: m24, ...axisCommon, splitLine: { show: false } }, yAxis: yW,
      series: [barS(sName('A', ca), m24.map(m => fullA.get(m)), C.a), barS(sName('B', cb), m24.map(m => fullB.get(m)), C.b),
               barS(cName(), m24.map(m => fullC.get(m)), C.c)] }, true);

    renderMatrix(all, base);
    renderCfgTable(all, base);

    const pm0 = periodStart(state.period).slice(0, 7);
    const mIdx = D.months.map((m, i) => [m, i]).filter(([m]) => m >= pm0).map(([, i]) => i);
    const S = D.strategies, wB = D.strat_weight[state.b], pB = D.strat_month[state.b], p0 = D.strat_month_before;
    const onData = [];
    S.forEach((s, j) => mIdx.forEach((mi, k) => {
      if (p0[j].slice(0, mi + 1).some(v => v !== 0) || wB[j][mi] > 0) onData.push([k, j, wB[j][mi]]);
    }));
    const yCat = { type: 'category', data: S, ...axisCommon, inverse: true, triggerEvent: true,
                   axisLabel: { ...axisCommon.axisLabel, fontSize: 11, interval: 0 } };
    const heatGrid = { left: 150, right: 20, top: 8, bottom: 70 };
    chart('cOnOff').setOption({ animation: false, grid: heatGrid,
      tooltip: { ...tooltipCommon, formatter: p => p.componentType !== 'series' ? '' : (() => { const j = p.value[1], mi = mIdx[p.value[0]];
        return `${S[j]}　${D.months[mi]}<br>平均倍數 ${p.value[2].toFixed(2)}<br>評價前 ${fmtW(p0[j][mi])} 萬　·　B ${fmtW(pB[j][mi])} 萬`; })() },
      xAxis: { type: 'category', data: mIdx.map(i => D.months[i]), ...axisCommon, splitLine: { show: false } }, yAxis: yCat,
      visualMap: { min: 0, max: 2, calculable: false, orient: 'horizontal', left: 'center', bottom: 6, itemWidth: 12, itemHeight: 140,
        text: ['2 倍', '0（關）'], textStyle: { color: C.ink2, fontSize: 11 },
        inRange: { color: ['#efeeea', '#cde2fb', '#86b6ef', '#3987e5', '#1c5cab', '#0d366b'] } },
      series: [{ type: 'heatmap', progressive: 0, data: onData, itemStyle: { borderColor: C.surface, borderWidth: 1 } }] }, true);
    const last24 = D.months.map((m, i) => i).slice(-24);
    const src = state.heat === 'before' ? p0 : state.heat === 'b' ? pB : pB.map((r, j) => r.map((v, i) => v - p0[j][i]));
    const hd = []; let mx = 1;
    S.forEach((s, j) => last24.forEach((mi, k) => { const v = src[j][mi]; hd.push([k, j, v]); mx = Math.max(mx, Math.abs(v)); }));
    mx = Math.min(mx, [...hd].map(r => Math.abs(r[2])).sort((a, b) => a - b)[Math.floor(hd.length * 0.97)] || mx);
    chart('cHeat').setOption({ animation: false, grid: heatGrid,
      tooltip: { ...tooltipCommon, formatter: p => p.componentType !== 'series' ? '' : (() => { const j = p.value[1], mi = last24[p.value[0]];
        return `${S[j]}　${D.months[mi]}<br>評價前 ${fmtW(p0[j][mi])} 萬　·　B ${fmtW(pB[j][mi])} 萬　·　B 倍數 ${wB[j][mi].toFixed(2)}`; })() },
      xAxis: { type: 'category', data: last24.map(i => D.months[i]), ...axisCommon, splitLine: { show: false } }, yAxis: yCat,
      visualMap: { min: -mx, max: mx, calculable: false, orient: 'horizontal', left: 'center', bottom: 6, itemWidth: 12, itemHeight: 160,
        text: ['賺', '賠'], textStyle: { color: C.ink2, fontSize: 11 },
        inRange: { color: ['#0f5c27', '#1f8a3b', '#8fc79c', '#f0efec', '#f2a29f', '#c9302c', '#7f1d1a'] } },
      series: [{ type: 'heatmap', progressive: 0, data: hd, itemStyle: { borderColor: C.surface, borderWidth: 1 } }] }, true);
    for (const id of ['cOnOff', 'cHeat']) {
      chart(id).off('click');
      chart(id).on('click', p => {
        if (p.componentType === 'yAxis') selectStrategy(S.indexOf(p.value));
        else if (p.componentType === 'series') selectStrategy(p.value[1]);
      });
    }
    renderStratTable(mIdx);
    renderYearly();
    renderLev();
    renderSides();
    renderStrat();
    saveState?.();
  }

  // ── 每年／每月明細（2026-10-05 使用者要求：每個策略每年評價前後、每年整體總和、每月）──
  function renderYearly() {
    seg($('segYMode'), [['before', '評價前'], ['b', 'B 評價後'], ['diff', 'B − 評價前']], () => state.ymode, v => state.ymode = v);
    const kOf = key => state.scaled ? cfgByKey[key].scale : 1;
    const money = v => `<span class="${v > 0.5 ? 'pos' : v < -0.5 ? 'neg' : ''}">${fmtW(v)}</span>`;
    // 組合：依年度切日損益，算淨利與當年最大回撤
    const yearly = key => {
      const k = kOf(key), out = new Map();
      D.daily[key].forEach((v, i) => {
        const y = D.dates[i].slice(0, 4);
        let r = out.get(y); if (!r) out.set(y, r = { net: 0, peak: 0, mdd: 0 });
        r.net += v * k; r.peak = Math.max(r.peak, r.net); r.mdd = Math.max(r.mdd, r.peak - r.net);
      });
      return out;
    };
    const yearlyC = () => { const out = new Map(); levOf(state.b, state.c).pnl.forEach((v, i) => {
        const y = D.dates[i].slice(0, 4); let r = out.get(y); if (!r) out.set(y, r = { net: 0, peak: 0, mdd: 0 });
        r.net += v; r.peak = Math.max(r.peak, r.net); r.mdd = Math.max(r.mdd, r.peak - r.net); }); return out; };
    const e = yearly('EQ'), a = yearly(state.a), b = yearly(state.b), cc = yearlyC(), years = [...e.keys()];
    const ca = cfgByKey[state.a], cb = cfgByKey[state.b];
    const tot = (m, f) => years.reduce((t, y) => t + f(m.get(y)), 0);
    const nd = r => r.mdd > 0 ? fmt1(r.net / r.mdd) : '—';
    $('tYearTot').innerHTML = `<thead><tr><th>年度</th><th class="gap">評價前 淨利</th><th>回撤</th><th>淨利/回撤</th>
        <th class="gap" style="color:${C.a}">A 淨利</th><th>回撤</th><th class="gap" style="color:${C.b}">B 淨利</th><th>回撤</th><th>淨利/回撤</th>
        <th class="gap" style="color:${C.c}">C 淨利</th><th>回撤</th><th>淨利/回撤</th>
        <th class="gap">B − 評價前</th><th>B − A</th><th>C − B</th></tr></thead>
      <tbody>${years.map(y => { const E = e.get(y), Ar = a.get(y), Br = b.get(y), Cr = cc.get(y);
        return `<tr><td>${y}</td><td class="gap">${money(E.net)}</td><td>${fmtW(E.mdd)}</td><td>${nd(E)}</td>
          <td class="gap">${money(Ar.net)}</td><td>${fmtW(Ar.mdd)}</td><td class="gap">${money(Br.net)}</td><td>${fmtW(Br.mdd)}</td><td>${nd(Br)}</td>
          <td class="gap">${money(Cr.net)}</td><td>${fmtW(Cr.mdd)}</td><td>${nd(Cr)}</td>
          <td class="gap">${money(Br.net - E.net)}</td><td>${money(Br.net - Ar.net)}</td><td>${money(Cr.net - Br.net)}</td></tr>`; }).join('')}
      <tr class="tot"><td>合計</td><td class="gap">${money(tot(e, r => r.net))}</td><td></td><td></td>
        <td class="gap">${money(tot(a, r => r.net))}</td><td></td><td class="gap">${money(tot(b, r => r.net))}</td><td></td><td></td>
        <td class="gap">${money(tot(cc, r => r.net))}</td><td></td><td></td>
        <td class="gap">${money(tot(b, r => r.net) - tot(e, r => r.net))}</td><td>${money(tot(b, r => r.net) - tot(a, r => r.net))}</td><td>${money(tot(cc, r => r.net) - tot(b, r => r.net))}</td></tr>
      <tr><td class="note" colspan="15" style="text-align:left">A＝${esc(ca.name)}；B＝${esc(cb.name)}；C＝B＋${esc(levByKey[state.c].name)}；${years[years.length - 1]} 年只到 ${D.range[1]}；${years[0]} 年從 ${D.range[0]} 起</td></tr></tbody>`;

    // 策略 × 年／月：評價前 = strat_month_before；B = strat_month[B] × 同曝險倍數
    const kb = kOf(state.b), p0 = D.strat_month_before, pb = D.strat_month[state.b], S = D.strategies;
    const val = (j, mi) => state.ymode === 'before' ? p0[j][mi] : state.ymode === 'b' ? pb[j][mi] * kb : pb[j][mi] * kb - p0[j][mi];
    const yIdx = {};
    D.months.forEach((m, i) => (yIdx[m.slice(0, 4)] ||= []).push(i));
    const ys = Object.keys(yIdx);
    const sumIdx = (j, idx) => idx.reduce((t, i) => t + val(j, i), 0);
    const strRow = (j, cells, total) => `<tr class="clickable" data-j="${j}"><td>${esc(S[j])}</td>${cells.map(v => `<td>${money(v)}</td>`).join('')}<td class="gap">${money(total)}</td></tr>`;
    const colTot = idxs => idxs.map(idx => S.reduce((t, _, j) => t + sumIdx(j, idx), 0));
    const yt = colTot(ys.map(y => yIdx[y]));
    $('tStratYear').innerHTML = `<thead><tr><th>策略</th>${ys.map(y => `<th>${y}</th>`).join('')}<th class="gap">合計</th></tr></thead>
      <tbody>${S.map((_, j) => { const c = ys.map(y => sumIdx(j, yIdx[y])); return strRow(j, c, c.reduce((t, v) => t + v, 0)); }).join('')}
      <tr class="tot"><td>全部策略</td>${yt.map(v => `<td>${money(v)}</td>`).join('')}<td class="gap">${money(yt.reduce((t, v) => t + v, 0))}</td></tr></tbody>`;

    const ySel = $('selMYear');
    if (ySel.options.length !== ys.length) {
      ySel.innerHTML = '';
      [...ys].reverse().forEach(y => ySel.add(new Option(y, y)));
      ySel.onchange = ev => { state.myear = ev.target.value; renderYearly(); };
    }
    if (!yIdx[state.myear]) state.myear = ys[ys.length - 1];
    ySel.value = state.myear;
    const mi = yIdx[state.myear];
    const mt = colTot(mi.map(i => [i]));
    $('tStratMonth').innerHTML = `<thead><tr><th>策略</th>${mi.map(i => `<th>${+D.months[i].slice(5)} 月</th>`).join('')}<th class="gap">${state.myear} 合計</th></tr></thead>
      <tbody>${S.map((_, j) => { const c = mi.map(i => val(j, i)); return strRow(j, c, c.reduce((t, v) => t + v, 0)); }).join('')}
      <tr class="tot"><td>全部策略</td>${mt.map(v => `<td>${money(v)}</td>`).join('')}<td class="gap">${money(mt.reduce((t, v) => t + v, 0))}</td></tr></tbody>`;
    for (const t of ['tStratYear', 'tStratMonth'])
      $(t).querySelectorAll('tbody tr[data-j]').forEach(tr => tr.onclick = () => selectStrategy(+tr.dataset.j));
  }

  function renderMatrix(all, base) {
    const m = Object.fromEntries(all.map(r => [r.c.key, r.m]));
    const cls = (v, b, hib = true) => v == null || b == null ? '' : (hib ? v > b : v < b) ? 'pos' : (hib ? v < b : v > b) ? 'neg' : '';
    const cell = key => {
      const r = m[key]; if (!r) return '<td>—</td>';
      const sel = key === state.b ? ' style="outline:2px solid var(--b);outline-offset:-2px;cursor:pointer"' : ' style="cursor:pointer"';
      return `<td data-k="${key}"${sel}><span class="${cls(r.sharpe, base.sharpe)}">${fmt2(r.sharpe)}</span> ／ `
        + `<span class="${cls(r.nd, base.nd)}">${fmt1(r.nd)}</span> ／ <span class="${cls(r.loseM, base.loseM, false)}">${pct0(r.loseM)}</span></td>`;
    };
    const keys = D.configs.filter(c => c.key.startsWith('GATE'));
    const looks = [...new Set(keys.map(c => +c.key.split('_')[1]))];
    const tops = [...new Set(keys.map(c => +c.key.slice(4).split('_')[0]))].sort((a, b) => a - b);
    $('tMatrix').innerHTML = `<thead><tr><th>Sortino 回溯</th><th>X1_v2 倍數</th><th>門檻</th>${tops.map(n => `<th>前 ${n}</th>`).join('')}</tr></thead>
      <tbody><tr><td>評價前</td><td colspan="${tops.length + 2}" style="text-align:left">${fmt2(base.sharpe)} ／ ${fmt1(base.nd)} ／ ${pct0(base.loseM)}（對照基準）</td></tr>
      ${looks.map(L => `<tr><td>${L} 天${L === 250 ? '<span class="tag">現行</span>' : ''}</td>${cell('X1V2_' + L)}${cell('CUT_' + L)}${tops.map(n => cell(`GATE${n}_${L}`)).join('')}</tr>`).join('')}</tbody>`;
    const ls = D.configs.filter(c => /^LS\d+_\d+$/.test(c.key));          // 只取「各序位 N」（LSA／LSM／LSQ 另列）
    const lsLooks = [...new Set(ls.map(c => +c.key.split('_')[1]))];
    const lsTops = [...new Set(ls.map(c => +c.key.slice(2).split('_')[0]))].sort((a, b) => a - b);
    $('tMatrixLS').innerHTML = `<thead><tr><th>Sortino 回溯</th>${lsTops.map(n => `<th>各前 ${n}</th>`).join('')}</tr></thead>
      <tbody>${lsLooks.map(L => `<tr><td>${L} 天</td>${lsTops.map(n => cell(`LS${n}_${L}`)).join('')}</tr>`).join('')}</tbody>`;
    // 2026-10-13：多空不同序位＋第二列「空方最小動能 0.75」（LSM，同序位時第一列取各序位 N）
    const pairOf = k => k.slice(3).split('_')[0].split('x').map(Number);
    const pairs = [...new Map([...D.configs.filter(c => c.key.startsWith('LSA') || c.key.startsWith('LSM')).map(c => pairOf(c.key))]
      .map(([a, b]) => [`${a}x${b}`, [a, b]])).values()].sort((x, y) => x[0] - y[0] || y[1] - x[1]);
    const lsaKey = ([a, b]) => a === b ? `LS${a}_250` : `LSA${a}x${b}_250`;
    const hasLsm = D.configs.some(c => c.key.startsWith('LSM'));
    $('tMatrixLSA').innerHTML = pairs.length ? `<thead><tr><th>Sortino 250</th>${pairs.map(([a, b]) => `<th>多 ${a}／空 ${b}</th>`).join('')}</tr></thead>`
        + `<tbody><tr><td>空方不設門檻</td>${pairs.map(p => cell(lsaKey(p))).join('')}</tr>`
        + (hasLsm ? `<tr><td>空方最小動能 0.75</td>${pairs.map(([a, b]) => cell(`LSM${a}x${b}_250`)).join('')}</tr>` : '') + '</tbody>'
      : '<tbody><tr><td class="note">（這份資料還沒有多空不同序位的設定）</td></tr></tbody>';
    const prop = D.configs.filter(c => c.key.startsWith('LSP') && !c.key.startsWith('LSPM'));
    $('tMatrixLSP').innerHTML = prop.length ? `<thead><tr><th>Sortino 250</th>${prop.map(c => { const [a, b] = c.key.slice(3).split('_')[0].split('x');
        const rk = (c.name.match(/序位 (多 \d+／空 \d+)/) || [])[1] || ''; return `<th>多 ${a}%／空 ${b}%<br><span class="note">${rk}</span></th>`; }).join('')}</tr></thead>`
        + `<tbody><tr><td>空方不設門檻</td>${prop.map(c => cell(c.key)).join('')}</tr>`
        + `<tr><td>空方最小動能 0.75</td>${prop.map(c => cell(c.key.replace('LSP', 'LSPM'))).join('')}</tr></tbody>`
      : '<tbody><tr><td class="note">（這份資料還沒有依比例的序位設定）</td></tr></tbody>';
    for (const t of ['tMatrix', 'tMatrixLS', 'tMatrixLSA', 'tMatrixLSP'])
      $(t).querySelectorAll('td[data-k]').forEach(td => td.onclick = () => { state.b = td.dataset.k; render(); });
  }

  let cfgSort = { col: 'nd', dir: -1 };
  function renderCfgTable(all, base) {
    const cols = [['name', '設定'], ['kind', '類型'], ['net', '淨利(萬)'], ['mdd', '最大回撤(萬)'], ['nd', '淨利/回撤'],
                  ['sharpe', 'Sharpe'], ['mar', '年化÷回撤%'], ['loseM', '虧損月'], ['worstM', '最差月(萬)'], ['scale', '同曝險倍數']];
    const rows = all.map(r => ({ key: r.c.key, name: r.c.name, kind: KIND[r.c.kind], scale: r.c.scale, ...r.m }));
    rows.sort((x, y) => { const a = x[cfgSort.col], b = y[cfgSort.col];
      return typeof a === 'string' ? a.localeCompare(b) * cfgSort.dir : ((a ?? -1e18) - (b ?? -1e18)) * cfgSort.dir; });
    const cell = (r, c) => {
      const v = r[c];
      if (c === 'name') return `${esc(v)}<span class="tag">${esc(r.key)}</span>`;
      if (c === 'kind') return esc(v);
      if (c === 'net' || c === 'mdd' || c === 'worstM') return fmtW(v);
      if (c === 'loseM') return pct0(v);
      if (c === 'scale') return v.toFixed(2);
      if (c === 'nd') return `<span class="${v > base.nd ? 'pos' : v < base.nd ? 'neg' : ''}">${fmt1(v)}</span>`;
      if (c === 'sharpe') return `<span class="${v > base.sharpe ? 'pos' : v < base.sharpe ? 'neg' : ''}">${fmt2(v)}</span>`;
      if (c === 'mar') return `<span class="${v > base.mar ? 'pos' : v < base.mar ? 'neg' : ''}">${fmt2(v)}</span>`;
      return v;
    };
    $('tCfg').innerHTML = `<thead><tr>${cols.map(([c, l]) => `<th data-c="${c}">${l}${cfgSort.col === c ? (cfgSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr data-k="${esc(r.key)}" class="clickable ${r.key === state.a ? 'sel-a' : ''} ${r.key === state.b ? 'sel-b' : ''}">
        ${cols.map(([c]) => `<td>${cell(r, c)}</td>`).join('')}</tr>`).join('')}</tbody>`;
    $('tCfg').querySelectorAll('th').forEach(th => th.onclick = () => {
      const c = th.dataset.c; cfgSort = { col: c, dir: cfgSort.col === c ? -cfgSort.dir : -1 }; render(); });
    $('tCfg').querySelectorAll('tbody tr').forEach(tr => tr.onclick = () => { state.b = tr.dataset.k; render(); });
  }

  let stSort = { col: 'diff', dir: -1 };
  function renderStratTableHighlight() {
    $('tStrat').querySelectorAll('tbody tr[data-j]').forEach(tr => tr.classList.toggle('cur', +tr.dataset.j === state.strat));
  }
  function renderStratTable(mIdx) {
    const S = D.strategies, p0 = D.strat_month_before, pa = D.strat_month[state.a], pb = D.strat_month[state.b], wb = D.strat_weight[state.b];
    const ka = state.scaled ? cfgByKey[state.a].scale : 1, kb = state.scaled ? cfgByKey[state.b].scale : 1;
    const last12 = D.months.map((m, i) => i).slice(-12);
    const sum = (arr, idx) => idx.reduce((s, i) => s + arr[i], 0);
    const rows = S.map((s, j) => {
      const before = sum(p0[j], mIdx), a = sum(pa[j], mIdx) * ka, b = sum(pb[j], mIdx) * kb;
      const live = mIdx.filter(i => p0[j].slice(0, i + 1).some(v => v !== 0));
      const on = live.length ? live.filter(i => wb[j][i] > 0).length / live.length : null;
      const avgw = live.length ? live.reduce((t, i) => t + wb[j][i], 0) / live.length : null;
      return { j, s, before, a, b, diff: b - a, on, avgw, r12b: sum(p0[j], last12), r12: sum(pb[j], last12) * kb };
    });
    const cols = [['s', '策略'], ['before', '評價前(萬)'], ['a', 'A(萬)'], ['b', 'B(萬)'], ['diff', 'B − A(萬)'],
                  ['on', 'B 開啟比例'], ['avgw', 'B 平均倍數'], ['r12b', '近12月 評價前'], ['r12', '近12月 B']];
    rows.sort((x, y) => { const a = x[stSort.col], b = y[stSort.col];
      return typeof a === 'string' ? a.localeCompare(b) * stSort.dir : ((a ?? -1e18) - (b ?? -1e18)) * stSort.dir; });
    const money = v => `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${fmtW(v)}</span>`;
    const tot = k => rows.reduce((t, r) => t + (r[k] || 0), 0);
    $('tStrat').innerHTML = `<thead><tr>${cols.map(([c, l]) => `<th data-c="${c}">${l}${stSort.col === c ? (stSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr class="clickable" data-j="${r.j}"><td>${esc(r.s)}</td><td>${money(r.before)}</td><td>${money(r.a)}</td><td>${money(r.b)}</td><td>${money(r.diff)}</td>
        <td>${pct0(r.on)}</td><td>${r.avgw == null ? '—' : r.avgw.toFixed(2)}</td><td>${money(r.r12b)}</td><td>${money(r.r12)}</td></tr>`).join('')}
        <tr style="font-weight:600"><td>合計</td><td>${money(tot('before'))}</td><td>${money(tot('a'))}</td><td>${money(tot('b'))}</td><td>${money(tot('diff'))}</td>
        <td></td><td></td><td>${money(tot('r12b'))}</td><td>${money(tot('r12'))}</td></tr></tbody>`;
    $('tStrat').querySelectorAll('th').forEach(th => th.onclick = () => {
      const c = th.dataset.c; stSort = { col: c, dir: stSort.col === c ? -stSort.dir : -1 }; render(); });
    $('tStrat').querySelectorAll('tbody tr[data-j]').forEach(tr => tr.onclick = () => selectStrategy(+tr.dataset.j));
    renderStratTableHighlight();
  }

  // ── v18 ＋ QT 組合（資料另外一檔，載得到才顯示）──
  let B = null, blendKey = 'LS15_250';
  function renderBlend() {
    if (!B) return;
    if (!B.data[blendKey]) blendKey = Object.keys(B.data)[0];
    const d = B.data[blendKey];
    seg($('segBlend'), Object.keys(B.data).map(k => [k, B.qb_labels?.[k] || k]), () => blendKey, v => { blendKey = v; });
    $('segBlend').querySelectorAll('button').forEach((b, i) => {
      const k = Object.keys(B.data)[i];
      b.onclick = () => { blendKey = k; renderBlend(); };
    });
    $('blendNote').textContent = `v18 與 ${B.qb_labels?.[blendKey] || blendKey} 的日報酬相關 ${d.corr.toFixed(2)}、月報酬相關 ${d.monthly_corr.toFixed(2)}。` +
      `比例是「波動度」的比例（QT 已縮放成與 v18 同波動），每日再平衡。${B.note}（產生於 ${B.generated}）`;
    // 比例的鍵是 Python 寫出的字串（"1.0"、"0.8"…），用原字串查、用數值排序
    const ws = Object.keys(d.results).sort((a, b) => +b - +a);
    const cell = r => `${r.cagr}% ／ ${r.mdd}% ／ <b>${r.calmar}</b>`;
    $('tBlend').innerHTML = `<thead><tr><th>v18 比例</th><th>2012–2017 年化／MDD／Calmar</th><th>2018–2026 年化／MDD／Calmar</th>
      <th>全期 年化／MDD／Calmar</th><th>Sharpe</th></tr></thead><tbody>${ws.map(w => {
        const r = d.results[w], x = +w;
        const lab = x === 1 ? '只做 v18' : x === 0 ? '只做 QT' : `v18 ${Math.round(x * 100)}%＋QT ${Math.round((1 - x) * 100)}%`;
        return `<tr class="${x === 0.5 ? 'best' : ''}"><td>${lab}</td><td>${cell(r['前半'])}</td><td>${cell(r['後半'])}</td><td>${cell(r['全期'])}</td><td>${r['全期'].sharpe}</td></tr>`;
      }).join('')}</tbody>`;
    const cols = { 1: '#85847e', 0.8: C.a, 0.5: C.b, 0: '#4a3aa7' };
    const names = { 1: '只做 v18', 0.8: 'v18 80%＋QT 20%', 0.5: 'v18 50%＋QT 50%', 0: '只做 QT' };
    chart('cBlend').setOption({ animation: false, grid: { left: 54, right: 14, top: 28, bottom: 52 }, legend,
      tooltip: { ...tooltipCommon, trigger: 'axis', valueFormatter: v => (+v).toFixed(2) + ' 倍' },
      xAxis: { type: 'category', data: d.weeks, ...axisCommon, splitLine: { show: false } },
      yAxis: { type: 'log', ...axisCommon, axisLabel: { ...axisCommon.axisLabel, formatter: v => v + '×' } },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, borderColor: C.line }],
      // 春節等整週休市的週沒有資料，線接起來
      series: Object.keys(d.curves).map(w => ({ ...lineSeries(names[+w] || w, d.curves[w], cols[+w] || C.ink2), connectNulls: true })) }, true);
    renderCalc();
  }
  function renderCalc() {
    if (!B || !B.sizing) { $('calcOut').innerHTML = '<span class="note">（缺 QT 基準數字）</span>'; return; }
    const sz = B.sizing;
    const V = +$('inV18').value || 0, Q = +$('inQB').value || 0, w = +$('inW').value;
    const target = V * B.v18_ann_vol * (1 - w) / w;               // QT 年化損益波動目標（元）
    const K = target / sz.qb_k1_ann_vol;                          // QT 規模倍數（K = 資金 × 轉換率 ÷ 1 億）
    const conv = Q > 0 ? K * 1e8 / Q : NaN;
    const n = v => v.toLocaleString('zh-TW', { maximumFractionDigits: 0 });
    const p95 = Math.ceil(K * sz.qb_k1_pos_p95_last250);
    $('calcOut').innerHTML = `
      <div>v18 年化波動 <b>${(B.v18_ann_vol * 100).toFixed(1)}%</b> → v18 年化損益波動約 <b>${n(V * B.v18_ann_vol)}</b> 元</div>
      <div>QT 年化損益波動目標 <b>${n(target)}</b> 元（v18 的 ${((1 - w) / w).toFixed(2)} 倍）</div>
      <div>QT 規模倍數 K ＝ <b>${K.toFixed(4)}</b></div>
      <div>QT 專案「動能轉換率」設 <b>${isFinite(conv) ? conv.toFixed(3) : '—'}</b>（%；專案資金 ${n(Q)} 元）</div>
      <div>平均部位約 <b>${(K * sz.qb_k1_pos_mean).toFixed(1)}</b> 口${sz.contract}；近一年 95% 時間 ≤ <b>${p95}</b> 口</div>
      <div>保證金估計（${p95} 口 × ${n(sz.margin_per_contract_est)}）約 <b>${n(p95 * sz.margin_per_contract_est)}</b> 元</div>
      <div class="note" style="grid-column:1/-1">${sz.margin_note}。口數小於 5 時取整影響大，可考慮在 QT 商品設定「大轉小」改用小台（×4 口）。
        回測的 QT 是樣本內，建議先用計算結果的一半上線。</div>`;
  }
  for (const id of ['inV18', 'inQB', 'inW']) $(id).addEventListener('input', renderCalc);
  if (loadBlend) {
    Promise.resolve(loadBlend()).then(b => {
      if (!b || !b.data) return;
      B = b; $('tabs').querySelector('[data-t="blend"]').hidden = false; renderBlend();
    }).catch(() => {});
  }

  // ── 多空分頁：A、B 各自的多方／空方每日損益（w_<設定> 的 dL、dS），C＝B 的多空 × C 的槓桿（槓桿是整個帳戶一起縮放）──
  let sideToken = 0;
  async function renderSides() {
    const token = ++sideToken;
    let wa, wb;
    try { [wa, wb] = await Promise.all([getWeek(state.a), getWeek(state.b)]); }
    catch (e) { $('sideNote').textContent = `載入失敗：${e.message || e}`; return; }
    if (token !== sideToken) return;
    if (!wa.dL || !wb.dL) { $('sideNote').textContent = '這份資料還沒有多空分開的每日損益（需要重新產生看板資料）。'; return; }
    const [i0, i1] = idxRange(), dates = D.dates.slice(i0, i1);
    const ka = state.scaled ? cfgByKey[state.a].scale : 1, kb = state.scaled ? cfgByKey[state.b].scale : 1;
    const lev = levOf(state.b, state.c).lev;
    const ser = {
      AL: wa.dL.slice(i0, i1).map(v => v * ka), AS: wa.dS.slice(i0, i1).map(v => v * ka),
      BL: wb.dL.slice(i0, i1).map(v => v * kb), BS: wb.dS.slice(i0, i1).map(v => v * kb),
    };
    ser.CL = ser.BL.map((v, i) => v * lev[i0 + i]); ser.CS = ser.BS.map((v, i) => v * lev[i0 + i]);
    const m = Object.fromEntries(Object.entries(ser).map(([k, x]) => [k, metrics(x, dates)]));
    const ca = cfgByKey[state.a], cb = cfgByKey[state.b];
    $('sideNote').innerHTML = `A＝${esc(ca.name)}；B＝${esc(cb.name)}；C＝B＋${esc(levByKey[state.c].name)}。期間：${esc(state.period)}。`
      + `多方＝所有 _L 策略、空方＝所有 _S 策略（${D.strategies.filter(x => x.endsWith('_L')).length} 個／${D.strategies.filter(x => x.endsWith('_S')).length} 個）。`
      + `損益＝動能 × 策略損益；QT 序位設定的組合另有取整差異，兩邊加總與上方組合數字可能差一點。`;
    const rows = [['淨利（萬）', 'net', fmtW], ['最大回撤（萬）', 'mdd', fmtW], ['淨利 / 回撤', 'nd', fmt1], ['Sharpe', 'sharpe', fmt2], ['虧損月比例', 'loseM', pct0]];
    $('tSideKpi').innerHTML = `<thead><tr><th>指標</th><th style="color:${C.a}">A 多</th><th style="color:${C.b}">B 多</th><th style="color:${C.c}">C 多</th>
        <th class="gap" style="color:${C.a}">A 空</th><th style="color:${C.b}">B 空</th><th style="color:${C.c}">C 空</th></tr></thead>
      <tbody>${rows.map(([lab, k, f]) => `<tr><td>${lab}</td><td>${f(m.AL[k])}</td><td><b>${f(m.BL[k])}</b></td><td><b>${f(m.CL[k])}</b></td>
        <td class="gap">${f(m.AS[k])}</td><td><b>${f(m.BS[k])}</b></td><td><b>${f(m.CS[k])}</b></td></tr>`).join('')}</tbody>`;
    for (const [id, a, b, c] of [['cSideL', 'AL', 'BL', 'CL'], ['cSideS', 'AS', 'BS', 'CS']]) {
      chart(id).setOption({ animation: false, grid: { left: 70, right: 14, top: 28, bottom: 52 }, tooltip: tl, legend,
        xAxis: { type: 'category', data: dates, ...axisCommon, splitLine: { show: false } }, yAxis: yW,
        dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, borderColor: C.line }],
        series: [lineSeries(sName('A', ca), m[a].cum, C.a), lineSeries(sName('B', cb), m[b].cum, C.b), lineSeries(cName(), m[c].cum, C.c)] }, true);
    }
    const yearly = x => { const o = new Map(); x.forEach((v, i) => { const y = dates[i].slice(0, 4);
      let r = o.get(y); if (!r) o.set(y, r = { net: 0, peak: 0, mdd: 0 }); r.net += v; r.peak = Math.max(r.peak, r.net); r.mdd = Math.max(r.mdd, r.peak - r.net); }); return o; };
    const Y = Object.fromEntries(Object.entries(ser).map(([k, x]) => [k, yearly(x)]));
    const years = [...Y.AL.keys()];
    const money = v => `<span class="${v > 0.5 ? 'pos' : v < -0.5 ? 'neg' : ''}">${fmtW(v)}</span>`;
    const tot = k => years.reduce((t, y) => t + Y[k].get(y).net, 0);
    $('tSideYear').innerHTML = `<thead><tr><th>年度</th><th class="gap" style="color:${C.a}">A 多</th><th style="color:${C.b}">B 多</th><th style="color:${C.c}">C 多</th><th>B 多 回撤</th>
        <th class="gap" style="color:${C.a}">A 空</th><th style="color:${C.b}">B 空</th><th style="color:${C.c}">C 空</th><th>B 空 回撤</th></tr></thead>
      <tbody>${years.map(y => `<tr><td>${y}</td><td class="gap">${money(Y.AL.get(y).net)}</td><td>${money(Y.BL.get(y).net)}</td><td>${money(Y.CL.get(y).net)}</td><td>${fmtW(Y.BL.get(y).mdd)}</td>
        <td class="gap">${money(Y.AS.get(y).net)}</td><td>${money(Y.BS.get(y).net)}</td><td>${money(Y.CS.get(y).net)}</td><td>${fmtW(Y.BS.get(y).mdd)}</td></tr>`).join('')}
      <tr class="tot"><td>合計</td><td class="gap">${money(tot('AL'))}</td><td>${money(tot('BL'))}</td><td>${money(tot('CL'))}</td><td></td>
        <td class="gap">${money(tot('AS'))}</td><td>${money(tot('BS'))}</td><td>${money(tot('CS'))}</td><td></td></tr></tbody>`;
  }

  // ── 自動槓桿分頁：所有方法套在目前的 B、所選期間；點欄位排序、點列設為 C ──
  let levSort = { col: 'nd', dir: -1 };
  function renderLev() {
    const dates = curDates(), h = Math.floor(dates.length / 2);
    const rows = LEV.map(([k, name]) => {
      const p = seriesC(state.b, k), m = metrics(p, dates), m1 = metrics(p.slice(0, h), dates.slice(0, h)), m2 = metrics(p.slice(h), dates.slice(h));
      const [i0, i1] = idxRange(), l = levOf(state.b, k).lev.slice(i0, i1);
      return { k, name, nd: m.nd, nd1: m1.nd, nd2: m2.nd, mdd: m.mdd, net: m.net, sharpe: m.sharpe,
               avg: l.reduce((t, v) => t + v, 0) / l.length, low: l.filter(v => v < 0.999).length / l.length };
    });
    const b0 = rows[0];
    rows.forEach(r => { r.gain = b0.nd ? r.nd / b0.nd - 1 : null; });
    rows.sort((x, y) => { const a = x[levSort.col], b = y[levSort.col];
      return typeof a === 'string' ? a.localeCompare(b) * levSort.dir : ((a ?? -1e18) - (b ?? -1e18)) * levSort.dir; });
    const cmp = (v, b, hib = true) => v == null || b == null || Math.abs(v - b) < 1e-6 ? '' : (hib ? v > b : v < b) ? 'pos' : 'neg';
    const cols = [['name', '方法'], ['nd', '淨利/回撤'], ['gain', '比 B'], ['nd1', '前半'], ['nd2', '後半'], ['mdd', '最大回撤(萬)'],
                  ['net', '淨利(萬)'], ['sharpe', 'Sharpe'], ['avg', '平均槓桿'], ['low', '降槓桿天數']];
    const cell = (r, c) => {
      const v = r[c];
      if (c === 'name') return `${v}${r.k === state.c ? '<span class="tag">目前 C</span>' : ''}`;
      if (c === 'nd') return `<b class="${cmp(v, b0.nd)}">${fmt1(v)}</b>`;
      if (c === 'gain') return r.k === 'off' ? '—' : `<span class="${cmp(v, 0)}">${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%</span>`;
      if (c === 'nd1') return `<span class="${cmp(v, b0.nd1)}">${fmt1(v)}</span>`;
      if (c === 'nd2') return `<span class="${cmp(v, b0.nd2)}">${fmt1(v)}</span>`;
      if (c === 'mdd') return `<span class="${cmp(v, b0.mdd, false)}">${fmtW(v)}</span>`;
      if (c === 'net') return fmtW(v);
      if (c === 'sharpe') return `<span class="${cmp(v, b0.sharpe)}">${fmt2(v)}</span>`;
      if (c === 'avg') return v.toFixed(2);
      if (c === 'low') return v > 0 ? pct0(v) : '—';
      return v;
    };
    $('tLev').innerHTML = `<thead><tr>${cols.map(([c, l]) => `<th class="sortable" data-c="${c}">${l}${levSort.col === c ? (levSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr class="clickable${r.k === state.c ? ' cur' : ''}" data-k="${r.k}">${cols.map(([c]) => `<td>${cell(r, c)}</td>`).join('')}</tr>`).join('')}</tbody>`;
    $('tLev').querySelectorAll('th').forEach(th => th.onclick = () => {
      const c = th.dataset.c; levSort = { col: c, dir: levSort.col === c ? -levSort.dir : (c === 'name' ? 1 : -1) }; renderLev(); });
    $('tLev').querySelectorAll('tbody tr').forEach(tr => tr.onclick = () => { state.c = tr.dataset.k; render(); });
    $('levNote').innerHTML = `B＝<b>${esc(cfgByKey[state.b].name)}</b>，期間：${esc(state.period)}。每列＝把該方法套在 B 上的結果；<b>點任一列就設為上方的 C</b>，點欄位名稱排序。`
      + `「比 B」＝淨利/回撤相對 B（關閉）的變化；淨利/回撤與 Sharpe 不受槓桿大小影響，淨利與回撤會隨平均槓桿縮放。`
      + `分類：<b>拉回減碼</b>＝回撤時縮小部位（海龜）；<b>上漲加碼</b>＝接近新高時放大；<b>拉回加碼</b>＝回撤時放大（攤平）；<b>權益曲線</b>＝均線／通道濾網；<b>短期煞車</b>＝急跌、連虧、波動突升。`
      + `研究結論（lev3／lev5_study，兩池 × 前後半都改善才算數）：拉回減碼類最穩；2026-10-13 定案 C 改為「慢速恢復海龜 0.10／0.20／+0.03＋帳戶回撤熔斷」（QT 使用中、C 預設；五池中四池勝過原定案集成、參數鄰近穩健、扣成本後仍較好），原定案集成保留對照；短期煞車與市場狀態類在兩池都沒有穩定改善。`
      + `回撤門檻以參考帳戶「至今年化波動」為單位（0.25 ≈ 年化波動 20% 時的 5%）；只用前一天收盤以前的資料。`
      + `<b>判讀：要 #/QT、#/QTA 兩個策略池、前後半都變好，且鄰近參數也變好才算數</b>（研究見 research\\lev3_study.py：慢速恢復海龜整族最穩）。`;
    const [i0, i1] = idxRange();
    chart('cLevL').setOption({ animation: false, grid: { left: 54, right: 14, top: 10, bottom: 24 },
      tooltip: { ...tooltipCommon, trigger: 'axis', valueFormatter: v => (+v).toFixed(2) + ' 倍' },
      xAxis: { type: 'category', data: dates, ...axisCommon, splitLine: { show: false } }, yAxis: { type: 'value', ...axisCommon, min: 0 },
      series: [{ ...lineSeries(levByKey[state.c].name, levOf(state.b, state.c).lev.slice(i0, i1), C.c, 1.5), step: 'end', sampling: undefined }] }, true);
  }

  // 換策略池（#/QT ↔ #/QTA）時沿用 A、B、C、期間、分頁：QBPage 傳入上次的選擇，每次重畫回存
  const init = opts.initState || {};
  if (cfgByKey[init.a]) state.a = init.a;
  if (cfgByKey[init.b]) state.b = init.b;
  if (levByKey[init.c]) state.c = init.c;
  if (PERIODS.includes(init.period)) state.period = init.period;
  if (typeof init.scaled === 'boolean') state.scaled = init.scaled;
  if (['year', 'side', 'lev', 'strat', 'cfg', 'val'].includes(init.tab)) state.tab = init.tab;
  const saveState = () => opts.onState?.({ a: state.a, b: state.b, c: state.c, period: state.period, scaled: state.scaled, tab: state.tab });

  // ── 自動槓桿研究結論（lev_summary.py → lev.enc；載得到才顯示）──
  let LR = null, lrSort = { col: 'ok4', dir: -1 }, lrFilter = 'all';
  function renderLevRes() {
    if (!LR) return;
    $('levResCard').hidden = false;
    const c = LR.current;
    $('levResNote').innerHTML = `三輪研究共 ${LR.families.reduce((t, f) => t + f.n, 0)} 組參數。目前使用：<b>${esc(c.name)}</b> —
      改善 原本 Export ${(c.g0 * 100).toFixed(1)}%、Export＋Activate ${(c.g1 * 100).toFixed(1)}%，3 年視窗勝率 ${(c.win0 * 100).toFixed(0)}%／${(c.win1 * 100).toFixed(0)}%，平均槓桿 ${c.avg}。
      <b>結論：只有「拉回減碼」類在兩種 QT 穩定有效；短期煞車、市場狀態、拉回加碼、QT inc 都沒有幫助或變差。</b>（產生於 ${LR.generated}）`;
    seg($('segLevRes'), [['all', '全部'], ['good', '有效'], ['bad', '無效／變差']], () => lrFilter, v => { lrFilter = v; renderLevRes(); });
    $('segLevRes').querySelectorAll('button').forEach((b, i) => { b.onclick = () => { lrFilter = ['all', 'good', 'bad'][i]; renderLevRes(); }; });
    let rows = LR.families.slice();
    if (lrFilter === 'good') rows = rows.filter(r => r.verdict === '穩定有效' || r.verdict === '部分有效');
    if (lrFilter === 'bad') rows = rows.filter(r => !(r.verdict === '穩定有效' || r.verdict === '部分有效'));
    const order = { '穩定有效': 4, '部分有效': 3, '無效': 2, '一池好一池壞': 1, '兩池都變差': 0 };
    rows.sort((x, y) => { const k = lrSort.col; const a = k === 'verdict' ? order[x.verdict] : x[k], b = k === 'verdict' ? order[y.verdict] : y[k];
      return typeof a === 'string' ? a.localeCompare(b) * lrSort.dir : ((a ?? -1e9) - (b ?? -1e9)) * lrSort.dir; });
    const pc = v => v == null ? '—' : `<span class="${v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : ''}">${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%</span>`;
    const p0 = v => v == null ? '—' : (v * 100).toFixed(0) + '%';
    const vcls = v => v === '穩定有效' ? 'pos' : v === '部分有效' ? '' : 'neg';
    const cols = [['family', '方法'], ['kind', '類型'], ['round', '輪次'], ['n', '組數'], ['ok4', '四段全改善'], ['g0', '原本 Export'],
                  ['g1', 'Export＋Activate'], ['oos', '前推樣本外'], ['win0', '視窗勝率（原）'], ['win1', '視窗勝率（合）'], ['verdict', '判斷']];
    $('tLevRes').innerHTML = `<thead><tr>${cols.map(([k, l]) => `<th class="sortable" data-c="${k}">${l}${lrSort.col === k ? (lrSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr><td>${esc(r.family)}${r.note ? `<div class="note">${r.note}</div>` : ''}</td><td>${esc(r.kind)}</td><td>${esc(r.round)}</td><td>${r.n}</td>
        <td><b>${p0(r.ok4)}</b></td><td>${pc(r.g0)}</td><td>${pc(r.g1)}</td><td>${pc(r.oos)}</td><td>${p0(r.win0)}</td><td>${p0(r.win1)}</td>
        <td><b class="${vcls(r.verdict)}">${r.verdict}</b></td></tr>`).join('')}</tbody>`;
    $('tLevRes').querySelectorAll('th').forEach(th => th.onclick = () => {
      const k = th.dataset.c; lrSort = { col: k, dir: lrSort.col === k ? -lrSort.dir : (['family', 'kind', 'round'].includes(k) ? 1 : -1) }; renderLevRes(); });
    $('levResDefs').innerHTML = LR.notes.map(n => `<li>${n}</li>`).join('');
  }
  // ── 複利方式比較（lev6_compound.py → lev.enc 的 compound）──
  let cmpScen = '回測原樣', cmpSet = 'C';
  function renderCmp() {
    const cp = LR && LR.compound;
    if (!cp) return;
    $('cmpCard').hidden = false;
    const scens = [...new Set(cp.rows.map(r => r.scen))];
    seg($('segCmpScen'), scens.map(s => [s, s]), () => cmpScen, v => { cmpScen = v; });
    seg($('segCmpSet'), [['B', 'B 評價後'], ['C', 'C 加自動槓桿']], () => cmpSet, v => { cmpSet = v; });
    for (const id of ['segCmpScen', 'segCmpSet']) $(id).querySelectorAll('button').forEach(b => {
      const old = b.onclick; b.onclick = () => { old && old(); requestAnimationFrame(renderCmp); }; });
    $('cmpNote').innerHTML = `本金 ${(cp.capital / 1e4).toLocaleString('zh-TW')} 萬；起始規模讓「不複利」全期最大回撤＝本金 ${(cp.target_mdd * 100).toFixed(0)}%；`
      + `容量上限：平均最多 ${cp.cap_lots} 口大台（風險平價下每年口數不同，已逐年換算）。`
      + `<b>回測原樣</b>報酬很高，很快就碰到容量上限，各方法差不多；<b>保守（Sharpe 降到 1）</b>＝波動不變、報酬大打折，模擬實盤遠不如回測，這時複利方式的差別才明顯。`
      + `最大回撤%＝相對當時權益高點。資料產生於 ${cp.generated}。`;
    const rows = cp.rows.filter(r => r.scen === cmpScen && r.set === cmpSet);
    const base = rows[0];
    const p1 = v => (v * 100).toFixed(1) + '%';
    const cls = (v, b, hib = true) => Math.abs(v - b) < 1e-4 ? '' : (hib ? v > b : v < b) ? 'pos' : 'neg';
    $('tCmp').innerHTML = `<thead><tr><th>方法</th><th>倍數</th><th>年化</th><th>最大回撤%</th><th>Calmar</th><th>最差年</th><th class="gap">後半重算 年化</th><th>後半 最大回撤%</th></tr></thead>
      <tbody>${rows.map(r => `<tr${r === base ? ' class="cur"' : ''}><td>${esc(r.name)}</td><td>${r.mult.toFixed(1)}</td>
        <td class="${cls(r.cagr, base.cagr)}">${p1(r.cagr)}</td><td class="${cls(r.mdd_pct, base.mdd_pct, false)}">${p1(r.mdd_pct)}</td>
        <td><b class="${cls(r.calmar, base.calmar)}">${r.calmar.toFixed(2)}</b></td><td>${p1(r.worst_y)}</td>
        <td class="gap">${p1(r.cagr2)}</td><td>${p1(r.mdd2)}</td></tr>`).join('')}</tbody>`;
    const pal = ['#85847e', '#2a78d6', '#1c5cab', '#86b6ef', '#cde2fb', '#eb6834', '#4a3aa7', '#9085e9', '#c9c3f5'];
    chart('cCmp').setOption({ animation: false, grid: { left: 54, right: 14, top: 40, bottom: 52 }, legend: { ...legend, type: 'scroll' },
      tooltip: { ...tooltipCommon, trigger: 'axis', valueFormatter: v => (+v).toFixed(2) + ' 倍' },
      xAxis: { type: 'category', data: cp.weeks, ...axisCommon, splitLine: { show: false } },
      yAxis: { type: 'log', ...axisCommon, axisLabel: { ...axisCommon.axisLabel, formatter: v => v + '×' } },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, borderColor: C.line }],
      series: rows.map((r, i) => lineSeries(narrow() ? String(i + 1) : r.name, cp.series[`${cmpScen}|${cmpSet}|${r.name}`], pal[i % pal.length], i === 0 ? 2.5 : 1.5)) }, true);
  }
  // ── 盲測驗證（blind_validate.py → validate.enc；三池對照，載得到才顯示分頁）──
  let VAL = null, valM = 'nd', valCS = 'C', valCM = 'calmar';
  function seg2(el, options, getv, setv) {
    el.innerHTML = '';
    for (const [v, label] of options) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', String(getv() === v));
      b.onclick = () => { if (getv() === v) return; setv(v); renderVal(); };
      el.appendChild(b);
    }
  }
  function renderVal() {
    const V = VAL;
    if (!V) return;
    const P = V.pools;
    const SHORT = { '原本 Export': '原本', 'Export＋Activate': '合併', '網路策略盲測': '盲測' };
    const hd = p => narrow() ? (SHORT[p] || p) : p;
    $('valMeta').innerHTML = P.map(p => `<b>${esc(p)}</b>${narrow() ? `（${esc(SHORT[p])}）` : ''} ${esc(V.res[p].n)} 條（${esc(V.res[p].start)}～${esc(V.res[p].end)}）`).join('；') + `。產生於 ${esc(V.generated)}。`;
    $('valNotes').innerHTML = V.notes.map(n => `<li>${n}</li>`).join('');
    const ok = b => b ? `<b class="pos">✔${narrow() ? '' : ' 成立'}</b>` : `<b class="neg">✘${narrow() ? '' : ' 不成立'}</b>`;
    $('tValConcl').className = 'val';
    $('tValConcl').innerHTML = `<thead><tr><th>在兩個真實池找到的結論</th>${P.map(p => `<th>${hd(p)}</th>`).join('')}</tr></thead>
      <tbody>${V.concl.map(r => `<tr><td>${r.check}</td>${P.map(p => `<td>${ok(r[p])}</td>`).join('')}</tr>`).join('')}</tbody>`;
    seg2($('segValM'), [['nd', '全期'], ['nd1', '前半'], ['nd2', '後半'], ['sharpe', 'Sharpe'], ['win', '勝率']], () => valM, v => { valM = v; });
    const fmt = v => v == null ? '—' : valM === 'win' ? (v * 100).toFixed(0) + '%' : v.toFixed(2);
    const S0 = V.res[P[0]].sections;
    let html = S0.map((s0, i) => {
      const names = [...new Set(P.flatMap(p => V.res[p].sections[i].rows.map(r => r.name)))];
      const num = n => { const m = /^序位 (\d+)$/.exec(n); return m ? +m[1] : null; };
      if (names.every(n => num(n) != null)) names.sort((a, b) => num(a) - num(b));
      const best = {};
      for (const p of P) best[p] = Math.max(...V.res[p].sections[i].rows.map(r => r[valM]).filter(v => v != null));
      return `<div class="note mt"><b>${esc(s0.title)}</b></div><div class="tbl-wrap"><table class="val"><thead><tr><th>設定</th>${P.map(p => `<th>${hd(p)}</th>`).join('')}</tr></thead>
        <tbody>${names.map(n => `<tr><td>${esc(n)}</td>${P.map(p => {
          const r = V.res[p].sections[i].rows.find(x => x.name === n); const v = r ? r[valM] : null;
          return `<td>${v != null && v === best[p] ? `<b class="pos">${fmt(v)}</b>` : fmt(v)}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
    }).join('');
    const pc = v => `<span class="${v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : ''}">${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%</span>`;
    const G = p => V.res[p].cgrid;
    html += `<div class="note mt"><b>⑦ 定案 C（慢速恢復海龜）的參數網格：步階 0.08～0.15 × 每階減 15～25% × 每天恢復 0.01～0.05（不含熔斷），共 36 組，相對 B 的淨利/回撤</b></div>
      <div class="tbl-wrap"><table class="val"><thead><tr><th>項目</th>${P.map(p => `<th>${hd(p)}</th>`).join('')}</tr></thead><tbody>
      <tr><td>全期、前半、後半都改善的組數比例</td>${P.map(p => `<td><b>${(G(p).ok * 100).toFixed(0)}%</b></td>`).join('')}</tr>
      <tr><td>改善中位數</td>${P.map(p => `<td>${pc(G(p).med)}</td>`).join('')}</tr>
      <tr><td>定案（0.10／0.20／+0.03）全期</td>${P.map(p => `<td>${pc(G(p).cur)}</td>`).join('')}</tr>
      <tr><td>定案 前半／後半</td>${P.map(p => `<td>${pc(G(p).cur1)}<br>${pc(G(p).cur2)}</td>`).join('')}</tr>
      <tr><td>定案在 36 組中的名次</td>${P.map(p => `<td>${G(p).rank}</td>`).join('')}</tr></tbody></table></div>`;
    $('valSecs').innerHTML = html;
    seg2($('segValCS'), [['B', 'B 評價後'], ['C', 'C 自動槓桿']], () => valCS, v => { valCS = v; });
    const CM = [['calmar', 'Calmar'], ['cagr', '年化'], ['mdd_pct', '回撤%'], ['mult', '倍數'], ['worst_y', '最差年']];
    seg2($('segValCM'), CM, () => valCM, v => { valCM = v; });
    const lowBest = valCM === 'mdd_pct';
    const cf = v => valCM === 'calmar' ? v.toFixed(2) : valCM === 'mult' ? v.toFixed(1) + '×' : (v * 100).toFixed(1) + '%';
    const rowsOf = p => V.res[p].compound.filter(r => r.set === valCS);
    const meths = rowsOf(P[0]).map(r => r.name);
    const bestC = {};
    for (const p of P) { const vs = rowsOf(p).map(r => r[valCM]); bestC[p] = lowBest ? Math.min(...vs) : Math.max(...vs); }
    $('tValComp').className = 'val';
    $('tValComp').innerHTML = `<thead><tr><th>方法</th>${P.map(p => `<th>${hd(p)}</th>`).join('')}</tr></thead>
      <tbody>${meths.map(m => `<tr${m.includes('步進 10%') && m.startsWith('固定比例') ? ' class="cur"' : ''}><td>${m}</td>${P.map(p => {
        const r = rowsOf(p).find(x => x.name === m); const v = r[valCM];
        return `<td>${v === bestC[p] ? `<b class="pos">${cf(v)}</b>` : cf(v)}</td>`; }).join('')}</tr>`).join('')}</tbody>`;
  }
  // ── 自動槓桿第四輪：三池穩健度（lev7_robust.py → lev7.enc）──
  let L7 = null, l7Sort = { col: 'all6', dir: -1 };
  function renderLev7() {
    if (!L7) return;
    $('lev7Card').hidden = false;
    const SH = { '原本 Export': '原本', 'Export＋Activate': '合併', '網路策略盲測': '盲測' };
    const b = L7.base;
    $('lev7Note').innerHTML = `B（固定槓桿）淨利/回撤：${L7.pools.map((p, k) => `${SH[p] || p} ${b[k].nd.toFixed(2)}`).join('、')}。`
      + `已扣槓桿調整成本、縮放成平均槓桿 1，只用前一天收盤以前的 B 權益。<b>六段</b>＝三池×前後半都比 B 好的參數比例；`
      + `<b>留一池</b>＝用兩池挑最佳參數、看第三池的改善（輪流三次取平均）；勝率＝3 年視窗勝過 B 的中位數。產生於 ${L7.generated}。`;
    $('lev7Notes').innerHTML = (L7.notes || []).map(n => `<li>${n}</li>`).join('');
    const pc = v => v == null ? '—' : `<span class="${v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : ''}">${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%</span>`;
    const p0 = v => v == null ? '—' : (v * 100).toFixed(0) + '%';
    const cols = [['family', '方法族'], ['n', '組數'], ['all6', '六段全改善'], ['med0', '原本中位'], ['med1', '合併中位'], ['med2', '盲測中位'],
                  ['lopo', '留一池'], ['lopo_all', '三次都>0'], ['win2', '盲測勝率']];
    const rows = L7.families.slice().sort((x, y) => { const k = l7Sort.col; const a = x[k], c = y[k];
      return typeof a === 'string' ? a.localeCompare(c) * l7Sort.dir : ((+a) - (+c)) * l7Sort.dir; });
    $('tLev7').innerHTML = `<thead><tr>${cols.map(([k, l]) => `<th class="sortable" data-c="${k}">${l}${l7Sort.col === k ? (l7Sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr><td>${esc(r.family)}</td><td>${esc(r.n)}</td><td><b>${p0(r.all6)}</b></td><td>${pc(r.med0)}</td><td>${pc(r.med1)}</td><td>${pc(r.med2)}</td>
        <td>${pc(r.lopo)}</td><td>${r.lopo_all ? '<b class="pos">是</b>' : '否'}</td><td>${p0(r.win2)}</td></tr>`).join('')}</tbody>`;
    $('tLev7').querySelectorAll('th').forEach(th => th.onclick = () => {
      const k = th.dataset.c; l7Sort = { col: k, dir: l7Sort.col === k ? -l7Sort.dir : (k === 'family' ? 1 : -1) }; renderLev7(); });
    const t = L7.top || [];
    $('tLev7Top').innerHTML = t.length ? `<thead><tr><th>參數</th><th>原本</th><th>合併</th><th>盲測</th><th>最差段</th></tr></thead>
      <tbody>${t.map(r => `<tr><td>${esc(r.label)}</td>${[0, 1, 2].map(k => `<td>${pc(r[`g${k}_nd`])}<br><span class="note">${pc(r[`g${k}_nd1`])}／${pc(r[`g${k}_nd2`])}</span></td>`).join('')}
        <td>${pc(r.worst6)}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td>沒有任何參數在六段全部改善。</td></tr></tbody>';
  }
  // ── QT 引擎重播：B 資金方式（不複利／① 原廠步進／② QT 複利）× C 槓桿（qt_replay_web.py → qtreplay.enc）──
  let QR = null, qrAcct = 'C';
  const qrPick = new Set(['final', 'r15nc', 'r15p', 'final018']);
  function renderQt() {
    if (!QR) return;
    $('qtMeta').innerHTML = `${esc(QR.pool)}：${esc(QR.n)} 條策略，${esc(QR.frm)} ～ ${esc(QR.to)}；本金 ${(QR.capital / 1e4).toLocaleString('zh-TW')} 萬。產生於 ${esc(QR.generated)}。`;
    $('qtNotes').innerHTML = QR.notes.map(n => `<li>${n}</li>`).join('');
    $('segQtAcct').innerHTML = '';
    for (const [v, label] of [['B', 'B（原始專案）'], ['C', 'C（實際下單）']]) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', String(qrAcct === v));
      b.onclick = () => { if (qrAcct !== v) { qrAcct = v; renderQt(); } };
      $('segQtAcct').appendChild(b);
    }
    const A = qrAcct;
    const base = QR.rows.find(r => r.key === QR.base)[A];
    const cls = (v, b, hib = true) => v == null || b == null || Math.abs(v - b) < 1e-9 ? '' : (hib ? v > b : v < b) ? 'pos' : 'neg';
    const f2 = v => v == null ? '—' : v.toFixed(2);
    const cols = [['final', '最終權益', v => (v / 1e8).toFixed(2) + ' 億', 1], ['cagr', '年化', v => v.toFixed(1) + '%', 1],
      ['mdd_amt', '最大回撤', v => Math.round(v / 1e4).toLocaleString('zh-TW') + ' 萬', -1], ['mdd_pct', '回撤%', v => v.toFixed(1) + '%', -1],
      // 2026-10-15：主指標改 MAR（年化÷回撤%）；複利會讓金額型的淨利÷回撤必然變差，前半／後半也用 MAR
      ['mar', '年化÷回撤%（MAR）', f2, 1], ['mar1', '前半 MAR', f2, 1], ['mar2', '後半 MAR', f2, 1],
      ['nd', '淨利÷回撤（金額）', f2, 0],
      ['lots', '平均口數', v => v.toFixed(1), 0], ['lots_last', '近一年口數', v => v.toFixed(1), 0], ['max_lots', '最大口數', v => v > 100 ? `<b class="neg">⚠ ${v}</b>` : String(v), 0]];
    if (A === 'C') cols.push(['brk_sw', '熔斷切換', v => v == null ? '—' : v + ' 次', -1], ['brk_days', '熔斷減碼天數', v => v.toFixed(1) + '%', 0]);
    else cols.push(['mult', '平均複利倍數', v => v.toFixed(2), 0]);
    let html = `<thead><tr><th>設定</th><th>圖</th>${cols.map(c => `<th>${c[1]}</th>`).join('')}</tr></thead><tbody>`;
    let grp = null;
    for (const r of QR.rows) {
      if (r.group !== grp) { grp = r.group; html += `<tr><td colspan="${cols.length + 2}"><b>${grp}</b></td></tr>`; }
      const s = r[A];
      html += `<tr${r.key === QR.base ? ' class="cur"' : ''}><td>${esc(r.name)}</td>`
        + `<td><input type="checkbox" data-k="${esc(r.key)}"${qrPick.has(r.key) ? ' checked' : ''}></td>`
        + cols.map(([k, , fm, dir]) => { const v = s[k]; const c = dir ? cls(v, base[k], dir > 0) : '';
            return `<td>${k === 'mar' ? `<b class="${c}">${fm(v)}</b>` : `<span class="${c}">${fm(v)}</span>`}</td>`; }).join('') + '</tr>';
    }
    $('tQt').innerHTML = html + '</tbody>';
    $('tQt').querySelectorAll('input[type=checkbox]').forEach(cb => cb.onchange = () => {
      cb.checked ? qrPick.add(cb.dataset.k) : qrPick.delete(cb.dataset.k); drawQt(); });
    drawQt();
  }
  function drawQt() {
    const pal = ['#85847e', '#2a78d6', '#1c5cab', '#86b6ef', '#eb6834', '#4a3aa7', '#9085e9', '#c9c3f5', '#d4a017', '#2f9e44', '#c2255c', '#5f3dc4'];
    const rows = QR.rows.filter(r => qrPick.has(r.key));
    chart('cQt').setOption({ animation: false, grid: { left: 54, right: 14, top: 40, bottom: 52 }, legend: { ...legend, type: 'scroll' },
      tooltip: { ...tooltipCommon, trigger: 'axis', valueFormatter: v => (+v).toFixed(2) + ' 倍' },
      xAxis: { type: 'category', data: QR.weeks, ...axisCommon, splitLine: { show: false } },
      yAxis: { type: 'log', min: 'dataMin', ...axisCommon, axisLabel: { ...axisCommon.axisLabel, formatter: v => (+v).toFixed(1) + '×' } },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, borderColor: C.line }],
      series: rows.map(r => lineSeries(narrow() ? String(QR.rows.indexOf(r) + 1) : r.name, QR.series[r.key][qrAcct],
        pal[QR.rows.indexOf(r) % pal.length], r.key === QR.base ? 2.5 : 1.5)) }, true);
  }
  if (opts.loadQtReplay) {
    Promise.resolve(opts.loadQtReplay()).then(v => {
      if (v && v.rows) { QR = v; $('tabs').querySelector('[data-t="qt"]').hidden = false; renderQt(); }
    }).catch(() => {});
  }
  if (opts.loadLev7) {
    Promise.resolve(opts.loadLev7()).then(v => { if (v && v.families) { L7 = v; renderLev7(); } }).catch(() => {});
  }
  if (opts.loadValidate) {
    Promise.resolve(opts.loadValidate()).then(v => {
      if (v && v.res) { VAL = v; $('tabs').querySelector('[data-t="val"]').hidden = false; renderVal(); }
    }).catch(() => {});
  }
  if (opts.loadLev) {
    Promise.resolve(opts.loadLev()).then(l => { if (l && l.families) { LR = l; renderLevRes(); renderCmp(); } }).catch(() => {});
  }

  render();
  showTab(state.tab);
  return () => {
    window.removeEventListener('resize', onResize);
    Object.values(charts).forEach(c => c.dispose());
    root.innerHTML = '';
    root.classList.remove('qbd');
  };
}
