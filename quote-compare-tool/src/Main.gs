/**
 * 入口（メニュー・入力画面・画面から呼ばれる処理）
 */

// ------------------------------------------------------------
// スプレッドシートのメニュー
// ------------------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('見積もり比較ツール')
    .addItem('入力画面を開く', 'openInputDialog')
    .addSeparator()
    .addItem('比較分析を更新', 'menuRefreshComparison')
    .addSeparator()
    .addItem('OpenAI APIキーを設定', 'menuSetApiKey')
    .addItem('OpenAI APIキーを削除', 'menuDeleteApiKey')
    .addItem('初期設定（シート作成）', 'setup')
    .addItem('入力画面のURLを表示（Webアプリ公開後）', 'menuShowWebAppUrl')
    .addToUi();
}

/** 初期設定：シートを作成し、各種設定を書き込みます（何度実行しても大丈夫です） */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('このスクリプトはスプレッドシートの「拡張機能 → Apps Script」から作成してください。');
  setupSheets_(ss);
  // Driveの保存先フォルダもこの時点で作成（権限の確認を兼ねる）
  getRootFolder_(readSettings_(), getProfile_());
  try {
    SpreadsheetApp.getUi().alert('初期設定が完了しました。\n\n次に、メニュー「見積もり比較ツール」→「OpenAI APIキーを設定」でAPIキーを登録してください。\n（APIキーがなくても、デモモードで動作を確認できます）');
  } catch (e) { /* エディタから実行した場合はUIなし */ }
}

function openInputDialog() {
  var html = HtmlService.createHtmlOutputFromFile('Index').setWidth(1200).setHeight(820);
  SpreadsheetApp.getUi().showModalDialog(html, APP_INFO.name);
}

/** Webアプリとして公開した場合の入力画面 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(APP_INFO.name + '（' + getProfile_().label + '）')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function menuSetApiKey() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('OpenAI APIキーの登録',
    'OpenAIの管理画面で発行したAPIキー（sk- から始まる文字列）を貼り付けてください。\n' +
    'キーはこのスクリプトの非公開の保存領域（スクリプト プロパティ）に保存され、シートや画面には表示されません。',
    ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var key = String(res.getResponseText() || '').trim();
  if (!/^sk-[A-Za-z0-9_\-]{20,}$/.test(key)) {
    ui.alert('APIキーの形式が正しくないようです（sk- から始まる文字列を貼り付けてください）。登録していません。');
    return;
  }
  PropertiesService.getScriptProperties().setProperty(API_KEY_PROP, key);
  ui.alert('APIキーを登録しました（末尾 ' + key.slice(-4) + '）。');
}

function menuDeleteApiKey() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('APIキーを削除しますか？削除するとデモモードで動作します。', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  PropertiesService.getScriptProperties().deleteProperty(API_KEY_PROP);
  ui.alert('APIキーを削除しました。');
}

function menuRefreshComparison() {
  var r = rebuildComparison_();
  SpreadsheetApp.getUi().alert('比較分析を更新しました（' + r.rows + '件）。' + (r.warning ? '\n\n' + r.warning : ''));
}

function menuShowWebAppUrl() {
  var url = ScriptApp.getService().getUrl();
  SpreadsheetApp.getUi().alert(url ? '入力画面のURL：\n' + url + '\n\nブックマークしておくと便利です（あなたのGoogleアカウントでのみ開けます）。'
    : 'まだWebアプリとして公開されていません。手順書の「Webアプリとして公開する」をご覧ください。\n（メニュー「入力画面を開く」でも同じ画面を使えます）');
}

// ------------------------------------------------------------
// 画面から呼ばれる処理（すべて {ok:true/false} を返します）
// ------------------------------------------------------------

function wrap_(fn) {
  try {
    return fn();
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  }
}

function api_getInitData() {
  return wrap_(function () {
    var ss = getSs_();
    if (!ss.getSheetByName(SHEET_NAMES.quotes)) {
      return { ok: false, error: '初期設定がまだです。スプレッドシートのメニュー「見積もり比較ツール」→「初期設定（シート作成）」を実行してください。' };
    }
    var s = readSettings_();
    var mode = resolveAiMode_(s);
    return {
      ok: true,
      appName: APP_INFO.name,
      profileLabel: getProfile_().label,
      mode: mode,
      model: s.aiModel,
      conditions: conditionsText_(s),
      spreadsheetUrl: ss.getUrl(),
      choices: CHOICES,
      maxFileMb: MAX_FILE_BYTES / 1024 / 1024,
      aiCompare: s.aiCompare !== 'いいえ'
    };
  });
}

function api_getSamples() {
  return wrap_(function () { return { ok: true, samples: getDemoSamples_() }; });
}

function validateInput_(p) {
  var email = String(p.emailText || '').trim();
  if (!email && !p.file) throw new Error('メール文章か見積書のどちらかを入力してください。');
  if (p.file) {
    if (!p.file.base64) throw new Error('見積書ファイルを読み込めませんでした。もう一度選択してください。');
    var bytes = Math.floor(p.file.base64.length * 3 / 4);
    if (bytes > MAX_FILE_BYTES) throw new Error('見積書ファイルが大きすぎます（上限 ' + (MAX_FILE_BYTES / 1024 / 1024) + 'MB）。');
    var kind = fileKind_(p.file.mimeType, p.file.name);
    if (kind === 'other') throw new Error('この形式の見積書には対応していません。PDF・Excel（xlsx/xls）・CSV・画像（PNG/JPEG/WEBP/GIF）でアップロードしてください。');
  }
  return email;
}

function duplicateInfo_(emailText, file) {
  var eh = emailHash_(emailText);
  var fh = fileHash_(file);
  var eDup = eh ? findLog_(eh) : null;
  var fDup = fh ? findLog_(fh) : null;
  var fmt = function (d) {
    if (!d) return null;
    return {
      date: d.date instanceof Date ? Utilities.formatDate(d.date, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : String(d.date),
      company: d.company, url: d.url, fileName: d.fileName, regId: d.regId
    };
  };
  var allDup = (!eh || eDup) && (!fh || fDup);
  return { emailHash: eh, fileHash: fh, email: fmt(eDup), file: fmt(fDup), allDuplicate: !!allDup };
}

function duplicateWarnings_(dup) {
  var w = [];
  if (dup.file) w.push('この見積書は ' + dup.file.date + ' に「' + dup.file.company + '」で登録済みです。ファイルは再保存せず、見積もり一覧にも追加しません。');
  if (dup.email) w.push('このメール文章は ' + dup.email.date + ' に「' + dup.email.company + '」で登録済みです。メール文章は再保存しません。');
  return w;
}

/**
 * ① 解析（まだ登録はしません）
 * @param {{companyName:string, emailText:string, note:string, file:{name,mimeType,base64}|null}} p
 */
