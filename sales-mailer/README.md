# 営業メール・フォーム送信ツール

Google スプレッドシートの会社リストをもとに、次の2つを行うツールです。
Mobirio 用（Mobirio_アタックリスト）とエムファーム用を、1つのフォルダのまま設定ファイルで切り替えて使えます
（→「6. エムファーム用に使う」）。

- **メール**：Mac の「メール」アプリから自動で送信します（1日の上限まで、間隔をあけて送信）
- **お問い合わせフォーム**：ブラウザでフォームを開いて自動入力します。**送信ボタンは自分で押します**（半自動）

送った結果はスプレッドシートに記録されるので、同じ会社に二重に送ることはありません。

| | Mobirio | エムファーム |
|---|---|---|
| コマンド | `python3 run.py check` | `python3 run.py check --config mfarm` |
| 設定ファイル | `config.toml` | `config.mfarm.toml` |
| 文面 | `templates/email.txt`・`templates/form.txt` | `templates/mfarm/email.txt`・`templates/mfarm/form.txt` |
| 送らない会社 | `exclude.txt` | `exclude.mfarm.txt` |

この README のコマンドはすべて、後ろに ` --config mfarm` を付けるとエムファーム用になります。
何も付けなければ、これまでどおり Mobirio 用です。
実行すると最初の行に「■ 設定ファイル: 〜　送信者: 〜」と表示されるので、どちらの会社で動いているか確認してください。

> ⚠ このフォルダはホームページ用ではありません。ホームページをサーバーにアップロードするときは、
> `sales-mailer` フォルダはアップロードしないでください。

---

## 1. 最初に1回だけやる準備

### 1-1. Python と必要な部品を入れる

Mac の「ターミナル」を開いて、このフォルダに移動します（フォルダをターミナルにドラッグすると場所が入力できます）。

```bash
cd ~/Documents/sales-mailer
```

```bash
python3 -m venv .venv
```

```bash
source .venv/bin/activate
```

```bash
pip install -r requirements.txt
```

`python3` が見つからないと表示されたら、画面の案内に従って「コマンドライン・デベロッパ・ツール」をインストールしてから、もう一度実行してください。

フォームの自動入力には Google Chrome を使います（インストールされていない場合は入れてください）。
Chrome を使わない場合は、`config.toml` の `browser_channel` を `""` にして、次を実行します。

```bash
python3 -m playwright install chromium
```

### 1-2. Google スプレッドシートとの接続

ツールが**自分の Google アカウントで**スプレッドシートを読み書きできるようにします。

1. https://console.cloud.google.com/ を開き、上部のプロジェクト選択から **新しいプロジェクト** を作る（名前は自由、例: sales-mailer）
2. 上部の検索欄で「Google Sheets API」を開き、**有効にする**
3. 検索欄で「OAuth 同意画面」（または「Google Auth Platform」）を開き、「開始」を押して次のように入力して作成する
   - アプリ名：sales-mailer など自由／ユーザーサポートメール：自分のアドレス
   - 対象（ユーザーの種類）：**内部**
   - 連絡先メールアドレス：自分のアドレス
4. 「クライアント」（または「認証情報」→「認証情報を作成」→「OAuth クライアント ID」）を開き、
   アプリケーションの種類に **デスクトップ アプリ** を選んで作成する
5. 作成後に表示される画面で **JSON をダウンロード** し、そのファイルをこのフォルダの `credentials` フォルダに入れる
   （ファイル名は変えなくて大丈夫です）
6. 設定ファイル（1-3）を書いたあとに `python3 run.py check` を実行するとブラウザが開くので、スプレッドシートを編集できる Google アカウントでログインし、**許可** を押す
   （2回目以降はログイン不要です。許可情報は `credentials/token.json` に保存されます）

> `credentials` フォルダの中身は他人に渡さないでください。Git には保存されないようにしてあります。
>
> 組織のポリシーで許可されている場合は、サービスアカウントの鍵（JSON）を `credentials` フォルダに置いても使えます。
> その場合は、サービスアカウントのアドレスにスプレッドシートを「編集者」として共有してください。

