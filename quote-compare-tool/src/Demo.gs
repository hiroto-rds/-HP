/**
 * デモモード（APIキーがなくても動作確認できるようにするための架空データ）
 * ------------------------------------------------------------
 * ・ここに登場する企業名・金額・条件はすべて架空です。
 * ・デモモードでは外部AIへ一切送信せず、メール文章に含まれる企業名から
 *   あらかじめ用意した解析結果を返します。
 * ・比較分析の文章（AI未使用時）もここのルールで作成します。
 */

function demoItem_(o) {
  var base = {
    productName: null, origin: null, packageSpec: null, packageKg: null, caseKg: null,
    priceText: null, priceValue: null, pricePerQty: 1, pricePerUnit: '不明', priceTax: '不明',
    shippingText: null, shippingType: '記載なし', shippingValue: null, shippingPerQty: null, shippingPerUnit: '不明', shippingTax: '不明',
    minOrderText: null, minOrderValue: null, minOrderUnit: '不明',
    annualSupplyText: null, annualSupplyValue: null, annualSupplyUnit: '不明',
    leadTime: null, deliveryTerms: null, directDelivery: '不明', nationwide: '不明',
    paymentTerms: null, remarks: null, source: 'メール', conflicts: null
  };
  for (var k in o) base[k] = o[k];
  return base;
}