function api_analyze(p) {
  return wrap_(function () {
    var emailText = validateInput_(p);
    var s = readSettings_();
    var profile = getProfile_();
    var mode = resolveAiMode_(s);

    var dup = duplicateInfo_(emailText, p.file);
    if (dup.allDuplicate) {
      var d = dup.file || dup.email;
      throw new Error('この内容はすでに登録済みです（' + d.date + '・' + d.company + '）。同じ書類は二重に登録できません。');
    }

    var input = {
      companyName: String(p.companyName || '').trim(),
      emailText: emailText,
      note: String(p.note || '').trim(),
      file: p.file || null,
      fileText: null
    };
    var result;
    if (mode === 'openai') {
      if (input.file) {
        var kind = fileKind_(input.file.mimeType, input.file.name);
        if (kind === 'excel' || kind === 'csv') input.fileText = spreadsheetFileToText_(input.file);
      }
      result = extractWithOpenAi_(input, s, profile);
    } else {
      result = demoExtract_(input);
    }

    var items = (result.items || []).map(function (it) { return demoItem_(it); });
    var aiCompany = result.companyName || '';
    var company = input.companyName || aiCompany;
    var warnings = duplicateWarnings_(dup);
    if (mode === 'demo') warnings.unshift('デモモードで動作しています（外部AIへは送信していません）。表示されているのは架空のサンプル結果です。');
    if (input.companyName && aiCompany && normalizeCompany_(input.companyName) !== normalizeCompany_(aiCompany)) {
      warnings.push('入力された企業名「' + input.companyName + '」と、AIが読み取った企業名「' + aiCompany + '」が異なります。正しい方を選んでください。');
    }
    if (!company) warnings.push('企業名を読み取れませんでした。企業名を入力してください。');
    if (!items.length) warnings.push('見積もり（商品・価格）の情報が見つかりませんでした。メール・対応履歴のみ登録されます。必要なら「商品を追加」で入力してください。');
    items.forEach(function (it, i) {
      if (!blank_(it.conflicts)) warnings.push('商品' + (i + 1) + '：メールと見積書の内容が食い違っています（要確認）：' + it.conflicts);
    });

    return {
      ok: true,
      mode: mode,
      draft: {
        companyName: company,
        companyNameAi: aiCompany,
        contactPerson: result.contactPerson || '',
        summary: result.summary || '',
        confirmationItems: (result.confirmationItems || []).join('\n'),
        note: input.note,
        items: items
      },
      calcs: items.map(function (it) { return calcForView_(it, s, profile); }),
      warnings: warnings,
      duplicate: { email: !!dup.email, file: !!dup.file }
    };
  });
}

function normalizeCompany_(n) {
  return String(n || '').replace(/[\s　]/g, '').replace(/[（(].*?[）)]/g, '')
    .replace(/株式会社|有限会社|合同会社|\(株\)|（株）|\(有\)|（有）/g, '');
}

