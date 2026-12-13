/**
 * 入力画面をブラウザで動かして確認する（デモモード・モック環境）
 *   node test/ui-preview.js <出力フォルダ> [scale]
 * google.script.run をローカルのモックサーバーにつないで、①入力 → ②確認 → ③完了 の画面を撮影します。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createGas } = require('./gas-mock');

const outDir = process.argv[2] || path.join(__dirname, 'out');
const scale = Number(process.argv[3] || 1);
fs.mkdirSync(outDir, { recursive: true });

const gas = createGas();
gas.call('setup');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'Index.html'), 'utf8');
const stub = `<script>
window.google = { script: { get run() {
  let ok = () => {}, ng = () => {};
  const runner = new Proxy({}, { get(_, name) {
    if (name === 'withSuccessHandler') return (f) => { ok = f; return runner; };
    if (name === 'withFailureHandler') return (f) => { ng = f; return runner; };
    return (...args) => fetch('/rpc/' + name, { method: 'POST', body: JSON.stringify(args) })
      .then((r) => r.json()).then((r) => setTimeout(() => ok(r), 150)).catch((e) => ng(e));
  } });
  return runner;
} } };
</script>`;

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/rpc/')) {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const name = req.url.slice(5);
      const r = gas.call(name, ...JSON.parse(body));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(r === undefined ? null : r));
    });
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html.replace('<head>', '<head>' + stub));
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: scale });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(url);
  await page.waitForSelector('#modeBadge:not([hidden])');
  await page.click('#btnSample');
  await page.waitForFunction(() => document.getElementById('emailText').value.length > 0);
  await page.setInputFiles('#fileInput', { name: '見積書_みのり米穀.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 demo') });
  await page.fill('#note', '1回目の見積もり');
  await page.screenshot({ path: path.join(outDir, '1_input.png'), fullPage: true });

  await page.click('#btnAnalyze');
  await page.waitForSelector('#confirmModal.show');
  await page.screenshot({ path: path.join(outDir, '2_confirm.png') });

  await page.click('#cfOk');
  await page.waitForSelector('#step2:not([hidden])');
  await page.waitForSelector('#calc0 table');
  await page.screenshot({ path: path.join(outDir, '3_review.png'), fullPage: true });

  // 修正 → 再計算の確認（ゆめぴりかの内容量を入れる）
  await page.fill('#it1_packageKg', '1');
  await page.waitForFunction(() => {
    const t = document.querySelector('#calc1 table');
    return t && !document.querySelector('#calc1 .busy') && /435\.2/.test(t.textContent);
  }, null, { timeout: 5000 });

  await page.click('#btnRegister');
  await page.waitForSelector('#step3:not([hidden])');
  await page.waitForSelector('#cmpStatus .alert');
  await page.screenshot({ path: path.join(outDir, '4_done.png'), fullPage: true });

  // 同じ内容をもう一度 → 重複エラー
  await page.click('#btnNext');
  await page.click('#btnSample'); // 2件目のサンプル
  await page.click('#btnSample'); // 3件目 → 1件目に戻す
  await page.click('#btnSample');
  await page.waitForFunction(() => /みのり/.test(document.getElementById('emailText').value));
  await page.setInputFiles('#fileInput', { name: '見積書_みのり米穀.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 demo') });
  await page.click('#btnAnalyze');
  await page.click('#cfOk');
  await page.waitForSelector('#alertArea .alert.error');
  await page.screenshot({ path: path.join(outDir, '5_duplicate_error.png') });
  const errText = await page.textContent('#alertArea');

  await browser.close();
  server.close();
  console.log('重複時のメッセージ：', errText);
  console.log('ブラウザのエラー：', errors.length ? errors : 'なし');
  console.log('保存先：', outDir);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
