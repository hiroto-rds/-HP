/**
 * 金額計算（AIには計算させず、ここですべて計算します）
 * ------------------------------------------------------------
 * ルール
 *  ・すべての価格を可能な範囲で「1kgあたり・税別」に換算する
 *  ・商品単価と送料込み単価を区別する
 *  ・送料が不明な場合は送料無料として扱わない（＝送料込み単価は「未確認」）
 *  ・計算に必要な情報が足りない場合は「未算出」とし、試算した場合は条件を計算メモに残す
 */

/** 文字列・数値を数値に変換（変換できなければ null） */
function toNum_(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v)
    .replace(/[０-９．]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/[,，、\s円¥￥]/g, '');
  if (s === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  var n = parseFloat(s);
  return isFinite(n) ? n : null;
}

function round_(n, digits) {
  if (n === null || n === undefined) return null;
  var p = Math.pow(10, digits || 0);
  return Math.round(n * p) / p;
}

function fmtYen_(n, digits) {
  if (n === null || n === undefined) return '';
  var d = digits === undefined ? 0 : digits;
  var fixed = round_(n, d).toFixed(d);
  var parts = fixed.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}

function blank_(v) {
  return v === null || v === undefined || String(v).trim() === '' || v === '不明' || v === '未確認';
}

/**
 * 数量（qty と単位）を kg に換算する
 * @return {{kg:number|null, note:string, missing:string}}
 */
function qtyToKg_(qty, unit, item, profile) {
  var q = toNum_(qty);
  if (q === null) q = 1;
  if (!unit || unit === '不明' || unit === 'その他') return { kg: null, note: '', missing: '単位' };
  if (profile.unitToKg.hasOwnProperty(unit)) {
    return { kg: q * profile.unitToKg[unit], note: profile.unitNotes[unit] || '', missing: '' };
  }
  if (unit === '袋') {
    var pk = toNum_(item.packageKg);
    if (pk === null || pk <= 0) return { kg: null, note: '', missing: '1袋あたりの内容量' };
    return { kg: q * pk, note: '', missing: '' };
  }
  if (unit === 'ケース') {
    var ck = toNum_(item.caseKg);
    if (ck === null || ck <= 0) return { kg: null, note: '', missing: '1ケースあたりの内容量' };
    return { kg: q * ck, note: '', missing: '' };
  }
  return { kg: null, note: '', missing: '単位' };
}

/**
 * 1商品分の計算
 * @param {Object} item  AI解析（または手修正）後の商品データ
 * @param {Object} s     設定（readSettings_ の戻り値）
 * @param {Object} profile 品目定義
 */