/** 確認画面用の計算結果 */
function calcForView_(item, s, profile) {
  var c = computeItem_(item, s, profile);
  return {
    pricePerKg: c.pricePerKg, shippingPerKg: c.shippingPerKg, totalPerKg: c.totalPerKg,
    totalIsEstimate: c.totalIsEstimate, annualCost: c.annualCost, annualCostText: c.annualCostText,
    diffToTarget: c.diffToTarget, checksText: c.checksText, missing: c.missing, memo: c.memo
  };
}

/** 確認画面で内容を修正したときの再計算（AIは使いません） */
function api_recalc(items) {
  return wrap_(function () {
    var s = readSettings_();
    var profile = getProfile_();
    return { ok: true, calcs: (items || []).map(function (it) { return calcForView_(demoItem_(it), s, profile); }) };
  });
}

/**
 * ② 登録（Drive保存 → シート登録）
 * @param {{draft:Object, emailText:string, file:Object|null}} p
 */
function api_register(p) {
  return wrap_(function () {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) throw new Error('別の登録処理が実行中です。少し待ってから再度お試しください。');
    try {
      return registerCore_(p);
    } finally {
      lock.releaseLock();
    }
  });
}

function registerCore_(p) {
  var d = p.draft || {};
  var emailText = validateInput_({ emailText: p.emailText, file: p.file });
  var company = String(d.companyName || '').trim();
  if (!company) throw new Error('企業名を入力してください。');
  var s = readSettings_();
  var profile = getProfile_();

  var dup = duplicateInfo_(emailText, p.file);
  if (dup.allDuplicate) throw new Error('この内容はすでに登録済みです。同じ書類は二重に登録できません。');

  var regId = 'R' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMddHHmmss') + Math.floor(Math.random() * 900 + 100);
  var folders = getCompanyFolders_(company, s, profile);
  var messages = [];

  // 見積書（原本）の保存
  var quoteUrl = '', quoteIsNew = false;
  if (p.file) {
    if (dup.file) {
      quoteUrl = dup.file.url;
      messages.push('見積書は登録済みのため再保存していません。');
    } else {
      var q = saveQuoteFile_(folders.quote, p.file);
      quoteUrl = q.url;
      quoteIsNew = true;
      addLog_('見積書', dup.fileHash, p.file.name, company, q.url, regId);
      messages.push('見積書をGoogle Driveに保存しました。');
    }
  }

  // メール文章（テキストファイル）の保存
  var mailUrl = '', mailIsNew = false;
  if (emailText) {
    if (dup.email) {
      mailUrl = dup.email.url;
      messages.push('メール文章は登録済みのため再保存していません。');
    } else {
      var m = saveEmailText_(folders.mail, { company: company, contactPerson: d.contactPerson, note: d.note, emailText: emailText });
      mailUrl = m.url;
      mailIsNew = true;
      addLog_('メール文章', dup.emailHash, m.name, company, m.url, regId);
      messages.push('メール文章をテキストファイルで保存しました。');
    }
  }

  var info = {
    regId: regId, company: company, contactPerson: d.contactPerson,
    emailText: mailIsNew ? emailText : (emailText ? '（同じメール文章を登録済みのため省略。メール文章URLを参照）' : ''),
    summary: d.summary, confirmationItems: String(d.confirmationItems || '').split('\n'),
    note: d.note, quoteUrl: quoteUrl, mailUrl: mailUrl
  };

  // ① メール・対応履歴
  appendHistoryRow_(info);
  messages.push('「' + SHEET_NAMES.history + '」に登録しました。');

  // ② 見積もり一覧（新しい書類が元になっている場合のみ追加＝重複行を防ぐ）
  var items = (d.items || []).map(function (it) { return demoItem_(it); });
  var itemsFromNewDoc = p.file ? quoteIsNew : mailIsNew;
  var added = 0;
  if (!items.length) {
    messages.push('見積もり情報がないため「' + SHEET_NAMES.quotes + '」には追加していません。');
  } else if (!itemsFromNewDoc) {
    messages.push('見積書が登録済みのため「' + SHEET_NAMES.quotes + '」には追加していません（重複防止）。');
  } else {
    added = appendQuoteRows_(items, info, s, profile);
    messages.push('「' + SHEET_NAMES.quotes + '」に' + added + '件登録しました。');
  }

  return {
    ok: true, regId: regId, company: company, addedItems: added,
    quoteUrl: quoteUrl, mailUrl: mailUrl, folderUrl: folders.company.getUrl(),
    spreadsheetUrl: getSs_().getUrl(), messages: messages
  };
}

/** ③ 比較分析シートの更新（登録の後に画面から呼びます） */
function api_updateComparison() {
  return wrap_(function () {
    var r = rebuildComparison_();
    return { ok: true, rows: r.rows, usedAi: r.usedAi, warning: r.warning };
  });
}
