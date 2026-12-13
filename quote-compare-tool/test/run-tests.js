/**
 * ローカル動作確認（node test/run-tests.js）
 * Googleのサービスと OpenAI はモック（偽物）で置き換えて、処理の流れと計算を確認します。
 */
'use strict';
const assert = require('assert');
const { createGas, sheetData } = require('./gas-mock');

let passed = 0;
const results = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    results.push('  ✓ ' + name);
  } catch (e) {
    results.push('  ✗ ' + name + '\n      ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n      '));
    process.exitCode = 1;
  }
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const fakePdf = (tag) => ({ name: `見積書_${tag}.pdf`, mimeType: 'application/pdf', size: 100, base64: b64('%PDF-1.4 fake ' + tag) });

// ============================================================
// 1. 計算（Calc.gs）
// ============================================================
const g0 = createGas();
g0.call('setup');
const S = g0.ctx.readSettings_();
const P = g0.ctx.getProfile_();
const item = (o) => g0.ctx.demoItem_(o);
const calc = (o) => g0.ctx.computeItem_(item(o), S, P);

test('設定シートの初期値（210,000kg・1kg袋・30kg・400円）', () => {
  assert.strictEqual(S.annualQtyKg, 210000);
  assert.strictEqual(S.packageKg, 1);
  assert.strictEqual(S.orderKg, 30);
  assert.strictEqual(S.targetPrice, 400);
  assert.strictEqual(S.goodsTaxRate, 8);
  assert.strictEqual(S.rootFolderName, '業務用米調達');
});

test('1kg単価・税別・送料込みの基本計算', () => {
  const c = calc({ priceValue: 380, pricePerQty: 1, pricePerUnit: 'kg', priceTax: '税別', shippingType: '送料込み', packageKg: 1 });
  assert.strictEqual(c.pricePerKg, 380);
  assert.strictEqual(c.shippingPerKg, 0);
  assert.strictEqual(c.totalPerKg, 380);
  assert.strictEqual(c.annualCost, 380 * 210000);
  assert.strictEqual(c.diffToTarget, -20);
});

test('税込価格を8%で税別に換算', () => {
  const c = calc({ priceValue: 438, pricePerQty: 1, pricePerUnit: '袋', packageKg: 1, priceTax: '税込', shippingType: '送料込み' });
  assert.strictEqual(c.pricePerKg, 405.56);
  assert.ok(c.memo.some((m) => m.includes('税込')));
});

test('1俵(60kg)の価格を1kgあたりに換算し、計算メモに残す', () => {
  const c = calc({ priceValue: 21000, pricePerQty: 1, pricePerUnit: '俵', priceTax: '税別' });
  assert.strictEqual(c.pricePerKg, 350);
  assert.ok(c.memo.some((m) => m.includes('1俵=60kg')));
});

test('5kg袋の袋単価を1kgあたりに換算、包装は×', () => {
  const c = calc({ priceValue: 2250, pricePerQty: 1, pricePerUnit: '袋', packageKg: 5, priceTax: '税別' });
  assert.strictEqual(c.pricePerKg, 450);
  assert.strictEqual(c.checks.find((x) => x.name === '包装').status, '×');
});

test('袋単価で内容量が不明なら1kg単価は未算出', () => {
  const c = calc({ priceValue: 470, pricePerQty: 1, pricePerUnit: '袋', packageKg: null, priceTax: '税込' });
  assert.strictEqual(c.pricePerKg, null);
  assert.ok(c.missing.some((m) => m.includes('1袋あたりの内容量')));
});

test('送料が記載なし → 送料無料扱いにせず、送料込み単価・年間費用は未算出', () => {
  const c = calc({ priceValue: 380, pricePerUnit: 'kg', priceTax: '税別', shippingType: '記載なし' });
  assert.strictEqual(c.shippingPerKg, null);
  assert.strictEqual(c.totalPerKg, null);
  assert.strictEqual(c.annualCost, null);
  assert.ok(c.annualCostText.startsWith('未算出'));
  assert.ok(c.annualCostText.includes('79,800,000'), c.annualCostText); // 参考：商品代のみ
  assert.ok(c.missing.includes('送料'));
  assert.strictEqual(c.checks.find((x) => x.name === '価格').status, '未確認');
});

