/**
 * Google Drive への保存・ファイル処理
 * ------------------------------------------------------------
 * フォルダ構成：
 *   業務用米調達 / 企業名 / 見積書
 *                        / メール文章
 * ・ファイルの共有設定は変更しません（作成者本人のみ閲覧できる非公開のまま）。
 * ・同じ内容のファイルはハッシュ値（SHA-256）で判定し、二重に保存しません。
 */

var ROOT_FOLDER_PROP = 'ROOT_FOLDER_ID';

function getRootFolder_(s, profile) {
  var name = s.rootFolderName || profile.defaultRootFolder;
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(ROOT_FOLDER_PROP + '_' + profile.key);
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed() && f.getName() === name) return f;
    } catch (e) { /* 削除済みなど → 作り直す */ }
  }
  var folder = getOrCreateFolder_(DriveApp.getRootFolder(), name);
  props.setProperty(ROOT_FOLDER_PROP + '_' + profile.key, folder.getId());
  return folder;
}

function getOrCreateFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return parent.createFolder(name);
}

function safeName_(s) {
  var n = String(s || '').replace(/[\\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim();
  return n ? n.slice(0, 80) : '企業名未設定';
}

function getCompanyFolders_(company, s, profile) {
  var root = getRootFolder_(s, profile);
  var c = getOrCreateFolder_(root, safeName_(company));
  return {
    company: c,
    quote: getOrCreateFolder_(c, '見積書'),
    mail: getOrCreateFolder_(c, 'メール文章')
  };
}

/** 見積書を原本のまま保存 */
function saveQuoteFile_(folder, file) {
  var blob = Utilities.newBlob(Utilities.base64Decode(file.base64), file.mimeType || 'application/octet-stream', file.name);
  var f = folder.createFile(blob);
  return { id: f.getId(), url: f.getUrl(), name: f.getName() };
}

/** メール文章をテキストファイルで保存 */
function saveEmailText_(folder, info) {
  var stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmm');
  var name = stamp + '_' + safeName_(info.company) + '_メール.txt';
  var body = [
    '登録日時：' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'),
    '企業名：' + (info.company || ''),
    '担当者名：' + (info.contactPerson || ''),
    '備考：' + (info.note || ''),
    '----------------------------------------',
    info.emailText
  ].join('\r\n');
  var f = folder.createFile(name, body, MimeType.PLAIN_TEXT);
  return { id: f.getId(), url: f.getUrl(), name: name };
}

// ------------------------------------------------------------
// 重複チェック用のハッシュ
// ------------------------------------------------------------

function sha256Hex_(bytesOrString) {
  var digest = typeof bytesOrString === 'string'
    ? Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytesOrString, Utilities.Charset.UTF_8)
    : Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytesOrString);
  return digest.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

/** 改行や前後の空白の違いでは別物扱いしないよう整えてからハッシュ化 */
function emailHash_(text) {
  var t = String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t　]+$/gm, '').trim();
  return t ? sha256Hex_(t) : '';
}

function fileHash_(file) {
  if (!file || !file.base64) return '';
  return sha256Hex_(Utilities.base64Decode(file.base64));
}

// ------------------------------------------------------------
// Excel / CSV をテキストに変換（AIに渡すため）
// ------------------------------------------------------------

/**
 * Excelは一時的にGoogleスプレッドシートへ変換して読み取り、読み終えたらすぐ削除します。
 * （Drive API の「詳細サービス」を使用。appsscript.json で有効化済み）
 */
function spreadsheetFileToText_(file) {
  var kind = fileKind_(file.mimeType, file.name);
  var bytes = Utilities.base64Decode(file.base64);
  if (kind === 'csv') {
    var csvText = Utilities.newBlob(bytes).getDataAsString('UTF-8');
    if (csvText.indexOf('�') >= 0) csvText = Utilities.newBlob(bytes).getDataAsString('Shift_JIS');
    return csvText.slice(0, 60000);
  }
  var blob = Utilities.newBlob(bytes, file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', file.name);
  var tmpId = null;
  try {
    var created = Drive.Files.create({ name: '一時変換_' + file.name, mimeType: 'application/vnd.google-apps.spreadsheet' }, blob);
    tmpId = created.id;
    var ss = SpreadsheetApp.openById(tmpId);
    var out = [];
    ss.getSheets().forEach(function (sh) {
      var vals = sh.getDataRange().getDisplayValues();
      var lines = vals
        .map(function (row) { return row.join('\t').replace(/\t+$/, ''); })
        .filter(function (line) { return line.trim() !== ''; });
      if (lines.length) out.push('■シート：' + sh.getName() + '\n' + lines.join('\n'));
    });
    return out.join('\n\n').slice(0, 60000);
  } catch (e) {
    throw new Error('Excelファイルを読み取れませんでした。Apps Scriptエディタの「サービス」で「Drive API」が追加されているか確認してください。\n詳細：' + e.message);
  } finally {
    if (tmpId) {
      try { Drive.Files.remove(tmpId); } catch (e1) {
        try { DriveApp.getFileById(tmpId).setTrashed(true); } catch (e2) { /* 無視 */ }
      }
    }
  }
}
