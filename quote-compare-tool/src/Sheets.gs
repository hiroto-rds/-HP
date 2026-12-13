/**
 * スプレッドシートの作成・読み書き
 */

var SS_ID_PROP = 'SPREADSHEET_ID';
var NAVY = '#1f3a68';
var LIGHT = '#eef3fb';

function getSs_() {
  var id = PropertiesService.getScriptProperties().getProperty(SS_ID_PROP);
  if (id) return SpreadsheetApp.openById(id);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('スプレッドシートが見つかりません。スプレッドシートのメニュー「見積もり比較ツール」→「初期設定」を実行してください。');
  return ss;
}

function getSheet_(name) {
  var sh = getSs_().getSheetByName(name);
  if (!sh) throw new Error('シート「' + name + '」がありません。メニュー「見積もり比較ツール」→「初期設定」を実行してください。');
  return sh;
}

// ------------------------------------------------------------
// 初期設定（シート作成）
// ------------------------------------------------------------

function setupSheets_(ss) {
  PropertiesService.getScriptProperties().setProperty(SS_ID_PROP, ss.getId());

  var hist = ensureSheet_(ss, SHEET_NAMES.history, HISTORY_HEADERS);
  setWidths_(hist, [90, 160, 100, 360, 300, 260, 160, 160, 160, 130]);

  var quotes = ensureSheet_(ss, SHEET_NAMES.quotes, QUOTE_HEADERS);
  setWidths_(quotes, [90, 160, 170, 110, 120, 180, 110, 180, 130, 120, 130, 120, 180, 150, 160, 200, 200, 260, 70, 130, 120]);
  quotes.hideColumns(QUOTE_HEADERS.length); // 解析データ列は非表示

  var cmp = ss.getSheetByName(SHEET_NAMES.compare) || ss.insertSheet(SHEET_NAMES.compare);
  if (cmp.getLastRow() === 0) {
    cmp.getRange(1, 1).setValue('比較分析（見積もりを登録すると自動で作成されます）').setFontWeight('bold').setFontSize(14).setFontColor(NAVY);
  }

  var st = ss.getSheetByName(SHEET_NAMES.settings) || ss.insertSheet(SHEET_NAMES.settings);
  writeSettingsSheet_(st);

  var log = ensureSheet_(ss, SHEET_NAMES.log, LOG_HEADERS);
  log.hideSheet();

  // 並び順をそろえる
  [SHEET_NAMES.history, SHEET_NAMES.quotes, SHEET_NAMES.compare, SHEET_NAMES.settings].forEach(function (n, i) {
    ss.setActiveSheet(ss.getSheetByName(n));
    ss.moveActiveSheet(i + 1);
  });
  ss.setActiveSheet(ss.getSheetByName(SHEET_NAMES.history));

  // 初期の空シート（「シート1」）を削除
  ss.getSheets().forEach(function (sh) {
    var n = sh.getName();
    if ((n === 'シート1' || n === 'Sheet1') && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  sh.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold').setFontColor('#ffffff').setBackground(NAVY)
    .setWrap(true).setVerticalAlignment('middle');
  sh.setFrozenRows(1);
  return sh;
}

function setWidths_(sh, widths) {
  widths.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
}

function writeSettingsSheet_(sh) {
  var existing = {};
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { existing[r[0]] = r[1]; });
  }
  var profile = getProfile_();
  var rows = [['項目', '値', '説明']];
  SETTINGS_DEF.forEach(function (d) {
    var def = d.key === 'rootFolderName' ? profile.defaultRootFolder : d.def;
    var v = existing.hasOwnProperty(d.label) && existing[d.label] !== '' ? existing[d.label] : def;
    rows.push([d.label, v, d.note]);
  });
  sh.clear();
  sh.getRange(1, 1, rows.length, 3).setValues(rows);
  sh.getRange(1, 1, 1, 3).setFontWeight('bold').setFontColor('#ffffff').setBackground(NAVY);
  sh.getRange(2, 2, rows.length - 1, 1).setBackground('#fffbea');
  sh.setColumnWidth(1, 290);
  sh.setColumnWidth(2, 200);
  sh.setColumnWidth(3, 520);
  sh.getRange(2, 3, rows.length - 1, 1).setWrap(true).setFontColor('#555555');
  sh.setFrozenRows(1);
  SETTINGS_DEF.forEach(function (d, i) {
    if (d.type === 'choice') {
      var rule = SpreadsheetApp.newDataValidation().requireValueInList(d.choices, true).build();
      sh.getRange(i + 2, 2).setDataValidation(rule);
    }
  });
  var noteRow = rows.length + 2;
  sh.getRange(noteRow, 1).setValue('※ 黄色の「値」の列を変更すると、次回の登録時（またはメニュー「比較分析を更新」）から反映されます。APIキーはこのシートには書かず、メニューから登録してください。')
    .setFontColor('#555555');
}

/** 設定シートを読み込む */
function readSettings_() {
  var profile = getProfile_();
  var map = {};
  var sh = getSs_().getSheetByName(SHEET_NAMES.settings);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { map[r[0]] = r[1]; });
  }
  var s = {};
  SETTINGS_DEF.forEach(function (d) {
    var v = map.hasOwnProperty(d.label) ? map[d.label] : '';
    if (d.type === 'number') {
      var n = toNum_(v);
      s[d.key] = n === null ? d.def : n;
    } else {
      s[d.key] = (v === '' || v === null || v === undefined) ? d.def : String(v).trim();
    }
  });
  if (!s.rootFolderName) s.rootFolderName = profile.defaultRootFolder;
  return s;
}