function computeItem_(item, s, profile) {
  var memo = [];
  var missing = [];
  var r = {
    pricePerKg: null, shippingPerKg: null, totalPerKg: null, totalIsEstimate: false,
    annualCost: null, annualCostText: '', diffToTarget: null,
    minOrderKg: null, annualSupplyKg: null,
    checks: [], checksText: '', fitSummary: '', missing: missing, memo: memo
  };

  // ---- 商品単価 → 1kgあたり（税別） ----
  var priceValue = toNum_(item.priceValue);
  if (priceValue === null) {
    missing.push('商品単価');
  } else {
    var pq = qtyToKg_(item.pricePerQty, item.pricePerUnit, item, profile);
    if (pq.kg === null || pq.kg <= 0) {
      missing.push('商品単価の基準（' + (pq.missing || '単位') + '）');
      memo.push('商品単価の基準数量が分からないため1kg単価は未算出');
    } else {
      var p = priceValue / pq.kg;
      if (pq.note) memo.push(pq.note);
      if (item.priceTax === '税込') {
        p = p / (1 + s.goodsTaxRate / 100);
        memo.push('商品単価は税込表記のため税率' + s.goodsTaxRate + '%で税別に換算');
      } else if (item.priceTax !== '税別') {
        missing.push('商品単価の税込・税別の区分');
        memo.push('商品単価の税区分が不明のため、記載額のまま計算');
      }
      r.pricePerKg = round_(p, 2);
    }
  }

  // ---- 送料 → 1kgあたり（税別） ----
  var st = item.shippingType;
  if (st === '送料込み') {
    r.shippingPerKg = 0;
    memo.push('商品単価に送料込み（原文記載）');
  } else if (st === '無料') {
    r.shippingPerKg = 0;
    memo.push('送料無料（原文記載）' + (item.shippingText ? '：' + item.shippingText : ''));
  } else if (st === '別途（金額あり）') {
    var sv = toNum_(item.shippingValue);
    if (sv === null) {
      missing.push('送料の金額');
    } else {
      var skg = null;
      if (item.shippingPerUnit === '配送1回') {
        var times = toNum_(item.shippingPerQty) || 1;
        var orderKg = s.orderKg;
        var moq = minOrderKgOf_(item, profile).kg;
        if (moq !== null && moq > orderKg) orderKg = moq;
        skg = orderKg * times;
        r.totalIsEstimate = true;
        memo.push('送料は1配送あたりの金額のため、1回' + fmtYen_(orderKg) + 'kg発注として1kgあたりに試算');
      } else {
        var sq = qtyToKg_(item.shippingPerQty, item.shippingPerUnit, item, profile);
        if (sq.kg === null || sq.kg <= 0) {
          missing.push('送料の基準（' + (sq.missing || '単位') + '）');
        } else {
          skg = sq.kg;
          if (sq.note) memo.push(sq.note);
        }
      }
      if (skg !== null) {
        var sp = sv / skg;
        if (item.shippingTax === '税込') {
          sp = sp / (1 + s.shippingTaxRate / 100);
          memo.push('送料は税込表記のため税率' + s.shippingTaxRate + '%で税別に換算');
        } else if (item.shippingTax !== '税別') {
          memo.push('送料の税区分が不明のため、記載額のまま計算');
        }
        r.shippingPerKg = round_(sp, 2);
      }
    }
  } else {
    missing.push('送料');
    memo.push('送料が不明のため送料込み単価は未確認（送料無料としては扱っていません）');
  }

  // ---- 送料込み単価・年間費用・差額 ----
  if (r.pricePerKg !== null && r.shippingPerKg !== null) {
    r.totalPerKg = round_(r.pricePerKg + r.shippingPerKg, 2);
    r.annualCost = Math.round(r.totalPerKg * s.annualQtyKg);
    r.annualCostText = (r.totalIsEstimate ? '試算：' : '') + '送料込み単価 × 年間' + fmtYen_(s.annualQtyKg) + 'kg';
    r.diffToTarget = round_(r.totalPerKg - s.targetPrice, 2);
  } else if (r.pricePerKg !== null) {
    r.annualCostText = '未算出（送料未確認）／参考：商品代のみ ' + fmtYen_(Math.round(r.pricePerKg * s.annualQtyKg)) + '円（送料別）';
  } else {
    r.annualCostText = '未算出（単価未確認）';
  }
  if (r.annualCost !== null) memo.push('年間費用＝' + r.annualCostText);
  else memo.push('年間費用：' + r.annualCostText);

  // ---- 発注単位・供給量 ----
  var mo = minOrderKgOf_(item, profile);
  r.minOrderKg = mo.kg;
  if (mo.note) memo.push('最小発注：' + mo.note);
  var as = qtyToKg_(item.annualSupplyValue, item.annualSupplyUnit, item, profile);
  r.annualSupplyKg = toNum_(item.annualSupplyValue) === null ? null : as.kg;

  // ---- 調達条件への適合チェック ----
  var checks = r.checks;
  var pk = toNum_(item.packageKg);
  checks.push({
    name: '包装',
    status: pk === null ? '未確認' : (pk === s.packageKg ? '○' : '×'),
    detail: pk === null ? '' : (fmtYen_(pk, pk % 1 ? 1 : 0) + 'kg袋')
  });
  checks.push({
    name: '発注単位',
    status: r.minOrderKg === null ? '未確認' : (r.minOrderKg <= s.orderKg ? '○' : '×'),
    detail: r.minOrderKg === null ? '' : ('最小' + fmtYen_(r.minOrderKg) + 'kg')
  });
  checks.push({
    name: '価格',
    status: r.totalPerKg === null ? '未確認' : (r.totalPerKg <= s.targetPrice ? '○' : '×'),
    detail: r.diffToTarget === null ? '' : ((r.totalIsEstimate ? '試算・' : '') + '目標比' + (r.diffToTarget > 0 ? '+' : '') + fmtYen_(r.diffToTarget, 1) + '円/kg')
  });
  checks.push({
    name: '供給量',
    status: r.annualSupplyKg === null ? '未確認' : (r.annualSupplyKg >= s.annualQtyKg ? '○' : '×'),
    detail: r.annualSupplyKg === null ? '' : ('年' + fmtYen_(r.annualSupplyKg) + 'kg')
  });
  checks.push({ name: '直送', status: mapYesNo_(item.directDelivery), detail: '' });
  checks.push({ name: '全国配送', status: mapNationwide_(item.nationwide), detail: '' });

  var ok = 0, ng = 0, unk = 0;
  checks.forEach(function (c) {
    if (c.status.indexOf('○') === 0) ok++;
    else if (c.status.indexOf('×') === 0 || c.status.indexOf('△') === 0) ng++;
    else unk++;
  });
  r.fitSummary = '適合' + ok + '・不適合' + ng + '・未確認' + unk;
  r.checksText = r.fitSummary + '\n' + checks.map(function (c) {
    return c.name + '：' + c.status + (c.detail ? '（' + c.detail + '）' : '');
  }).join(' / ');

  // ---- 未確認事項 ----
  if (blank_(item.origin)) missing.push('産地');
  if (pk === null) missing.push('包装規格（1袋の内容量）');
  if (r.minOrderKg === null) missing.push('最小発注数量');
  if (r.annualSupplyKg === null) missing.push('年間供給可能数量');
  if (blank_(item.leadTime)) missing.push('納期');
  if (blank_(item.deliveryTerms)) missing.push('配送条件');
  if (mapYesNo_(item.directDelivery) === '未確認') missing.push('各施設への直接配送の可否');
  if (mapNationwide_(item.nationwide) === '未確認') missing.push('全国配送の可否');
  if (blank_(item.paymentTerms)) missing.push('支払い条件');
  if (!blank_(item.conflicts)) missing.push('要確認：' + item.conflicts);

  return r;
}