test('送料が1配送あたり → 1回30kg発注で試算し、試算と明記', () => {
  const c = calc({ priceValue: 360, pricePerUnit: 'kg', priceTax: '税別', shippingType: '別途（金額あり）', shippingValue: 1500, shippingPerQty: 1, shippingPerUnit: '配送1回', shippingTax: '税別' });
  assert.strictEqual(c.shippingPerKg, 50);
  assert.strictEqual(c.totalPerKg, 410);
  assert.strictEqual(c.totalIsEstimate, true);
  assert.ok(c.annualCostText.startsWith('試算'));
  assert.strictEqual(c.checks.find((x) => x.name === '価格').status, '×');
  assert.ok(c.checks.find((x) => x.name === '価格').detail.includes('試算'));
});

test('1配送あたりの送料は、最小発注数量が30kgより大きければその数量で試算', () => {
  const c = calc({ priceValue: 360, pricePerUnit: 'kg', priceTax: '税別', shippingType: '別途（金額あり）', shippingValue: 3000, shippingPerUnit: '配送1回', shippingTax: '税別', minOrderValue: 60, minOrderUnit: 'kg' });
  assert.strictEqual(c.shippingPerKg, 50);
});

test('送料が1ケース(10kg)あたり税込 → 10%で税別換算', () => {
  const c = calc({ priceValue: 300, pricePerUnit: 'kg', priceTax: '税別', shippingType: '別途（金額あり）', shippingValue: 550, shippingPerQty: 1, shippingPerUnit: 'ケース', caseKg: 10, shippingTax: '税込' });
  assert.strictEqual(c.shippingPerKg, 50);
  assert.strictEqual(c.totalPerKg, 350);
});

test('数値の表記ゆれ（全角・カンマ・円）を読み取れる', () => {
  assert.strictEqual(g0.ctx.toNum_('１，２００円'), 1200);
  assert.strictEqual(g0.ctx.toNum_('¥21,600'), 21600);
  assert.strictEqual(g0.ctx.toNum_('約200'), null);
  assert.strictEqual(g0.ctx.toNum_(''), null);
});

test('供給量（t→kg）と発注単位の適合判定', () => {
  const c = calc({ annualSupplyValue: 250, annualSupplyUnit: 't', minOrderValue: 30, minOrderUnit: '袋', packageKg: 1 });
  assert.strictEqual(c.annualSupplyKg, 250000);
  assert.strictEqual(c.checks.find((x) => x.name === '供給量').status, '○');
  assert.strictEqual(c.minOrderKg, 30);
  assert.strictEqual(c.checks.find((x) => x.name === '発注単位').status, '○');
});

test('情報不足は「未確認」・矛盾は「要確認」として未確認事項に入る', () => {
  const c = calc({ conflicts: '単価がメール360円・見積書365円' });
  ['産地', '納期', '支払い条件', '各施設への直接配送の可否', '年間供給可能数量'].forEach((m) => assert.ok(c.missing.includes(m), m));
  assert.ok(c.missing.some((m) => m.startsWith('要確認：')));
});

// ============================================================
// 2. デモモードで一連の流れ（解析 → 登録 → 比較分析）
// ============================================================
const g = createGas();
g.call('setup');
const samples = g.call('api_getSamples').samples;

test('初期設定で3シート＋設定シートが作られ、Driveにフォルダができる', () => {
  const names = g.active.getSheets().map((s) => s.getName());
  assert.deepStrictEqual(names.slice(0, 4), ['メール・対応履歴', '見積もり一覧', '比較分析', '設定']);
  assert.ok(names.includes('登録ログ'));
  assert.ok(!names.includes('シート1'));
  assert.ok(g.active.getSheetByName('登録ログ').isSheetHidden());
  assert.strictEqual(g.drive.root._children[0]._name, '業務用米調達');
});

test('APIキーがなければデモモード', () => {
  const r = g.call('api_getInitData');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.mode, 'demo');
  assert.ok(r.conditions.includes('210,000kg'));
});

test('入力が空ならエラー', () => {
  const r = g.call('api_analyze', { companyName: '', emailText: '  ', note: '', file: null });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes('どちらか'));
});

test('非対応のファイル形式はエラー', () => {
  const r = g.call('api_analyze', { emailText: '', file: { name: 'a.docx', mimeType: 'application/msword', base64: b64('x') } });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes('対応していません'));
});