function conditionsText_(s) {
  return [
    '・年間調達数量：' + fmtYen_(s.annualQtyKg) + 'kg',
    '・包装規格：' + s.packageKg + 'kg袋',
    '・発注数量：1回' + fmtYen_(s.orderKg) + 'kg以上',
    '・目標価格：1kgあたり' + fmtYen_(s.targetPrice) + '円（税別・送料込み）',
    '・配送先：' + s.destination + ' ' + fmtYen_(s.sites) + '拠点',
    '・配送方法：' + s.deliveryMethod
  ].join('\n');
}

// ------------------------------------------------------------
// 登録ログ（重複チェック）
// ------------------------------------------------------------

function findLog_(hash) {
  if (!hash) return null;
  var sh = getSheet_(SHEET_NAMES.log);
  if (sh.getLastRow() < 2) return null;
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, LOG_HEADERS.length).getValues();
  for (var i = 0; i < vals.length; i++) {
    if (vals[i][2] === hash) {
      return { date: vals[i][0], type: vals[i][1], fileName: vals[i][3], company: vals[i][4], url: vals[i][5], regId: vals[i][6] };
    }
  }
  return null;
}

function addLog_(type, hash, fileName, company, url, regId) {
  getSheet_(SHEET_NAMES.log).appendRow([new Date(), type, hash, fileName, company, url, regId]);
}

// ------------------------------------------------------------
// 行の追加
// ------------------------------------------------------------

function appendHistoryRow_(d) {
  var sh = getSheet_(SHEET_NAMES.history);
  var email = d.emailText || '';
  if (email.length > MAX_CELL_CHARS) email = email.slice(0, MAX_CELL_CHARS) + '\n…（長いため省略。全文はメール文章URLのファイルを参照）';
  var row = [
    new Date(), d.company, d.contactPerson || '', email || '（メール文章なし）', d.summary || '',
    listText_(d.confirmationItems), d.quoteUrl || '', d.mailUrl || '', d.note || '', d.regId
  ];
  sh.appendRow(row);
  var r = sh.getLastRow();
  sh.getRange(r, 1).setNumberFormat('yyyy/MM/dd');
  sh.getRange(r, 1, 1, row.length).setVerticalAlignment('top').setWrap(true);
  sh.getRange(r, 4).setWrap(false); // 全文は折り返さず1行表示（セルを選ぶと全文が見えます）
}

