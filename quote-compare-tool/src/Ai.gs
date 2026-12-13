/**
 * AI連携（OpenAI Responses API）
 * ------------------------------------------------------------
 * ・APIキーは「スクリプト プロパティ」に保存し、コードや画面には表示しません。
 * ・AIには「原文からの抜き出し」と「文章の作成」だけを任せ、計算はさせません（Calc.gs で計算）。
 * ・送信時に store:false を指定し、OpenAI側に応答を保存しないよう依頼しています。
 */

var OPENAI_ENDPOINT = 'https://api.openai.com/v1/responses';
var API_KEY_PROP = 'OPENAI_API_KEY';

function getApiKey_() {
  return PropertiesService.getScriptProperties().getProperty(API_KEY_PROP) || '';
}

/** 'openai' か 'demo' を返す */
function resolveAiMode_(s) {
  var hasKey = !!getApiKey_();
  if (s.aiMode === 'デモ') return 'demo';
  if (s.aiMode === 'OpenAI') {
    if (!hasKey) throw new Error('「設定」シートでAIの利用が「OpenAI」になっていますが、APIキーが登録されていません。スプレッドシートのメニュー「見積もり比較ツール」→「OpenAI APIキーを設定」から登録してください。');
    return 'openai';
  }
  return hasKey ? 'openai' : 'demo';
}

// ------------------------------------------------------------
// 見積もりの抽出
// ------------------------------------------------------------

function nStr_() { return { type: ['string', 'null'] }; }
function nNum_() { return { type: ['number', 'null'] }; }
function en_(list) { return { type: 'string', enum: list }; }

function extractionSchema_() {
  var itemProps = {
    productName: nStr_(),
    origin: nStr_(),
    packageSpec: nStr_(),
    packageKg: nNum_(),
    caseKg: nNum_(),
    priceText: nStr_(),
    priceValue: nNum_(),
    pricePerQty: nNum_(),
    pricePerUnit: en_(CHOICES.priceUnit),
    priceTax: en_(CHOICES.tax),
    shippingText: nStr_(),
    shippingType: en_(CHOICES.shippingType),
    shippingValue: nNum_(),
    shippingPerQty: nNum_(),
    shippingPerUnit: en_(CHOICES.shippingUnit),
    shippingTax: en_(CHOICES.tax),
    minOrderText: nStr_(),
    minOrderValue: nNum_(),
    minOrderUnit: en_(CHOICES.qtyUnit),
    annualSupplyText: nStr_(),
    annualSupplyValue: nNum_(),
    annualSupplyUnit: en_(CHOICES.qtyUnit),
    leadTime: nStr_(),
    deliveryTerms: nStr_(),
    directDelivery: en_(CHOICES.yesNo),
    nationwide: en_(CHOICES.nationwide),
    paymentTerms: nStr_(),
    remarks: nStr_(),
    source: en_(['メール', '見積書', 'メールと見積書']),
    conflicts: nStr_()
  };
  return {
    type: 'object',
    additionalProperties: false,
    required: ['companyName', 'contactPerson', 'summary', 'confirmationItems', 'items'],
    properties: {
      companyName: nStr_(),
      contactPerson: nStr_(),
      summary: { type: 'string' },
      confirmationItems: { type: 'array', items: { type: 'string' } },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: Object.keys(itemProps),
          properties: itemProps
        }
      }
    }
  };
}

function extractionInstructions_(profile, s) {
  return [
    'あなたは' + profile.label + 'の仕入れ担当者を補助するアシスタントです。',
    '仕入先から受け取ったメール文章と見積書の内容を読み取り、指定のJSON形式で項目を抜き出してください。',
    '',
    '【厳守するルール】',
    '1. 原文に書かれている情報だけを使い、推測や一般論で補わないこと。記載がない項目は null（文字列・数値）または「不明」「記載なし」を選ぶ。',
    '2. 計算・換算は一切しないこと。数値は原文の数字をそのまま転記する（カンマは除く）。例：「1俵(60kg) 21,600円」→ priceValue=21600, pricePerQty=1, pricePerUnit="俵"。「5kg袋 2,250円」→ priceValue=2250, pricePerQty=1, pricePerUnit="袋", packageKg=5。「@420円/kg」→ priceValue=420, pricePerQty=1, pricePerUnit="kg"。',
    '3. packageKg は1袋の内容量（kg）、caseKg は1ケースの内容量（kg）が原文に明記されている場合のみ数値を入れる。g表記なら kg の数値にしてよい（例：500g→0.5）。',
    '4. 複数の商品・銘柄・規格がある場合は、商品ごとに items を分ける。数量によって単価が変わる場合も条件ごとに分け、条件を remarks に書く。',
    '5. 税区分（priceTax / shippingTax）は「税別」「税抜」「外税」なら税別、「税込」「内税」なら税込、記載がなければ「不明」。',
    '6. 送料（shippingType）：単価に送料が含まれると明記→「送料込み」／送料無料と明記→「無料」（条件付きなら条件を shippingText に）／別途で金額あり→「別途（金額あり）」（shippingValue・shippingPerQty・shippingPerUnit を入れる。1回の配送ごとなら shippingPerUnit="配送1回"）／別途だが金額なし→「別途（金額不明）」／記載なし→「記載なし」。記載がないのに「送料込み」「無料」にしないこと。',
    '7. 最小発注数量・年間供給可能数量は、原文の数字と単位をそのまま（例：「年間200トン」→ annualSupplyValue=200, annualSupplyUnit="t"）。原文の表現は minOrderText / annualSupplyText にも残す。',
    '8. directDelivery は各施設（各拠点）への直接配送の可否、nationwide は全国への配送の可否。明記がなければ「不明」。',
    '9. メール文章と見積書で内容が食い違う場合（価格・規格・条件など）は、該当商品の conflicts に両方の記載を書き、confirmationItems にも「要確認」として追加する。',
    '10. source はその商品情報の出どころ（メール／見積書／メールと見積書）。',
    '11. summary はメールでの回答内容を日本語で3〜5行に要約（メールがなければ見積書の要点）。confirmationItems は「先方への確認が必要なこと」「先方から求められている対応」を箇条書きの文字列で。',
    '12. companyName は仕入先（見積もりを出した会社）の正式名称、contactPerson は仕入先の担当者名。当社側（宛先）の名前と取り違えないこと。',
    '13. 見積もり情報が何もない場合、items は空配列にする。',
    '',
    '【品目の補足】',
    profile.aiHint,
    '',
    '【参考：当社の調達条件（抽出の判断材料。抽出結果に混ぜないこと）】',
    conditionsText_(s)
  ].join('\n');
}