let regA;
test('サンプルA（メール＋見積書PDF）：解析 → 確認 → 登録', () => {
  const pdf = fakePdf('A');
  const a = g.call('api_analyze', { companyName: '', emailText: samples[0].email, note: '1回目の見積もり', file: pdf });
  assert.strictEqual(a.ok, true, a.error);
  assert.strictEqual(a.mode, 'demo');
  assert.strictEqual(a.draft.companyName, '株式会社みのり米穀（架空）');
  assert.strictEqual(a.draft.items.length, 2);
  assert.strictEqual(a.calcs[0].pricePerKg, 405.56);
  assert.ok(a.warnings[0].includes('デモモード'));

  regA = g.call('api_register', { draft: a.draft, emailText: samples[0].email, file: pdf });
  assert.strictEqual(regA.ok, true, regA.error);
  assert.strictEqual(regA.addedItems, 2);

  // Drive：業務用米調達/企業名/見積書・メール文章
  const root = g.drive.root._children[0];
  const co = root._children.find((c) => c._name === '株式会社みのり米穀（架空）');
  assert.ok(co, '企業フォルダ');
  const qf = co._children.find((c) => c._name === '見積書');
  const mf = co._children.find((c) => c._name === 'メール文章');
  assert.strictEqual(qf._files.length, 1);
  assert.strictEqual(qf._files[0].getName(), '見積書_A.pdf');
  assert.strictEqual(qf._files[0].getBytes().toString('utf8'), '%PDF-1.4 fake A', '原本のまま保存');
  assert.strictEqual(mf._files.length, 1);
  assert.ok(mf._files[0].getName().endsWith('_株式会社みのり米穀（架空）_メール.txt'));
  assert.ok(mf._files[0].getBytes().toString('utf8').includes('みのり米穀'));

  const hist = sheetData(g, 'メール・対応履歴');
  assert.strictEqual(hist.length, 2);
  assert.strictEqual(hist[1][1], '株式会社みのり米穀（架空）');
  assert.strictEqual(hist[1][2], '山本');
  assert.ok(hist[1][3].includes('お見積り申し上げます'));
  assert.ok(hist[1][5].includes('・各施設の納品可能な曜日'));
  assert.strictEqual(hist[1][6], regA.quoteUrl);

  const q = sheetData(g, '見積もり一覧');
  assert.strictEqual(q.length, 3);
  assert.strictEqual(q[1][2], '新潟県産コシヒカリ（令和7年産・精米）');
  assert.strictEqual(q[1][6], 405.56);
  assert.strictEqual(q[1][8], 405.56);
  assert.strictEqual(q[1][14], regA.quoteUrl);
  assert.strictEqual(q[1][18], '○');
  assert.strictEqual(q[2][6], '未確認', 'ゆめぴりかは袋の内容量不明');
});

test('同じメール＋同じ見積書は二重登録できない', () => {
  const r = g.call('api_analyze', { emailText: samples[0].email, file: fakePdf('A') });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes('すでに登録済み'));
});

test('同じ見積書＋新しいメール：見積書は再保存せず、見積もり一覧にも追加しない', () => {
  const email = samples[0].email + '\n\n（追伸）納品曜日は月・木を希望します。';
  const a = g.call('api_analyze', { emailText: email, file: fakePdf('A') });
  assert.strictEqual(a.ok, true, a.error);
  assert.ok(a.warnings.some((w) => w.includes('この見積書は') && w.includes('登録済み')));
  const r = g.call('api_register', { draft: a.draft, emailText: email, file: fakePdf('A') });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.addedItems, 0);
  assert.strictEqual(r.quoteUrl, regA.quoteUrl, '既存のURLを再利用');
  const co = g.drive.root._children[0]._children.find((c) => c._name === '株式会社みのり米穀（架空）');
  assert.strictEqual(co._children.find((c) => c._name === '見積書')._files.length, 1);
  assert.strictEqual(co._children.find((c) => c._name === 'メール文章')._files.length, 2);
  assert.strictEqual(sheetData(g, '見積もり一覧').length, 3);
  assert.strictEqual(sheetData(g, 'メール・対応履歴').length, 3);
});

test('サンプルB・C（メールのみ）を登録', () => {
  [1, 2].forEach((i) => {
    const a = g.call('api_analyze', { emailText: samples[i].email, file: null });
    assert.strictEqual(a.ok, true, a.error);
    const r = g.call('api_register', { draft: a.draft, emailText: samples[i].email, file: null });
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.quoteUrl, '');
  });
  assert.strictEqual(sheetData(g, '見積もり一覧').length, 5);
});

test('見積書のみ（メールなし）でも登録できる', () => {
  const file = fakePdf('only');
  const a = g.call('api_analyze', { companyName: 'テスト商店', emailText: '', file });
  assert.strictEqual(a.ok, true, a.error);
  assert.strictEqual(a.draft.companyName, 'テスト商店');
  const r = g.call('api_register', { draft: a.draft, emailText: '', file });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.mailUrl, '');
  const hist = sheetData(g, 'メール・対応履歴');
  assert.strictEqual(hist[hist.length - 1][3], '（メール文章なし）');
});