### 1-3. 設定ファイルを書く

一度、次のコマンドを実行すると `config.toml` が作られます。

```bash
python3 run.py check
```

`config.toml` をテキストエディットなどで開き、「（要記入）」の部分を書き換えます。

| 項目 | 書く内容 |
|---|---|
| `spreadsheet_id` | スプレッドシートURLの `/d/` と `/edit` の間の文字列 |
| `[sender]` | 会社名・氏名・フリガナ・メールアドレス・電話・郵便番号・住所（署名とフォーム入力に使います） |
| `[sender] email` | **Mac の「メール」アプリに登録してある**送信用アドレス |

### 1-4. 文面を確認・修正する

- メールの文面：`templates/email.txt`
- フォームの文面：`templates/form.txt`

1行目が件名、`---` の下が本文です。`{店名}` のような `{ }` の部分は、会社ごとに自動で置き換わります。

| 差し込み | 入る内容 |
|---|---|
| `{店名}` | 確認後店名 |
| `{会社名}` | 公開運営主体（空なら店名） |
| `{宛先名}` | 「会社名（改行）店名」。会社名が空、または店名に含まれる場合は店名だけ |
| `{宛名}` | 「会社名＋店名 ご担当者様」 |
| `{送信者会社名}` `{送信者姓}` `{送信者名}` `{送信者氏名}` `{送信者電話}` `{送信者URL}` など | 設定ファイルの [sender] の内容 |
| `{都道府県}` `{重点エリア}` など | スプレッドシートの見出し名をそのまま書くと、その列の値が入ります |

特定電子メール法では、営業メールに送信者の住所と、受信を拒否できる旨・その連絡先を表示するよう定められています。文面を変えるときは注意してください。

---

## 2. 毎日の使い方

ターミナルでフォルダに移動し、準備した環境を有効にしてから使います。

```bash
cd ~/Documents/sales-mailer
```

```bash
source .venv/bin/activate
```

### 送信対象の確認

```bash
python3 run.py check
```

メール・フォームそれぞれの送信対象の件数と、今日すでに送った件数が表示されます。

### 文面のプレビュー（送信しない）

```bash
python3 run.py preview -n 3
```

### 自分宛てにテスト送信（最初に必ず1回）

```bash
python3 run.py test-mail 自分のメールアドレス
```

初回は「"ターミナル"が"メール"を制御しようとしています」と表示されるので **OK** を押してください。

### メールを送信する

```bash
caffeinate -i python3 run.py mail
```

- 送信先の一覧が表示され、`y` を押すと送信が始まります
- 1通ごとに 60〜120 秒あけて、1日の上限（初期設定 50 通）まで送ります
- 途中で止めたいときは `Ctrl + C`。それまでに送った分は記録されています
- `caffeinate -i` は、送信中に Mac がスリープしないようにするためのものです
- 今回だけ件数を減らしたいときは `python3 run.py mail --limit 10`

### 都道府県ごとに分けて送る

`check`・`preview`・`mail`・`form` のどれにも `--pref` を付けると、その都道府県の会社だけを対象にできます。
「九州」「関東」などの地方名も使えます。

```bash
python3 run.py check --pref 宮崎
```

```bash
caffeinate -i python3 run.py mail --pref 宮崎 鹿児島
```

```bash
python3 run.py form --pref 九州
```

`python3 run.py check` を `--pref` なしで実行すると、都道府県ごとの送信対象の件数が表示されます。
1日の上限は、都道府県を分けて送っても合計で数えます。

### お問い合わせフォームを送信する（半自動）

```bash
python3 run.py form
```

ブラウザが開き、1社ずつフォームに自動入力されます。内容を確認して、**ブラウザで自分で送信ボタンを押し**、
ターミナルに戻って次のキーを押します。

