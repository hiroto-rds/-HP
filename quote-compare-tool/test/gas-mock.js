/**
 * Google Apps Script の簡易モック（ローカル動作確認用）
 * 本物のGoogleサービスには接続しません。src/*.gs を Node の vm 上で動かします。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

function chain(impl) {
  const p = new Proxy(impl, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol') return undefined;
      return () => p; // 書式設定系のメソッドは何もしない
    }
  });
  return p;
}

let idSeq = 1;
const nextId = (p) => `${p}_${idSeq++}`;

// ---------------- Spreadsheet ----------------
function makeSheet(ss, name) {
  const sh = {
    _name: name, _data: [], _hidden: false, _merges: 0,
    getName: () => sh._name,
    getLastRow: () => {
      for (let r = sh._data.length; r > 0; r--) {
        if ((sh._data[r - 1] || []).some((v) => v !== '' && v !== null && v !== undefined)) return r;
      }
      return 0;
    },
    getLastColumn: () => Math.max(0, ...sh._data.map((r) => r.length)),
    getMaxRows: () => Math.max(1000, sh._data.length),
    getMaxColumns: () => 26,
    getRange: (r, c, nr, nc) => makeRange(sh, r, c, nr || 1, nc || 1),
    getDataRange: () => makeRange(sh, 1, 1, Math.max(1, sh.getLastRow()), Math.max(1, sh.getLastColumn())),
    appendRow: (row) => { sh._data[sh.getLastRow()] = row.slice(); return sh; },
    clear: () => { sh._data = []; return sh; },
    hideSheet: () => { sh._hidden = true; return sh; },
    isSheetHidden: () => sh._hidden
  };
  return chain(sh);
}

function makeRange(sh, r, c, nr, nc) {
  const get = (i, j) => {
    const row = sh._data[r - 1 + i] || [];
    const v = row[c - 1 + j];
    return v === undefined || v === null ? '' : v;
  };
  const impl = {
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => get(i, j))),
    getDisplayValues: () => impl.getValues().map((row) => row.map((v) => (v instanceof Date ? v.toISOString() : String(v)))),
    getValue: () => get(0, 0),
    setValues: (vals) => {
      if (vals.length !== nr || vals.some((row) => row.length !== nc)) {
        throw new Error(`setValues size mismatch: range ${nr}x${nc}, data ${vals.length}x${vals[0] && vals[0].length}`);
      }
      vals.forEach((row, i) => row.forEach((v, j) => {
        const rr = r - 1 + i;
        sh._data[rr] = sh._data[rr] || [];
        for (let k = 0; k < c - 1 + j; k++) if (sh._data[rr][k] === undefined) sh._data[rr][k] = '';
        sh._data[rr][c - 1 + j] = v;
      }));
      return p;
    },
    setValue: (v) => impl.setValues([[v]]),
    merge: () => { sh._merges++; return p; },
    getNumRows: () => nr
  };
  const p = chain(impl);
  return p;
}

function makeSpreadsheet(id, name) {
  const ss = {
    _id: id, _name: name, _sheets: [], _active: null,
    getId: () => id,
    getName: () => name,
    getUrl: () => `https://docs.google.com/spreadsheets/d/${id}/edit`,
    getSheets: () => ss._sheets.slice(),
    getSheetByName: (n) => ss._sheets.find((s) => s.getName() === n) || null,
    insertSheet: (n) => { const s = makeSheet(ss, n); ss._sheets.push(s); return s; },
    deleteSheet: (s) => { ss._sheets = ss._sheets.filter((x) => x !== s); },
    setActiveSheet: (s) => { ss._active = s; return s; },
    moveActiveSheet: (pos) => {
      ss._sheets = ss._sheets.filter((x) => x !== ss._active);
      ss._sheets.splice(pos - 1, 0, ss._active);
    }
  };
  return chain(ss);
}

// ---------------- Drive ----------------
function makeDrive() {
  const files = {};
  const folders = {};
  function makeFile(name, bytes, mime, parent) {
    const id = nextId('file');
    const f = {
      _name: name, _bytes: bytes, _mime: mime, _parent: parent, _trashed: false,
      getId: () => id, getName: () => f._name, getUrl: () => `https://drive.google.com/file/d/${id}/view`,
      setTrashed: (t) => { f._trashed = t; return f; }, isTrashed: () => f._trashed,
      getMimeType: () => mime, getBytes: () => bytes
    };
    files[id] = f;
    return f;
  }
  function makeFolder(name, parent) {
    const id = nextId('folder');
    const fo = {
      _name: name, _parent: parent, _children: [], _files: [], _trashed: false,
      getId: () => id, getName: () => fo._name, isTrashed: () => fo._trashed,
      getUrl: () => `https://drive.google.com/drive/folders/${id}`,
      getFoldersByName: (n) => {
        const list = fo._children.filter((c) => c._name === n);
        let i = 0;
        return { hasNext: () => i < list.length, next: () => list[i++] };
      },
      createFolder: (n) => { const c = makeFolder(n, fo); fo._children.push(c); return c; },
      createFile: (a, content, mime) => {
        let f;
        if (typeof a === 'string') f = makeFile(a, Buffer.from(content, 'utf8'), mime, fo);
        else f = makeFile(a.getName(), Buffer.from(a.getBytes().map((b) => (b + 256) % 256)), a.getContentType(), fo);
        fo._files.push(f);
        return f;
      }
    };
    folders[id] = fo;
    return fo;
  }
  const root = makeFolder('マイドライブ', null);
  return {
    files, folders, root,
    DriveApp: {
      getRootFolder: () => root,
      getFolderById: (id) => { if (!folders[id]) throw new Error('not found'); return folders[id]; },
      getFileById: (id) => { if (!files[id]) throw new Error('not found'); return files[id]; }
    }
  };
}

function toSigned(buf) { return Array.from(buf).map((b) => (b > 127 ? b - 256 : b)); }

function makeBlob(data, mime, name) {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data.map((b) => (b + 256) % 256));
  const blob = {
    _name: name || '', _mime: mime || '',
    getBytes: () => toSigned(buf),
    getDataAsString: (cs) => {
      if (cs && /shift_jis/i.test(cs)) return new TextDecoder('shift_jis').decode(buf);
      return new TextDecoder('utf-8').decode(buf);
    },
    getContentType: () => blob._mime,
    getName: () => blob._name,
    setName: (n) => { blob._name = n; return blob; }
  };
  return blob;
}

function formatDate(date, tz, fmt) {
  const parts = {};
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(date).forEach((p) => { parts[p.type] = p.value; });
  if (parts.hour === '24') parts.hour = '00';
  return fmt.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
    .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
}

/**
 * GAS環境を作成し、src の .gs を読み込む
 * @param {{fetch?:Function}} opts
 */