var DEMO_SAMPLES = [
  {
    match: 'みのり米穀',
    email: [
      '〇〇ホテルズ株式会社',
      '購買部 ご担当者様',
      '',
      'いつもお世話になっております。株式会社みのり米穀（架空）の山本でございます。',
      'この度は業務用米のお見積りのご依頼をいただき、誠にありがとうございます。',
      '下記の通りお見積り申し上げます。',
      '',
      '■商品：新潟県産コシヒカリ（令和7年産・精米）',
      '■規格：1kg袋（1ケース＝1kg×10袋）',
      '■単価：1袋あたり 438円（税込）　※全国の各施設まで送料込みの価格です',
      '■ご注文単位：30袋（30kg）から承ります',
      '■年間供給可能量：約250トン',
      '■納期：ご注文後 中3営業日でお届け',
      '■配送：各施設へ直接お届けいたします（北海道・沖縄・離島も対応可）',
      '■お支払い：月末締め・翌月末お振込み',
      '',
      'あわせて、北海道産ゆめぴりかについても、1袋あたり470円（税込・送料込み）でご用意可能です（年間供給は約50トンまで）。',
      '',
      '恐れ入りますが、各施設の納品可能な曜日・時間帯をお知らせいただけますでしょうか。',
      'どうぞよろしくお願いいたします。'
    ].join('\n'),
    result: {
      companyName: '株式会社みのり米穀（架空）',
      contactPerson: '山本',
      summary: '新潟県産コシヒカリ（令和7年産・精米）1kg袋を1袋438円（税込・送料込み）で提示。\n30袋（30kg）から注文可、年間約250トン供給可能、注文後中3営業日で各施設へ直送（離島含む全国対応）。\n北海道産ゆめぴりかも1袋470円（税込・送料込み、年間約50トンまで）で提案あり。\n支払いは月末締め翌月末振込。',
      confirmationItems: ['各施設の納品可能な曜日・時間帯を連絡してほしいとの依頼あり'],
      items: [
        demoItem_({
          productName: '新潟県産コシヒカリ（令和7年産・精米）', origin: '新潟県', packageSpec: '1kg袋（1ケース＝1kg×10袋）', packageKg: 1, caseKg: 10,
          priceText: '1袋あたり 438円（税込）', priceValue: 438, pricePerQty: 1, pricePerUnit: '袋', priceTax: '税込',
          shippingText: '全国の各施設まで送料込みの価格', shippingType: '送料込み',
          minOrderText: '30袋（30kg）から', minOrderValue: 30, minOrderUnit: 'kg',
          annualSupplyText: '約250トン', annualSupplyValue: 250, annualSupplyUnit: 't',
          leadTime: 'ご注文後 中3営業日', deliveryTerms: '各施設へ直接お届け（北海道・沖縄・離島も対応可）', directDelivery: '可', nationwide: '可',
          paymentTerms: '月末締め・翌月末お振込み'
        }),
        demoItem_({
          productName: '北海道産ゆめぴりか', origin: '北海道', packageSpec: '1袋（内容量の記載なし）', packageKg: null,
          priceText: '1袋あたり470円（税込・送料込み）', priceValue: 470, pricePerQty: 1, pricePerUnit: '袋', priceTax: '税込',
          shippingText: '送料込み', shippingType: '送料込み',
          annualSupplyText: '年間約50トンまで', annualSupplyValue: 50, annualSupplyUnit: 't',
          leadTime: 'ご注文後 中3営業日', deliveryTerms: '各施設へ直接お届け（北海道・沖縄・離島も対応可）', directDelivery: '可', nationwide: '可',
          paymentTerms: '月末締め・翌月末お振込み', remarks: '内容量は「1袋」とのみ記載。1kg袋かどうか要確認'
        })
      ]
    }
  },
  {
    match: 'さくら穀物商事',
    email: [
      '〇〇ホテルズ株式会社 購買ご担当 様',
      '',
      'お世話になっております。さくら穀物商事株式会社（架空）営業部の佐藤です。',
      '業務用米のお見積りを添付いたしました。概要は以下の通りです。',
      '',
      '・北海道産ななつぼし（精米）1kg袋：1kgあたり360円（税別）',
      '・送料：1配送あたり1,500円（税別）を別途頂戴します',
      '・最小ロット：30kg',
      '・年間供給可能数量：120トン程度',
      '・配送：各施設へ直送可能です。ただし沖縄県・離島は対象外となります',
      '・納期：受注後5営業日',
      '・お支払い条件：別途ご相談',
      '',
      'なお、添付の見積書では単価を365円と記載しておりますが、本メールの360円が正しい金額です。',
      'ご検討のほどよろしくお願いいたします。'
    ].join('\n'),
    result: {
      companyName: 'さくら穀物商事株式会社（架空）',
      contactPerson: '佐藤',
      summary: '北海道産ななつぼし（精米）1kg袋を1kgあたり360円（税別）で提示。\n送料は1配送あたり1,500円（税別）が別途必要。最小ロット30kg、年間供給は120トン程度。\n各施設へ直送可能だが沖縄県・離島は対象外。納期は受注後5営業日、支払い条件は別途相談。',
      confirmationItems: ['見積書の単価（365円）とメールの単価（360円）が異なる。メールが正しいとの説明だが、訂正後の見積書の再発行を依頼', '支払い条件の具体的な内容', '沖縄県・離島の施設への配送方法'],
      items: [
        demoItem_({
          productName: '北海道産ななつぼし（精米）', origin: '北海道', packageSpec: '1kg袋', packageKg: 1,
          priceText: '1kgあたり360円（税別）', priceValue: 360, pricePerQty: 1, pricePerUnit: 'kg', priceTax: '税別',
          shippingText: '1配送あたり1,500円（税別）を別途', shippingType: '別途（金額あり）', shippingValue: 1500, shippingPerQty: 1, shippingPerUnit: '配送1回', shippingTax: '税別',
          minOrderText: '最小ロット：30kg', minOrderValue: 30, minOrderUnit: 'kg',
          annualSupplyText: '120トン程度', annualSupplyValue: 120, annualSupplyUnit: 't',
          leadTime: '受注後5営業日', deliveryTerms: '各施設へ直送可能（沖縄県・離島は対象外）', directDelivery: '可', nationwide: '一部',
          paymentTerms: '別途ご相談', source: 'メールと見積書',
          conflicts: '単価：メールは360円、見積書は365円（メールでは360円が正しいと説明）'
        })
      ]
    }
  },
  {
    match: 'たかはし農産',
    email: [
      'ご担当者様',
      '',
      '有限会社たかはし農産（架空）の高橋です。お問い合わせありがとうございます。',
      '当社の秋田県産あきたこまちですが、5kg袋でのご提供となります（1kg袋は現在対応しておりません）。',
      '価格は1俵（60kg）あたり21,000円（税別）です。',
      '年間300トンまで対応できます。',
      '配送方法や送料については、届け先の一覧をいただいてから改めてご案内いたします。',
      'よろしくお願いします。'
    ].join('\n'),
    result: {
      companyName: '有限会社たかはし農産（架空）',
      contactPerson: '高橋',
      summary: '秋田県産あきたこまちを5kg袋で提供（1kg袋は現在非対応）。\n価格は1俵（60kg）あたり21,000円（税別）、年間300トンまで対応可能。\n配送方法・送料は届け先一覧を受け取ってから案内するとのこと。',
      confirmationItems: ['届け先（104拠点）の一覧の送付を求められている', '送料・配送方法の提示を依頼', '最小発注数量・納期・支払い条件の確認'],
      items: [
        demoItem_({
          productName: '秋田県産あきたこまち', origin: '秋田県', packageSpec: '5kg袋（1kg袋は現在非対応）', packageKg: 5,
          priceText: '1俵（60kg）あたり21,000円（税別）', priceValue: 21000, pricePerQty: 1, pricePerUnit: '俵', priceTax: '税別',
          shippingText: '届け先の一覧をいただいてから改めて案内', shippingType: '別途（金額不明）',
          annualSupplyText: '年間300トンまで', annualSupplyValue: 300, annualSupplyUnit: 't',
          deliveryTerms: '届け先一覧を受領後に案内'
        })
      ]
    }
  }
];