test('確認画面で修正 → 再計算（api_recalc）', () => {
  const r = g.call('api_recalc', [item({ priceValue: '4,200', pricePerQty: '10', pricePerUnit: 'kg', priceTax: '税別', shippingType: '無料' })]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.calcs[0].totalPerKg, 420);
  assert.strictEqual(r.calcs[0].diffToTarget, 20);
});

test('比較分析シート（AI未使用＝自動集計）を作成', () => {
  // テスト商店の行は比較対象から外す（「比較対象」列を×に）
  const q = sheetData(g, '見積もり一覧');
  q[q.length - 1][18] = '×';
  const r = g.call('api_updateComparison');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.rows, 4);
  assert.strictEqual(r.usedAi, false);
  const c = sheetData(g, '比較分析');
  const header = c[4];
  assert.strictEqual(header[0], '企業名');
  const rows = c.slice(5, 9);
  const sakura = rows.find((x) => String(x[0]).startsWith('さくら'));
  assert.strictEqual(sakura[3], 410);
  assert.strictEqual(sakura[4], 410 * 210000);
  assert.strictEqual(sakura[5], 10);
  const taka = rows.find((x) => String(x[0]).startsWith('有限会社たかはし'));
  assert.strictEqual(taka[2], 350);
  assert.strictEqual(taka[3], '未確認');
  assert.ok(String(taka[4]).startsWith('未算出'));
  const text = c.map((r) => r.join(' ')).join('\n');
  ['■ 全体の比較分析結果', '■ 有力な仕入先候補とその理由', '■ 現時点での課題', '■ 各企業に追加で確認すべき事項'].forEach((h) => assert.ok(text.includes(h), h));
  assert.ok(!text.includes('テスト商店'), '比較対象×は除外');
});

test('設定を変更すると比較分析に反映（目標価格420円）', () => {
  const st = sheetData(g, '設定').filter(Boolean);
  const row = st.find((r) => r[0] === '目標価格（円/kg・税別・送料込み）');
  row[1] = 420;
  g.call('api_updateComparison');
  const c = sheetData(g, '比較分析');
  const sakura = c.filter(Boolean).find((x) => String(x[0]).startsWith('さくら'));
  assert.strictEqual(sakura[5], -10);
  row[1] = 400;
});

// ============================================================
// 3. OpenAI 連携（通信部分はモック）
// ============================================================
function openAiOk(obj) {
  return { code: 200, body: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(obj) }] }] } };
}
const extraction = {
  companyName: '北の大地ライス株式会社', contactPerson: '鈴木', summary: '要約', confirmationItems: ['納品時間'],
  items: [Object.assign(g0.ctx.demoItem_({}), { productName: 'ゆめぴりか', packageKg: 1, priceValue: 390, pricePerQty: 1, pricePerUnit: 'kg', priceTax: '税別', shippingType: '無料', source: '見積書' })]
};
const gai = createGas({
  fetch: (url, params, body) => {
    if (body.text.format.name === 'quote_extraction') return openAiOk(extraction);
    return openAiOk({ rows: [{ id: 'r2', merits: '・安い', demerits: '・未確認多い', evaluation: '評価文' }], overall: '全体', candidates: '候補', issues: '課題', questions: [{ company: '北の大地ライス株式会社', items: '・納期' }] });
  }
});
gai.call('setup');
gai.props.OPENAI_API_KEY = 'sk-test-0000000000000000000000000000';

test('APIキーがあればOpenAIモード', () => {
  assert.strictEqual(gai.call('api_getInitData').mode, 'openai');
});