/**
 * メール文章・見積書をAIで解析
 * @param {{emailText:string, companyName:string, note:string, file:Object|null, fileText:string|null}} input
 */
function extractWithOpenAi_(input, s, profile) {
  var parts = [];
  var text = [];
  if (input.companyName) text.push('【入力された企業名（参考）】' + input.companyName);
  if (input.note) text.push('【当社担当者の備考（参考）】' + input.note);
  text.push('【メール文章】\n' + (input.emailText ? input.emailText : '（なし）'));
  if (input.fileText) {
    text.push('【見積書（' + input.file.name + '）の内容（表計算ファイルをテキスト化したもの）】\n' + input.fileText);
  } else if (!input.file) {
    text.push('【見積書】（なし）');
  } else {
    text.push('【見積書】添付ファイル「' + input.file.name + '」を参照してください。');
  }
  parts.push({ type: 'input_text', text: text.join('\n\n') });

  if (input.file && !input.fileText) {
    var kind = fileKind_(input.file.mimeType, input.file.name);
    if (kind === 'pdf') {
      parts.push({ type: 'input_file', filename: input.file.name, file_data: 'data:application/pdf;base64,' + input.file.base64 });
    } else if (kind === 'image') {
      parts.push({ type: 'input_image', image_url: 'data:' + input.file.mimeType + ';base64,' + input.file.base64, detail: 'high' });
    }
  }

  var result = callOpenAi_(s.aiModel, extractionInstructions_(profile, s), parts, extractionSchema_(), 'quote_extraction');
  return result;
}

// ------------------------------------------------------------
// 比較分析の文章
// ------------------------------------------------------------

function compareSchema_() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['rows', 'overall', 'candidates', 'issues', 'questions'],
    properties: {
      rows: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'merits', 'demerits', 'evaluation'],
          properties: {
            id: { type: 'string' },
            merits: { type: 'string' },
            demerits: { type: 'string' },
            evaluation: { type: 'string' }
          }
        }
      },
      overall: { type: 'string' },
      candidates: { type: 'string' },
      issues: { type: 'string' },
      questions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['company', 'items'],
          properties: { company: { type: 'string' }, items: { type: 'string' } }
        }
      }
    }
  };
}

function compareInstructions_(profile, s) {
  return [
    'あなたは' + profile.label + 'の調達担当者を補助するアシスタントです。',
    '登録済みの見積もりデータ（金額はプログラムで計算済み）をもとに、各見積もりのメリット・デメリット・総合評価と、全体のまとめを日本語で書いてください。',
    '',
    '【厳守するルール】',
    '1. 新しい金額の計算をしないこと。金額に触れる場合は、データにある数値をそのまま引用する。',
    '2. データに無い情報を推測で補わないこと。値が null や「未確認」の項目は「未確認」と書く。',
    '3. 価格だけで優劣を判断しない。包装規格・最小発注数量・年間供給量・直接配送・全国配送・納期・支払い条件・未確認事項の多さも考慮する。',
    '4. 送料が未確認の見積もりを送料無料とみなさない。「試算」の値は試算であることを明記する。',
    '5. 要確認（矛盾）がある見積もりは、その点を必ずデメリットか評価に含める。',
    '6. rows はデータの各 id ごとに1つ。merits・demerits は「・」で始まる短い箇条書き（改行区切り、各2〜4項目）。evaluation は2〜3文。',
    '7. overall：全体の比較分析（4〜6文）。candidates：有力な仕入先候補とその理由（候補が判断できない場合はその旨と理由）。issues：現時点での課題（箇条書き）。questions：企業ごとに追加で確認すべき事項（箇条書き）。',
    '',
    '【当社の調達条件】',
    conditionsText_(s)
  ].join('\n');
}

