/**
 * 設定・定義ファイル
 * ------------------------------------------------------------
 * ・APIキーはここに書かないでください（メニュー「OpenAI APIキーを設定」から登録します）。
 * ・調達条件の数値はスプレッドシートの「設定」シートで変更できます。
 * ・将来、フルーツピューレやOEM製造などに広げる場合は CATEGORY_PROFILES に品目を追加し、
 *   ACTIVE_CATEGORY を切り替えます（品目ごとにスプレッドシートを分ける運用を想定）。
 */

var APP_INFO = {
  name: 'AI見積もり比較ツール',
  version: '1.0.0'
};

/** 現在使う品目（CATEGORY_PROFILES のキー） */
var ACTIVE_CATEGORY = 'rice';

var SHEET_NAMES = {
  history: 'メール・対応履歴',
  quotes: '見積もり一覧',
  compare: '比較分析',
  settings: '設定',
  log: '登録ログ'
};

/**
 * 品目ごとの定義
 * - unitToKg: 数量の単位をkgに換算する係数（原文の単位→kg）。「袋」「ケース」は商品ごとの内容量で換算します。
 * - unitNotes: 換算時に計算メモへ残す説明
 * - aiHint: AIへの補足説明（品目固有の注意点）
 */
var CATEGORY_PROFILES = {
  rice: {
    key: 'rice',
    label: '業務用米',
    productNoun: 'お米',
    defaultRootFolder: '業務用米調達',
    unitToKg: { 'kg': 1, 'g': 0.001, 't': 1000, '俵': 60 },
    unitNotes: { '俵': '1俵=60kgで換算' },
    aiHint: [
      '対象は業務用米（精米・玄米・無洗米など）の見積もりです。',
      '「銘柄」はコシヒカリ・ななつぼし等の品種名やブランド名、「産地」は都道府県・地域名です。',
      '精米・玄米・無洗米の区別や年産（例：令和7年産）が記載されていれば商品名か備考に含めてください。'
    ].join('\n')
  }
  // 例：将来の追加イメージ
  // fruitPuree: { key:'fruitPuree', label:'フルーツピューレ', productNoun:'ピューレ', defaultRootFolder:'フルーツピューレ調達',
  //               unitToKg:{ 'kg':1, 'g':0.001, 't':1000 }, unitNotes:{}, aiHint:'...' }
};

function getProfile_() {
  return CATEGORY_PROFILES[ACTIVE_CATEGORY];
}

/**
 * 「設定」シートの項目定義（上から順にシートへ書き出します）
 * type: number / text / choice
 */
var SETTINGS_DEF = [
  { key: 'annualQtyKg', label: '年間調達数量（kg）', type: 'number', def: 210000, note: '年間費用の計算に使います（約210トン＝210,000kg）' },
  { key: 'packageKg', label: '希望する包装規格（1袋あたりのkg）', type: 'number', def: 1, note: '1kg袋なら 1' },
  { key: 'orderKg', label: '1回あたりの発注数量（kg）', type: 'number', def: 30, note: '「1回30kg以上」で発注する想定。最小発注数量がこの値以下なら適合。1配送あたりの送料を1kgあたりに試算するときにも使います' },
  { key: 'targetPrice', label: '目標価格（円/kg・税別・送料込み）', type: 'number', def: 400, note: '送料込み単価との差額を計算します' },
  { key: 'sites', label: '配送拠点数', type: 'number', def: 104, note: '' },
  { key: 'destination', label: '配送先', type: 'text', def: '全国の宿泊施設', note: '' },
  { key: 'deliveryMethod', label: '配送方法', type: 'text', def: '各施設への直接配送', note: '' },
  { key: 'goodsTaxRate', label: '商品の消費税率（%）', type: 'number', def: 8, note: '税込価格を税別に換算するときに使います（食品の軽減税率8%）' },
  { key: 'shippingTaxRate', label: '送料の消費税率（%）', type: 'number', def: 10, note: '税込の送料を税別に換算するときに使います' },
  { key: 'aiMode', label: 'AIの利用', type: 'choice', choices: ['自動', 'OpenAI', 'デモ'], def: '自動', note: '自動：APIキーがあればOpenAI、なければデモ（架空のサンプルデータ）で動作' },
  { key: 'aiModel', label: 'OpenAIのモデル名', type: 'text', def: 'gpt-4.1', note: 'PDF・画像を読めるモデルを指定してください' },
  { key: 'aiCompare', label: '比較分析の文章作成にAIを使う', type: 'choice', choices: ['はい', 'いいえ'], def: 'はい', note: 'いいえの場合は、プログラムによる自動集計の文章になります' },
  { key: 'rootFolderName', label: 'Google Driveの保存先フォルダ名', type: 'text', def: '', note: 'マイドライブ直下に作成します（空欄なら品目の標準名）' }
];

/** 見積もり一覧シートの列 */
var QUOTE_HEADERS = [
  '登録日', '企業名', '商品名・銘柄', '産地', '包装規格', '商品単価',
  '1kgあたりの単価（税別）', '送料', '送料込みの1kgあたりの単価（税別）',
  '最小発注数量', '年間供給可能数量', '納期', '配送条件', '支払い条件',
  '見積書URL', '備考', '要確認（矛盾など）', '計算メモ', '比較対象', '登録ID', '解析データ（編集しないでください）'
];

/** メール・対応履歴シートの列 */
var HISTORY_HEADERS = [
  '登録日', '企業名', '担当者名', 'メール文章全文', '回答内容の要約', '確認事項',
  '見積書URL', 'メール文章URL', '備考', '登録ID'
];

/** 比較分析シートの表の列 */
var COMPARE_HEADERS = [
  '企業名', '商品名・銘柄', '1kgあたりの単価（税別）', '送料込みの単価（税別・円/kg）',
  '年間調達費用（税別）', '目標価格との差額（円/kg）', '調達条件への適合状況',
  'メリット', 'デメリット', '未確認事項', 'AIによる総合評価', '計算メモ'
];

/** 登録ログ（重複チェック用・非表示シート） */
var LOG_HEADERS = ['登録日時', '種別', 'ハッシュ', 'ファイル名', '企業名', 'URL', '登録ID'];

/** 画面とAIで共通に使う選択肢 */
var CHOICES = {
  priceUnit: ['kg', '袋', 'ケース', '俵', 't', 'その他', '不明'],
  tax: ['税別', '税込', '不明'],
  shippingType: ['送料込み', '無料', '別途（金額あり）', '別途（金額不明）', '記載なし'],
  shippingUnit: ['kg', '袋', 'ケース', '配送1回', 'その他', '不明'],
  qtyUnit: ['kg', '袋', 'ケース', '俵', 't', 'その他', '不明'],
  yesNo: ['可', '不可', '不明'],
  nationwide: ['可', '一部', '不可', '不明']
};

var MAX_FILE_BYTES = 15 * 1024 * 1024; // 見積書ファイルの上限（15MB）
var MAX_CELL_CHARS = 45000;            // スプレッドシート1セルの安全な上限