| キー | 意味 |
|---|---|
| Enter | 送信した（記録して次の会社へ） |
| `s` | スキップ（今後この会社はフォーム対象にしない） |
| `n` | 営業お断りだった（今後送らない） |
| `r` | ブラウザで別のページを開いたので、もう一度自動入力する |
| `g` | 開いたページが別のお店のようなので、Googleでお店を探し直す |
| `q` | 終了 |

- 「営業お断り」の記載があるページでは ⚠ が表示されます。その場合は送らずに `n` を押してください
- 開いたページに店名が見当たらないときは ⚠ が表示されます。別のお店のページかもしれないので、`g` で探し直してください
- 「私はロボットではありません」などの画像認証があるフォームは、入力せずに自動でスキップします（送信ログに「画像認証あり」と記録）
- 公式フォームが登録されていないお店（ポータルサイトのページしかないお店を含む）は、通常は対象外です。
  `python3 run.py form --search` で実行すると、それらのお店も Google 検索の結果から探せます。
  お店のサイトの問い合わせページを開いて `r` を押すと自動入力されます。見つからなければ `s` を押してください
- 選択肢（お問い合わせ種別など）・画像認証・自動で入らなかった欄は、ブラウザで直接入力してください
- 問い合わせページではなくトップページが開いた場合は、ブラウザで問い合わせページを開いてから `r` を押してください

---

## 3. スプレッドシートに記録される内容

- **92_送信ログ** タブ（自動で作成）：日時・方法・結果・リードID・店名・都道府県・宛先
- 送信した会社の行：**アプローチ回数** が1増え、**最終コンタクト** に「日付 メール」「日付 フォーム」と入ります

ログに「送信済み」「スキップ」「営業お断り」「画像認証あり」と記録された会社には、次回以降は送りません。
送り直したい場合は、送信ログからその行を削除してください（「エラー」の会社は次回もう一度送ります）。

## 4. 送らない会社のルール

**特定の会社を送らないようにするには**、`exclude.txt` に店名を1行に1社ずつ書いてください。
店名・会社名にその言葉が含まれる会社には、メールもフォームも送りません。
`python3 run.py check` で、どの会社が除外されたか（見つからなかった名前があるか）を確認できます。


`config.toml` の `[filter]` で変更できます。初期設定では次の会社には送りません。

- 「対象判定」が「除外」の会社（「対象」「要確認」には送ります）
- 「リスト状態」が sales-ready でない会社
- 「営業状態」に「閉店」「休業」「廃業」「移転」が入っている会社
- 「備考」に「配信停止」「送信不可」「営業お断り」「NG」が入っている会社
- （`skip_already_contacted = true` にした場合のみ）「アプローチ回数」「最終コンタクト」が入っている会社
- 04_全国拡張候補タブで「メール採用判定」が「送信候補」でない会社（メールのみ。フォームがあればフォーム対象）
- 同じメールアドレス・同じフォームには1回だけ
- グーバイク・バイクブロス・SNS などのポータルサイトのフォーム

**「配信停止」と返信が来たら**、その会社の「備考」に「配信停止」と書いてください。以後は送られません。

## 5. 送信数の上限について

迷惑メール扱いされたり、メールサーバーの送信制限に引っかかったりしないよう、初期設定は1日50通です。
問題なく届いているようであれば、`config.toml` の `[mail] daily_limit` を少しずつ増やしてください。
上限を大きく増やす前に、ご利用のメールサーバー（エックスサーバーなど）の送信数制限も確認してください。

## 6. エムファーム用に使う（--config mfarm）

Mobirio 用の準備（1-1・1-2）が終わっていれば、エムファーム用の準備は次の4つだけです。
Python・Google の認証ファイルは Mobirio と共通なので、入れ直す必要はありません。

### 6-1. Mac の「メール」アプリにお名前.com のアドレスを追加する