function appendQuoteRows_(items, d, s, profile) {
  if (!items.length) return 0;
  var sh = getSheet_(SHEET_NAMES.quotes);
  var rows = items.map(function (item) {
    var c = computeItem_(item, s, profile);
    return [
      new Date(), d.company, item.productName || '未確認', item.origin || '未確認',
      item.packageSpec || (toNum_(item.packageKg) !== null ? item.packageKg + 'kg' : '未確認'),
      describePrice_(item),
      c.pricePerKg === null ? '未確認' : c.pricePerKg,
      describeShipping_(item),
      c.totalPerKg === null ? '未確認' : c.totalPerKg,
      describeQty_(item.minOrderText, item.minOrderValue, item.minOrderUnit),
      describeQty_(item.annualSupplyText, item.annualSupplyValue, item.annualSupplyUnit),
      item.leadTime || '未確認', item.deliveryTerms || '未確認', item.paymentTerms || '未確認',
      d.quoteUrl || '', joinNonEmpty_([item.remarks, d.note ? '（登録時の備考）' + d.note : '']),
      item.conflicts || '', c.memo.join('\n'), '○', d.regId,
      JSON.stringify({ company: d.company, item: item, sourceUrl: d.quoteUrl || d.mailUrl || '' })
    ];
  });
  var start = sh.getLastRow() + 1;
  sh.getRange(start, 1, rows.length, QUOTE_HEADERS.length).setValues(rows);
  sh.getRange(start, 1, rows.length, 1).setNumberFormat('yyyy/MM/dd');
  sh.getRange(start, 7, rows.length, 1).setNumberFormat('#,##0.0');
  sh.getRange(start, 9, rows.length, 1).setNumberFormat('#,##0.0');
  sh.getRange(start, 1, rows.length, QUOTE_HEADERS.length - 1).setVerticalAlignment('top').setWrap(true);
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(['○', '×'], true).build();
  sh.getRange(start, 19, rows.length, 1).setDataValidation(rule).setHorizontalAlignment('center');
  return rows.length;
}

function listText_(v) {
  if (!v) return '';
  if (Array.isArray(v)) return v.filter(function (x) { return x && String(x).trim(); }).map(function (x) { return '・' + String(x).replace(/^[・\-\s]+/, ''); }).join('\n');
  return String(v);
}

function joinNonEmpty_(arr) {
  return arr.filter(function (x) { return x && String(x).trim(); }).join('\n');
}

// ------------------------------------------------------------
// 比較分析シートの作成
// ------------------------------------------------------------

/** 見積もり一覧から「比較対象＝○」の行を読み込む */
function loadQuoteRows_() {
  var sh = getSheet_(SHEET_NAMES.quotes);
  if (sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, QUOTE_HEADERS.length).getValues();
  var out = [];
  vals.forEach(function (v, i) {
    if (String(v[18]).trim() === '×') return;
    var data;
    try { data = JSON.parse(v[20]); } catch (e) { return; }
    out.push({
      key: 'r' + (i + 2),
      date: v[0] instanceof Date ? Utilities.formatDate(v[0], 'Asia/Tokyo', 'yyyy/MM/dd') : String(v[0]),
      company: String(v[1] || data.company || ''),
      item: data.item
    });
  });
  return out;
}

/**
 * 比較分析シートを作り直す
 * @return {{rows:number, usedAi:boolean, warning:string}}
 */
function rebuildComparison_(opts) {
  opts = opts || {};
  var s = readSettings_();
  var profile = getProfile_();
  var rows = loadQuoteRows_();
  rows.forEach(function (r) { r.calc = computeItem_(r.item, s, profile); });

  // 会社名 → 送料込み単価（未確認は後ろ）の順に並べる
  rows.sort(function (a, b) {
    if (a.company !== b.company) return a.company < b.company ? -1 : 1;
    var x = a.calc.totalPerKg === null ? Infinity : a.calc.totalPerKg;
    var y = b.calc.totalPerKg === null ? Infinity : b.calc.totalPerKg;
    return x - y;
  });

  var text = null, usedAi = false, warning = '';
  if (rows.length) {
    var useAi = s.aiCompare !== 'いいえ' && !opts.noAi;
    var mode = 'demo';
    try { mode = resolveAiMode_(s); } catch (e) { mode = 'demo'; warning = e.message; }
    if (useAi && mode === 'openai') {
      try {
        text = compareWithOpenAi_(rows, s, profile);
        usedAi = true;
      } catch (e) {
        warning = 'AIによる比較文章の作成に失敗したため、自動集計の文章で作成しました。\n' + e.message;
      }
    }
    if (!text) text = ruleBasedComparison_(rows, s);
  }
  writeComparisonSheet_(rows, text, s, usedAi);
  return { rows: rows.length, usedAi: usedAi, warning: warning };
}