function minOrderKgOf_(item, profile) {
  if (toNum_(item.minOrderValue) === null) return { kg: null, note: '' };
  var q = qtyToKg_(item.minOrderValue, item.minOrderUnit, item, profile);
  return { kg: q.kg, note: q.kg === null ? '単位が不明のためkg換算できません' : q.note };
}

function mapYesNo_(v) {
  if (v === '可') return '○';
  if (v === '不可') return '×';
  return '未確認';
}

function mapNationwide_(v) {
  if (v === '可') return '○';
  if (v === '一部') return '△（一部地域のみ）';
  if (v === '不可') return '×';
  return '未確認';
}

/** 画面表示用に、原文の価格・送料を1行にまとめる */
function describePrice_(item) {
  var v = toNum_(item.priceValue);
  if (v === null) return item.priceText || '未確認';
  var base = fmtYen_(v, v % 1 ? 2 : 0) + '円／' + (toNum_(item.pricePerQty) && toNum_(item.pricePerQty) !== 1 ? fmtYen_(toNum_(item.pricePerQty)) : '') + (item.pricePerUnit || '');
  return base + '（' + (item.priceTax || '税区分不明') + '）' + (item.priceText ? '\n原文：' + item.priceText : '');
}

function describeShipping_(item) {
  var st = item.shippingType || '記載なし';
  var text = st;
  if (st === '別途（金額あり）') {
    var v = toNum_(item.shippingValue);
    text = '別途 ' + (v === null ? '金額不明' : fmtYen_(v) + '円／' +
      (toNum_(item.shippingPerQty) && toNum_(item.shippingPerQty) !== 1 ? fmtYen_(toNum_(item.shippingPerQty)) : '') +
      (item.shippingPerUnit || '') + '（' + (item.shippingTax || '税区分不明') + '）');
  } else if (st === '記載なし' || st === '別途（金額不明）') {
    text = st + '（未確認）';
  }
  return text + (item.shippingText ? '\n原文：' + item.shippingText : '');
}

function describeQty_(text, value, unit) {
  var v = toNum_(value);
  if (v === null) return text || '未確認';
  var s = fmtYen_(v, v % 1 ? 2 : 0) + (unit && unit !== '不明' ? unit : '');
  return text && text !== s ? s + '（' + text + '）' : s;
}