1. 「メール」アプリを開き、画面上のメニューから **メール → アカウントを追加…** を選ぶ
2. **その他のメールアカウント…** を選んで「続ける」
3. 名前（相手に表示される差出人名）・お名前.com のメールアドレス・パスワードを入力して「サインイン」
4. 「アカウント名またはパスワードを確認できません」と出たら、続けて次のように入力する
   - アカウントの種類：**IMAP**
   - 受信用メールサーバ・送信用メールサーバ：お名前.com の管理画面（お名前.com Navi）のメール設定情報に書かれているサーバー名
   - ユーザ名：**メールアドレスをすべて**（@ 以降も）
5. 「メール」アプリで、そのアドレスから自分宛てに1通送ってみて、届くことを確認する

> ツールは送信前に、設定ファイルの送信者アドレスが「メール」アプリに登録されているかを確認します。
> 登録されていなければ送信しないので、Mobirio のアドレスで間違えて送ることはありません。

### 6-2. エムファーム用の設定ファイルを作る

スプレッドシート（MF_魚仕入れ先調査、「自動化_送信管理」タブ）・送信者・文面は、設定済みです。
次のコマンドで `config.mfarm.toml` を作ります。

```bash
cp config.mfarm.example.toml config.mfarm.toml
```

電話番号だけは公開リポジトリに載せないよう空けてあるので、次のコマンドで書き込みます。

```bash
sed -i '' 's/phone = "（要記入）"/phone = "070-4495-9052"/' config.mfarm.toml
```

内容を確認・変更したいときは、テキストエディットで開きます（郵便番号・住所を入れるとフォームの住所欄にも自動入力されます）。

```bash
open -a TextEdit config.mfarm.toml
```

> テキストエディットで `"` が `“` に変わってしまう場合は、メニューの **編集 → 自動置換 → スマート引用符** のチェックを外してください。

送信対象は「自動化_送信管理」タブの会社です。次の会社には送りません。

- 「送信拒否」が「はい」の会社
- 「送信ステータス」に「送信済」「完了」「送信不可」「対象外」「辞退」「見送り」が入っている会社
- 「備考」に「配信停止」「送信不可」「営業お断り」が入っている会社
- 送信ログ（92_送信ログ タブ）に記録済みの会社

「優先度」が A の会社から順に送ります。メールアドレスがある会社はメール、ない会社はフォームで送ります。

### 6-3. エムファーム用の文面

- メール：`templates/mfarm/email.txt`
- フォーム：`templates/mfarm/form.txt`

件名は「【お見積書送付のお願い】真鯛・カンパチ・ブリ（ハマチ）の仕入れについて」です。
宛名（会社名）・送信者の名前・電話・メール・HP は自動で入ります。文面を変えたいときは次のコマンドで開きます。

```bash
open -a TextEdit templates/mfarm/email.txt
```

```bash
open -a TextEdit templates/mfarm/form.txt
```

### 6-4. 確認してテスト送信する

```bash
python3 run.py check --config mfarm
```

- 初回は Google のログイン画面が出ることがあります。エムファームのスプレッドシートを編集できるアカウントでログインしてください
- 「メール送信の対象」「フォーム送信の対象」の件数と会社名が表示されます
- 「⚠ 次の見出しがスプレッドシートの1行目に見つかりません」と出たら、スプレッドシートの見出しが変わっています。`config.mfarm.toml` の `[columns]` を表示された見出しに合わせて直してください

```bash
python3 run.py preview -n 3 --config mfarm
```

```bash
python3 run.py test-mail 自分のメールアドレス --config mfarm
```

届いたテストメールの差出人がお名前.com のアドレスになっていれば準備完了です。あとは2章のコマンドに ` --config mfarm` を付けて使います。

```bash
caffeinate -i python3 run.py mail --config mfarm
```

```bash
python3 run.py form --config mfarm
```

> **Google アカウントについて**：エムファームのスプレッドシートが Mobirio とは別の Google アカウントのものでも、
> いつもログインしている Google アカウントにそのスプレッドシートを「編集者」として共有すれば、そのまま使えます（おすすめ）。
> どうしても別のアカウントでログインしたい場合は、`config.mfarm.toml` の `token_file` を `"credentials/token_mfarm.json"` に変えてください。