/** デモ用の解析結果を返す（外部には送信しない） */
function demoExtract_(input) {
  var hay = [input.emailText, input.companyName, input.file ? input.file.name : ''].join('\n');
  for (var i = 0; i < DEMO_SAMPLES.length; i++) {
    if (hay.indexOf(DEMO_SAMPLES[i].match) >= 0) return JSON.parse(JSON.stringify(DEMO_SAMPLES[i].result));
  }
  return {
    companyName: input.companyName || 'デモ株式会社（架空）',
    contactPerson: null,
    summary: '【デモモード】APIキーが未登録のため、実際の解析は行っていません。以下は架空のサンプル結果です。内容を修正して登録の流れを確認できます。',
    confirmationItems: ['（デモ）実際の運用ではAIが確認事項を抜き出します'],
    items: [demoItem_({
      productName: '（デモ）国産ブレンド米', origin: null, packageSpec: '1kg袋', packageKg: 1,
      priceText: '（デモ）1kg 395円（税別）', priceValue: 395, pricePerQty: 1, pricePerUnit: 'kg', priceTax: '税別',
      remarks: 'デモモードの架空データです'
    })]
  };
}

function getDemoSamples_() {
  return DEMO_SAMPLES.map(function (d) { return { company: d.result.companyName, email: d.email }; });
}

// ------------------------------------------------------------
// AIを使わない比較文章（自動集計）
// ------------------------------------------------------------