function createGas(opts = {}) {
  const srcDir = path.join(__dirname, '..', 'src');
  const spreadsheets = {};
  const active = makeSpreadsheet('ss_main', 'AI見積もり比較');
  active.insertSheet('シート1');
  spreadsheets[active.getId()] = active;
  const drive = makeDrive();
  const props = {};
  const fetchLog = [];
  const alerts = [];

  const ctx = {
    console: { log() {}, error() {}, warn() {} },
    Logger: { log() {} },
    JSON, Math, Date, Object, Array, String, Number, RegExp, Error, isFinite, parseFloat, parseInt,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => active,
      openById: (id) => { if (!spreadsheets[id]) throw new Error('spreadsheet not found ' + id); return spreadsheets[id]; },
      newDataValidation: () => chain({ build: () => ({}) }),
      getUi: () => ({
        alert: (m) => { alerts.push(m); },
        createMenu: () => chain({}),
        ButtonSet: {}, Button: {}
      })
    },
    DriveApp: drive.DriveApp,
    Drive: {
      Files: {
        create: (meta, blob) => {
          // Excel→スプレッドシート変換の代わりに、テスト用のCSV風テキストを表として読み込む
          const id = nextId('tmpss');
          const ss = makeSpreadsheet(id, meta.name);
          const sh = ss.insertSheet('見積書');
          blob.getDataAsString().split('\n').forEach((line) => sh.appendRow(line.split(',')));
          spreadsheets[id] = ss;
          return { id };
        },
        remove: (id) => { delete spreadsheets[id]; }
      }
    },
    Utilities: {
      base64Decode: (s) => toSigned(Buffer.from(s, 'base64')),
      base64Encode: (b) => Buffer.from(b.map((x) => (x + 256) % 256)).toString('base64'),
      newBlob: makeBlob,
      computeDigest: (alg, value) => {
        const buf = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value.map((b) => (b + 256) % 256));
        return toSigned(crypto.createHash('sha256').update(buf).digest());
      },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      formatDate,
      sleep: () => {}
    },
    MimeType: { PLAIN_TEXT: 'text/plain', GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; }
      })
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getScriptTimeZone: () => 'Asia/Tokyo' },
    ScriptApp: { getService: () => ({ getUrl: () => null }) },
    HtmlService: {
      createHtmlOutputFromFile: (n) => chain({ getContent: () => fs.readFileSync(path.join(srcDir, n + '.html'), 'utf8') })
    },
    UrlFetchApp: {
      fetch: (url, params) => {
        fetchLog.push({ url, params, body: JSON.parse(params.payload) });
        if (!opts.fetch) throw new Error('UrlFetchApp is not mocked');
        const r = opts.fetch(url, params, JSON.parse(params.payload));
        return { getResponseCode: () => r.code, getContentText: () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) };
      }
    }
  };
  vm.createContext(ctx);
  fs.readdirSync(srcDir).filter((f) => f.endsWith('.gs')).sort().forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(srcDir, f), 'utf8'), ctx, { filename: f });
  });
  // google.script.run と同じく、値はJSONでやり取りされる前提で確認する
  const call = (name, ...args) => {
    const r = ctx[name](...JSON.parse(JSON.stringify(args)));
    return r === undefined ? r : JSON.parse(JSON.stringify(r));
  };
  return { ctx, call, active, drive, props, fetchLog, alerts, spreadsheets };
}

function sheetData(gas, name) {
  const sh = gas.active.getSheetByName(name);
  return sh ? sh._data : null;
}

module.exports = { createGas, sheetData };