## 7. ツールを新しくする（更新）

設定ファイル・Google の認証・送らない会社リスト・自分で直した文面は残したまま、プログラムだけを新しくします。
ターミナルに次のコマンドを1つずつ貼り付けて実行してください。

まず、念のため今のフォルダを丸ごとバックアップします。

```bash
cp -R ~/Documents/sales-mailer ~/Documents/sales-mailer-backup-$(date +%Y%m%d-%H%M)
```

新しいプログラムをダウンロードします。

```bash
rm -rf ~/Downloads/sales-mailer-update && mkdir -p ~/Downloads/sales-mailer-update && curl -L -o ~/Downloads/sales-mailer-update/update.zip https://github.com/hiroto-rds/-HP/archive/refs/heads/claude/awesome-hawking-im5t49.zip && unzip -q ~/Downloads/sales-mailer-update/update.zip -d ~/Downloads/sales-mailer-update
```

ダウンロードしたフォルダに移動します。

```bash
cd ~/Downloads/sales-mailer-update/*/sales-mailer
```

プログラムを上書きします（設定ファイル・認証・送らない会社リスト・文面は上書きしません）。

```bash
cp -R run.py requirements.txt README.md config.example.toml config.mfarm.example.toml salesmailer ~/Documents/sales-mailer/
```

新しく増えた文面（エムファーム用など）だけを追加します（今ある文面はそのままです）。

```bash
cp -R -n templates ~/Documents/sales-mailer/
```

最後に、必要な部品を更新します。

```bash
cd ~/Documents/sales-mailer && source .venv/bin/activate && pip install -r requirements.txt
```

うまく動かなくなったときは、バックアップしたフォルダ（`sales-mailer-backup-日付`）の名前を `sales-mailer` に戻せば元どおりです。

## ファイル構成

```
run.py                     実行するファイル
exclude.txt                送らない会社のリスト
exclude.mfarm.txt          送らない会社のリスト（エムファーム用）
config.example.toml        Mobirio 用の設定の見本（初回に config.toml としてコピーされます）
config.toml                Mobirio 用の自分の設定（Git には保存されません）
config.mfarm.example.toml  エムファーム用の設定の見本（初回に config.mfarm.toml としてコピーされます）
config.mfarm.toml          エムファーム用の自分の設定（Git には保存されません）
credentials/               Google の鍵ファイルを置く場所（Git には保存されません）
templates/email.txt        メールの文面
templates/form.txt         フォームの文面
templates/mfarm/           エムファーム用のメール・フォームの文面
salesmailer/               プログラム本体
```

## 8. Rデザインスタジオ（自社）用に使う（--config rds）

宮崎市の Web 制作の営業リスト（「営業リスト」タブ）に、info@r-design-studio.jp から送ります。

1. 一度 `python3 run.py check --config rds` を実行すると、`config.rds.toml` が作られます。
2. `config.rds.toml` の `spreadsheet_id` にスプレッドシートの URL（または ID）、`phone` に電話番号を書きます。
3. 文面は `templates/rds/email.txt`（メール）と `templates/rds/form.txt`（フォーム）です。
4. 送らない会社は `exclude.rds.txt` に書きます。

送ったあとは、「営業リスト」タブの **営業ステータス** が「未連絡」から「連絡済」に変わり、
**初回連絡日**・**最終連絡日** に日付が入ります。「返信あり」「商談」「失注」などになっている会社には送りません。

```bash
python3 run.py check --config rds
```

```bash
caffeinate -i python3 run.py mail --config rds
```

```bash
python3 run.py form --config rds
```

## 9. エムファームの国産フルーツピューレ仕入れ先に送る（--config puree）

「国産フルーツピューレ_仕入先30社」の「国産ピューレ30社」タブに、エムファームのアドレス（h-kikuchi@mfarm.net）からお見積り依頼を送ります。