function compareWithOpenAi_(rows, s, profile) {
  var data = rows.map(function (r) {
    var c = r.calc;
    return {
      id: r.key,
      企業名: r.company,
      商品名: r.item.productName,
      産地: r.item.origin,
      包装規格: r.item.packageSpec,
      '1kg単価_税別': c.pricePerKg,
      '送料_1kgあたり': c.shippingPerKg,
      '送料込み単価_税別': c.totalPerKg,
      送料込み単価は試算: c.totalIsEstimate,
      年間調達費用: c.annualCost,
      年間費用の注記: c.annualCostText,
      目標価格との差額: c.diffToTarget,
      最小発注数量kg: c.minOrderKg,
      年間供給可能数量kg: c.annualSupplyKg,
      納期: r.item.leadTime,
      配送条件: r.item.deliveryTerms,
      直接配送: r.item.directDelivery,
      全国配送: r.item.nationwide,
      支払い条件: r.item.paymentTerms,
      適合状況: c.checksText,
      未確認事項: c.missing,
      要確認_矛盾: r.item.conflicts,
      備考: r.item.remarks,
      登録日: r.date
    };
  });
  var parts = [{ type: 'input_text', text: '【登録済みの見積もりデータ（JSON）】\n' + JSON.stringify(data, null, 1) }];
  return callOpenAi_(s.aiModel, compareInstructions_(profile, s), parts, compareSchema_(), 'quote_comparison');
}

// ------------------------------------------------------------
// 共通：OpenAI呼び出し
// ------------------------------------------------------------

function callOpenAi_(model, instructions, contentParts, schema, schemaName) {
  var key = getApiKey_();
  if (!key) throw new Error('OpenAIのAPIキーが登録されていません。');
  var payload = {
    model: model || 'gpt-4.1',
    instructions: instructions,
    input: [{ role: 'user', content: contentParts }],
    text: { format: { type: 'json_schema', name: schemaName, schema: schema, strict: true } },
    store: false
  };
  var res = UrlFetchApp.fetch(OPENAI_ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var body = res.getContentText();
  var json = null;
  try { json = JSON.parse(body); } catch (e) { /* 下で処理 */ }

  if (code !== 200) {
    var apiMsg = json && json.error && json.error.message ? json.error.message : body.slice(0, 300);
    throw new Error(openAiErrorMessage_(code, apiMsg));
  }
  if (!json) throw new Error('AIの応答を読み取れませんでした。');
  if (json.status && json.status !== 'completed') {
    throw new Error('AIの応答が途中で終了しました（' + json.status + '）。見積書が大きすぎる可能性があります。');
  }
  var out = '';
  (json.output || []).forEach(function (o) {
    if (o.type !== 'message' || !o.content) return;
    o.content.forEach(function (c) {
      if (c.type === 'output_text') out += c.text;
      if (c.type === 'refusal') throw new Error('AIが回答を拒否しました：' + c.refusal);
    });
  });
  if (!out) throw new Error('AIから回答がありませんでした。');
  try {
    return JSON.parse(out);
  } catch (e) {
    throw new Error('AIの回答形式が正しくありませんでした。もう一度お試しください。');
  }
}

function openAiErrorMessage_(code, apiMsg) {
  var head;
  if (code === 401) head = 'OpenAIのAPIキーが正しくないか、無効になっています。キーを登録し直してください。';
  else if (code === 429) head = 'OpenAIの利用上限に達したか、クレジット残高が不足しています。OpenAIの管理画面（Billing）をご確認ください。';
  else if (code === 400) head = 'OpenAIへのリクエスト内容に問題がありました（ファイル形式・モデル名などを確認してください）。';
  else if (code === 404) head = '指定したモデルが見つかりません。「設定」シートのモデル名を確認してください。';
  else if (code >= 500) head = 'OpenAI側で一時的なエラーが発生しました。少し時間をおいて再度お試しください。';
  else head = 'OpenAIとの通信でエラーが発生しました（コード' + code + '）。';
  return head + '\n詳細：' + apiMsg;
}

function fileKind_(mimeType, name) {
  var n = (name || '').toLowerCase();
  var m = (mimeType || '').toLowerCase();
  if (m === 'application/pdf' || /\.pdf$/.test(n)) return 'pdf';
  if (/^image\/(png|jpe?g|webp|gif)$/.test(m) || /\.(png|jpe?g|webp|gif)$/.test(n)) return 'image';
  if (/\.(xlsx|xls|xlsm)$/.test(n) || m.indexOf('spreadsheet') >= 0 || m.indexOf('excel') >= 0) return 'excel';
  if (/\.csv$/.test(n) || m === 'text/csv') return 'csv';
  return 'other';
}