function ruleBasedComparison_(rows, s) {
  var out = { rows: [], overall: '', candidates: '', issues: '', questions: [] };
  rows.forEach(function (r) {
    var c = r.calc, it = r.item;
    var merits = [], demerits = [];
    var st = {};
    c.checks.forEach(function (ch) { st[ch.name] = ch.status; });
    if (c.totalPerKg !== null && c.diffToTarget <= 0) merits.push('送料込み単価' + fmtYen_(c.totalPerKg, 1) + '円/kgで目標価格以下' + (c.totalIsEstimate ? '（試算）' : ''));
    if (c.totalPerKg !== null && c.diffToTarget > 0) demerits.push('送料込み単価' + fmtYen_(c.totalPerKg, 1) + '円/kgで目標価格を' + fmtYen_(c.diffToTarget, 1) + '円上回る' + (c.totalIsEstimate ? '（試算）' : ''));
    if (c.totalPerKg === null) demerits.push('送料込み単価が未確認');
    if (st['包装'] === '○') merits.push(s.packageKg + 'kg袋に対応');
    if (st['包装'] === '×') demerits.push('包装規格が条件（' + s.packageKg + 'kg袋）と異なる');
    if (st['発注単位'] === '○') merits.push('1回' + fmtYen_(s.orderKg) + 'kgの発注に対応');
    if (st['発注単位'] === '×') demerits.push('最小発注数量が条件を上回る');
    if (st['供給量'] === '○') merits.push('年間必要量を供給可能');
    if (st['供給量'] === '×') demerits.push('年間供給量が必要量（' + fmtYen_(s.annualQtyKg) + 'kg）に届かない');
    if (st['直送'] === '○') merits.push('各施設への直接配送が可能');
    if (st['直送'] === '×') demerits.push('各施設への直接配送ができない');
    if (String(st['全国配送']).indexOf('○') === 0) merits.push('全国配送に対応');
    if (String(st['全国配送']).indexOf('△') === 0) demerits.push('配送できない地域がある');
    if (!blank_(it.conflicts)) demerits.push('メールと見積書に食い違いあり（要確認）');
    var ng = c.checks.filter(function (ch) { return ch.status.indexOf('×') === 0; }).length;
    var unk = c.checks.filter(function (ch) { return ch.status === '未確認'; }).length;
    out.rows.push({
      id: r.key,
      merits: merits.length ? merits.map(function (m) { return '・' + m; }).join('\n') : '・（データ上、特筆できる点なし）',
      demerits: demerits.length ? demerits.map(function (m) { return '・' + m; }).join('\n') : '・（データ上、特筆できる点なし）',
      evaluation: c.fitSummary + '。' + (ng === 0 && unk === 0 ? '登録情報の範囲では条件をすべて満たしています。' :
        ng === 0 ? '不適合はありませんが、未確認の項目を確認する必要があります。' :
          '条件に合わない項目があり、条件の調整または他社との組み合わせを検討する必要があります。')
    });
  });

  var companies = uniq_(rows.map(function (r) { return r.company; }));
  var priced = rows.filter(function (r) { return r.calc.totalPerKg !== null; });
  var underTarget = priced.filter(function (r) { return r.calc.diffToTarget <= 0; });
  var noNg = rows.filter(function (r) { return r.calc.checks.every(function (ch) { return ch.status.indexOf('×') !== 0 && ch.status.indexOf('△') !== 0; }); });

  out.overall = [
    companies.length + '社・' + rows.length + '件の見積もりを比較しました。',
    '送料込み単価が算出できたのは' + priced.length + '件で、そのうち目標価格（' + fmtYen_(s.targetPrice) + '円/kg）以下は' + underTarget.length + '件です。',
    priced.length ? '送料込み単価の範囲は' + fmtYen_(Math.min.apply(null, priced.map(function (r) { return r.calc.totalPerKg; })), 1) + '〜' +
      fmtYen_(Math.max.apply(null, priced.map(function (r) { return r.calc.totalPerKg; })), 1) + '円/kgです（試算を含む場合があります）。' : '',
    '価格だけでなく、包装規格・発注単位・供給量・配送条件をあわせて判断してください。'
  ].join('');

  if (noNg.length) {
    out.candidates = noNg.map(function (r) {
      return '・' + r.company + '「' + (r.item.productName || '商品名未確認') + '」：条件に合わない項目がありません（' + r.calc.fitSummary + '）。' +
        (r.calc.totalPerKg !== null ? '送料込み' + fmtYen_(r.calc.totalPerKg, 1) + '円/kg' + (r.calc.totalIsEstimate ? '（試算）' : '') + '。' : '送料込み単価は未確認。');
    }).join('\n');
  } else {
    out.candidates = '現時点で、すべての条件に合う見積もりはありません。条件の一部を満たす見積もりについて、未確認事項を確認したうえで判断してください。';
  }

  var issues = [];
  var noShip = rows.filter(function (r) { return r.calc.shippingPerKg === null; });
  if (noShip.length) issues.push('・送料が未確認の見積もりが' + noShip.length + '件あり、送料込みで比較できません');
  var est = rows.filter(function (r) { return r.calc.totalIsEstimate; });
  if (est.length) issues.push('・送料が1配送あたりの見積もりは、1回の発注量で試算しています（' + est.length + '件）');
  var supply = rows.filter(function (r) { return r.calc.annualSupplyKg !== null && r.calc.annualSupplyKg >= s.annualQtyKg; });
  if (!supply.length) issues.push('・1社で年間' + fmtYen_(s.annualQtyKg) + 'kgを供給できると確認できた見積もりがありません');
  var conflict = rows.filter(function (r) { return !blank_(r.item.conflicts); });
  if (conflict.length) issues.push('・メールと見積書の内容が食い違う見積もりが' + conflict.length + '件あります');
  out.issues = issues.length ? issues.join('\n') : '・特になし（未確認事項は各行を参照）';

  companies.forEach(function (co) {
    var miss = [];
    rows.filter(function (r) { return r.company === co; }).forEach(function (r) {
      r.calc.missing.forEach(function (m) { if (miss.indexOf(m) < 0) miss.push(m); });
    });
    out.questions.push({ company: co, items: miss.length ? miss.map(function (m) { return '・' + m; }).join('\n') : '・特になし' });
  });
  return out;
}

function uniq_(arr) {
  var o = [];
  arr.forEach(function (x) { if (o.indexOf(x) < 0) o.push(x); });
  return o;
}