- 「メールアドレス／問い合わせフォームURL」の列にメールアドレスがあればメール、URL があればフォームで送ります。
- 送ったら「結果」タブの「問い合わせ方法」に「メール」「フォーム」、「結果」に「送信済み（日付）」が入ります。
- 「結果」タブの「結果」に何か書いてある会社（電話で連絡した会社など）には送りません。
- 文面は `templates/puree/email.txt`（メール）と `templates/puree/form.txt`（フォーム）、送らない会社は `exclude.puree.txt` です。

```bash
python3 run.py check --config puree
```

```bash
caffeinate -i python3 run.py mail --config puree
```

```bash
python3 run.py form --config puree
```

## 10. エムファームの国産いちご仕入れ先に送る（--config ichigo）

「国産いちご_仕入先30社_年間7000パック」の「国産いちご30社」タブに、エムファームのアドレスからお見積り依頼を送ります。
使い方は 9章（--config puree）と同じで、送ったら「結果」タブに「問い合わせ方法」「結果」が入ります。
文面は `templates/ichigo/email.txt`（メール）と `templates/ichigo/form.txt`（フォーム）、送らない会社は `exclude.ichigo.txt` です。

```bash
python3 run.py check --config ichigo
```

```bash
caffeinate -i python3 run.py mail --config ichigo
```

```bash
python3 run.py form --config ichigo
```

## 11. メールアドレスがない会社のアドレスを探す（find-emails）

リストにメールアドレスがなく、フォームの URL しか書かれていない会社のホームページを見に行き、
「会社概要」「お問い合わせ」「特定商取引法に基づく表記」などのページに公開されているメールアドレスを探します。
見つかったアドレスは確認のうえ、リストのメールアドレスの列に書き込みます（フォームの URL がある場合は後ろに足します）。

```bash
python3 run.py find-emails --config ichigo
```

書き込んだあとは、`mail` コマンドでその会社にもメールで送れるようになります。

## 12. Mobirio の九州30社リストに送る（--config kyushu）

「Mobirio_Kyushu_30」の「営業リスト30社」タブに、Mobirio のアドレス（kikuchi@mobirio.com）・Mobirio の文面で送ります。
このリストにはメールアドレスの列がないので、先に `find-emails` でホームページから公開アドレスを探し、右端に作る「メールアドレス」の列に書き込みます。

Mobirio のアタックリスト（config.toml）で、送った店・電話でお断りされた店・除外した店には、このリストからも送りません
（店名の書き方が違っても、ホームページのアドレスとメールアドレスで同じ店かを判定します）。

```bash
python3 run.py find-emails --config kyushu
```

```bash
python3 run.py check --config kyushu
```

```bash
caffeinate -i python3 run.py mail --config kyushu
```

## 13. Rデザインスタジオのデイサービス100施設に送る（--config dayservice）

「宮崎周辺_デイサービス営業リスト100施設」の「営業リスト」タブに、info@r-design-studio.jp から送ります。
送ったら「営業日」に日付が入ります。「営業ステータス」「先方の反応」に何か書いてある施設には送りません。
メールアドレスがない施設は、`find-emails` でホームページから探せます。市町村での絞り込みは `--pref 西都市` のように指定します。

```bash
python3 run.py find-emails --config dayservice
```

```bash
caffeinate -i python3 run.py mail --config dayservice
```

## 14. エムファームの Bloom 新規営業リストに送る（--config bloom）

「Bloom_宮崎県営業リスト_60事業者」の2つのタブ（宮崎物産協会の会員企業／その他の宮崎県内物産関連企業）に、エムファームのアドレスから送ります。
メールアドレスがあればメール、なければお問い合わせフォームで送ります。電話番号の欄に「営業電話はご遠慮ください」などとある事業者には送りません。
文面は `templates/bloom/email.txt`（メール）と `templates/bloom/form.txt`（フォーム）です。「（要記入）」が残っている間は送信されません。

```bash
python3 run.py check --config bloom
```