function writeComparisonSheet_(rows, text, s, usedAi) {
  var sh = getSheet_(SHEET_NAMES.compare);
  var maxR = sh.getMaxRows(), maxC = sh.getMaxColumns();
  sh.getRange(1, 1, maxR, maxC).breakApart();
  sh.clear();
  sh.setFrozenRows(0);
  var nCol = COMPARE_HEADERS.length;

  var now = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
  sh.getRange(1, 1).setValue('比較分析（' + now + ' 更新）').setFontWeight('bold').setFontSize(14).setFontColor(NAVY);
  sh.getRange(2, 1).setValue('調達条件：' + conditionsText_(s).replace(/\n・/g, '　／　').replace(/^・/, ''));
  sh.getRange(3, 1).setValue('※ 金額はすべてプログラムで計算（税別・円）。「試算」は計算メモの条件で算出した参考値です。価格だけで優劣を判断せず、条件・未確認事項も確認してください。'
    + (usedAi ? '　文章はAI（OpenAI）が作成しています。' : '　文章はプログラムによる自動集計です（AI未使用）。'))
    .setFontColor('#555555');

  var headerRow = 5;
  sh.getRange(headerRow, 1, 1, nCol).setValues([COMPARE_HEADERS])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground(NAVY).setWrap(true).setVerticalAlignment('middle');

  if (!rows.length) {
    sh.getRange(headerRow + 1, 1).setValue('比較対象の見積もりがまだありません。');
    return;
  }

  var byId = {};
  (text.rows || []).forEach(function (t) { byId[t.id] = t; });
  var values = rows.map(function (r) {
    var c = r.calc, t = byId[r.key] || {};
    return [
      r.company,
      r.item.productName || '未確認',
      c.pricePerKg === null ? '未確認' : c.pricePerKg,
      c.totalPerKg === null ? '未確認' : c.totalPerKg,
      c.annualCost === null ? c.annualCostText : c.annualCost,
      c.diffToTarget === null ? '未算出' : c.diffToTarget,
      c.checksText,
      t.merits || '',
      t.demerits || '',
      c.missing.length ? c.missing.map(function (m) { return '・' + m; }).join('\n') : 'なし',
      t.evaluation || '',
      c.memo.join('\n')
    ];
  });
  var start = headerRow + 1;
  sh.getRange(start, 1, values.length, nCol).setValues(values).setVerticalAlignment('top').setWrap(true);
  sh.getRange(start, 3, values.length, 2).setNumberFormat('#,##0.0');
  sh.getRange(start, 5, values.length, 1).setNumberFormat('#,##0');
  sh.getRange(start, 6, values.length, 1).setNumberFormat('+#,##0.0;-#,##0.0;0');
  var colors = rows.map(function (r) {
    var d = r.calc.diffToTarget;
    return [d === null ? '#888888' : (d > 0 ? '#c62828' : '#1565c0')];
  });
  sh.getRange(start, 6, values.length, 1).setFontColors(colors);
  for (var i = 0; i < values.length; i += 2) {
    sh.getRange(start + i, 1, 1, nCol).setBackground(LIGHT);
  }
  setWidths_(sh, [150, 160, 100, 110, 150, 100, 230, 260, 260, 240, 300, 260]);
  sh.setFrozenRows(headerRow);

  // ---- 表の下：まとめ ----
  var r0 = start + values.length + 1;
  var questions = (text.questions || []).map(function (q) { return '【' + q.company + '】\n' + q.items; }).join('\n\n');
  var sections = [
    ['■ 全体の比較分析結果', text.overall],
    ['■ 有力な仕入先候補とその理由', text.candidates],
    ['■ 現時点での課題', text.issues],
    ['■ 各企業に追加で確認すべき事項', questions]
  ];
  sections.forEach(function (sec) {
    sh.getRange(r0, 1).setValue(sec[0]).setFontWeight('bold').setFontColor(NAVY);
    sh.getRange(r0 + 1, 1).setValue(sec[1] || '（なし）');
    sh.getRange(r0 + 1, 1, 1, nCol).merge().setWrap(true).setVerticalAlignment('top');
    var lines = String(sec[1] || '').split('\n').length + Math.ceil(String(sec[1] || '').length / 140);
    sh.setRowHeight(r0 + 1, Math.min(600, Math.max(40, lines * 18)));
    r0 += 3;
  });
}