test('PDFは input_file、指示文に計算禁止・推測禁止を含め、store:false で送信', () => {
  const a = gai.call('api_analyze', { emailText: 'メール本文', file: fakePdf('X') });
  assert.strictEqual(a.ok, true, a.error);
  assert.strictEqual(a.draft.companyName, '北の大地ライス株式会社');
  assert.strictEqual(a.calcs[0].totalPerKg, 390);
  const req = gai.fetchLog[0];
  assert.strictEqual(req.url, 'https://api.openai.com/v1/responses');
  assert.strictEqual(req.params.headers.Authorization, 'Bearer sk-test-0000000000000000000000000000');
  assert.strictEqual(req.body.store, false);
  assert.strictEqual(req.body.text.format.type, 'json_schema');
  assert.strictEqual(req.body.text.format.strict, true);
  const parts = req.body.input[0].content;
  assert.strictEqual(parts[1].type, 'input_file');
  assert.ok(parts[1].file_data.startsWith('data:application/pdf;base64,'));
  assert.ok(req.body.instructions.includes('計算・換算は一切しない'));
  assert.ok(req.body.instructions.includes('推測'));
  // strict スキーマ：全プロパティが required になっていること
  const it = req.body.text.format.schema.properties.items.items;
  assert.deepStrictEqual(it.required.slice().sort(), Object.keys(it.properties).sort());
});

test('画像は input_image で送信', () => {
  gai.fetchLog.length = 0;
  const a = gai.call('api_analyze', { emailText: '', file: { name: 'q.png', mimeType: 'image/png', base64: b64('png') } });
  assert.strictEqual(a.ok, true, a.error);
  assert.strictEqual(gai.fetchLog[0].body.input[0].content[1].type, 'input_image');
});

test('Excelはテキストに変換して送信し、一時ファイルを削除', () => {
  gai.fetchLog.length = 0;
  const before = Object.keys(gai.spreadsheets).length;
  const a = gai.call('api_analyze', { emailText: '', file: { name: '見積.xlsx', mimeType: '', base64: b64('品名,単価\nゆめぴりか,390') } });
  assert.strictEqual(a.ok, true, a.error);
  const parts = gai.fetchLog[0].body.input[0].content;
  assert.strictEqual(parts.length, 1);
  assert.ok(parts[0].text.includes('ゆめぴりか\t390'));
  assert.strictEqual(Object.keys(gai.spreadsheets).length, before, '一時ファイル削除');
});

test('OpenAIで登録 → 比較分析の文章をAIが作成', () => {
  const a = gai.call('api_analyze', { emailText: 'メール本文2', file: null });
  const r = gai.call('api_register', { draft: a.draft, emailText: 'メール本文2', file: null });
  assert.strictEqual(r.ok, true, r.error);
  const c = gai.call('api_updateComparison');
  assert.strictEqual(c.ok, true, c.error);
  assert.strictEqual(c.usedAi, true);
  const cmpReq = gai.fetchLog[gai.fetchLog.length - 1].body;
  assert.ok(cmpReq.instructions.includes('新しい金額の計算をしない'));
  assert.ok(cmpReq.input[0].content[0].text.includes('"送料込み単価_税別": 390'));
  const data = sheetData(gai, '比較分析');
  assert.ok(data.some((row) => row[10] === '評価文'));
});

test('APIキーが無効（401）なら分かりやすい日本語エラー', () => {
  const gx = createGas({ fetch: () => ({ code: 401, body: { error: { message: 'Incorrect API key provided' } } }) });
  gx.call('setup');
  gx.props.OPENAI_API_KEY = 'sk-test-0000000000000000000000000000';
  const r = gx.call('api_analyze', { emailText: 'x', file: null });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes('APIキーが正しくない'));
});

test('比較分析のAIが失敗しても、自動集計の文章で作成して警告を返す', () => {
  const gx = createGas({ fetch: (u, p, body) => (body.text.format.name === 'quote_extraction' ? openAiOk(extraction) : { code: 500, body: 'oops' }) });
  gx.call('setup');
  gx.props.OPENAI_API_KEY = 'sk-test-0000000000000000000000000000';
  const a = gx.call('api_analyze', { emailText: 'x', file: null });
  gx.call('api_register', { draft: a.draft, emailText: 'x', file: null });
  const c = gx.call('api_updateComparison');
  assert.strictEqual(c.ok, true);
  assert.strictEqual(c.usedAi, false);
  assert.ok(c.warning.includes('自動集計'));
});

test('「設定」でAIの利用＝OpenAIなのにキーがない場合はエラーで案内', () => {
  const gx = createGas();
  gx.call('setup');
  sheetData(gx, '設定').find((r) => r[0] === 'AIの利用')[1] = 'OpenAI';
  const r = gx.call('api_getInitData');
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes('APIキーが登録されていません'));
});

console.log(results.join('\n'));
console.log(`\n${passed}/${results.length} passed`);

if (process.argv.includes('--dump')) {
  console.log('\n===== 比較分析シート（デモ）=====');
  sheetData(g, '比較分析').forEach((r) => console.log(r.map((v) => String(v).replace(/\n/g, ' | ')).join('\t')));
}
