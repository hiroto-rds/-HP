"""Google スプレッドシートの読み書き。"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import datetime

from .config import resolve_path

# OAuth でログインしたあとの許可情報を保存するファイル（設定ファイルの token_file で変更できる）
DEFAULT_TOKEN_FILE = "credentials/token.json"

LOG_HEADER = ["日時", "方法", "結果", "リードID", "店名", "都道府県", "宛先", "タブ", "メモ"]

# この結果が記録された会社には、次回以降は送らない（「エラー」だけは再挑戦する）
FINAL_RESULTS = {"送信済み", "スキップ", "営業お断り", "フォームなし", "画像認証あり"}

# [columns] の見出しがないタブで代わりに使う見出し（元のリスト「モビリオ」タブなど）
ALIASES = {
    "shop_name": ["店名"],
    "email": ["メールアドレス"],
    "homepage": ["公式ホームページURL", "公式サイト", "ホームページ", "URL ※HP以外もあり"],
}
def clean_header(text: str) -> str:
    """見出しの前後の空白と、セル内の改行を取り除く（「メールアドレス／⏎問い合わせフォームURL」など）。"""
    return re.sub(r"\s*\n\s*", "", (text or "").strip())


PREF_RE = re.compile(r"(東京都|北海道|京都府|大阪府|[^\s都道府県]{2,3}県)")


@dataclass
class Lead:
    tab: str
    row: int  # スプレッドシート上の行番号（1始まり）
    values: dict = field(repr=False)
    cols: dict = field(repr=False)  # [columns] の設定
    header_row: int = 1  # 見出しの行番号
    linked: "Lead | None" = field(default=None, repr=False)  # 元のリストの行に対応する、01タブなどの行
    source: "Lead | None" = field(default=None, repr=False)  # 01タブなどの行に対応する、元のリストの行

    def column(self, key: str) -> str | None:
        """[columns] のキー名（shop_name など）に当たる、このタブの見出し名。"""
        for name in [self.cols.get(key, "")] + ALIASES.get(key, []):
            if name and name in self.values:
                return name
        return None

    def has(self, key: str) -> bool:
        return self.column(key) is not None

    def get(self, key: str) -> str:
        """[columns] のキー名（shop_name など）で値を取り出す。"""
        name = self.column(key)
        return self.values[name].strip() if name else ""

    @property
    def lead_id(self) -> str:
        return self.get("lead_id") or (self.linked.lead_id if self.linked else f"{self.tab}!{self.row}")

    @property
    def shop_name(self) -> str:
        return self.get("shop_name")

    @property
    def score(self) -> int:
        """点数の高い会社から送る。「A」「B」のような優先度の場合は A が一番高い。"""
        value = self.get("score")
        try:
            return int(float(value))
        except ValueError:
            grade = {"S": 5, "A": 4, "B": 3, "C": 2, "D": 1}.get(value[:1].upper()) if value else None
            if grade is not None:
                return grade
            return self.linked.score if self.linked else -1

    def score_label(self) -> str:
        value = self.get("score")
        try:
            return f"{int(float(value))}点"
        except ValueError:
            return value or "-"

    @property
    def prefecture(self) -> str:
        """都道府県。都道府県の列がなければ「住所」から取り出す（「鹿児島県阿久根市」のような列も都道府県だけにする）。"""
        value = self.values.get(self.cols.get("prefecture", "都道府県"), "").strip()
        m = PREF_RE.match(value or self.values.get("住所", "").strip())
        if m:
            return m.group(1)
        return value or (self.linked.prefecture if self.linked else "")

    def label(self) -> str:
        pref = self.prefecture
        return f"{self.shop_name}（{pref}）" if pref else self.shop_name


class SheetClient:
    def __init__(self, cfg: dict):
        import gspread

        self._gspread = gspread
        self.cfg = cfg
        self.cols = cfg["columns"]
        token = resolve_path(cfg["sheet"].get("token_file") or DEFAULT_TOKEN_FILE)
        gc, hint = self._authorize(gspread, resolve_path(cfg["sheet"]["credentials_file"]), token)
        try:
            self.book = gc.open_by_key(cfg["sheet"]["spreadsheet_id"])
        except (gspread.exceptions.SpreadsheetNotFound, gspread.exceptions.APIError) as e:
            raise SystemExit(f"スプレッドシートを開けませんでした。\n{hint}\n（詳細: {e}）")
        self._log_ws = None
        self.headers: dict[str, list[str]] = {}  # タブごとの1行目の見出し

    @staticmethod
    def _authorize(gspread, cred, token):
        """credentials フォルダの JSON の種類に合わせて、Google にログインする。

        - OAuth クライアント（デスクトップアプリ）: 初回だけブラウザで自分の Google アカウントにログイン
        - サービスアカウントの鍵: そのまま接続
        """
        if not cred.exists():
            found = [p for p in cred.parent.glob("*.json") if not p.name.startswith("token")]
            if len(found) != 1:
                raise SystemExit(
                    f"Google の認証ファイルが見つかりません: {cred}\n"
                    "README の「Google スプレッドシートとの接続」の手順で作成してください。"
                )
            cred = found[0]
        info = json.loads(cred.read_text(encoding="utf-8"))
        if info.get("type") == "service_account":
            return gspread.service_account(filename=str(cred)), (
                f"サービスアカウント（{info.get('client_email', '')}）に"
                "スプレッドシートを「編集者」として共有してあるか確認してください。"
            )
        if "installed" in info or "web" in info:
            if not token.exists():
                print("ブラウザが開くので、スプレッドシートを編集できる Google アカウントでログインし、「許可」を押してください。")
            gc = gspread.oauth(
                scopes=["https://www.googleapis.com/auth/spreadsheets"],
                credentials_filename=str(cred),
                authorized_user_filename=str(token),
            )
            return gc, "ログインした Google アカウントで、このスプレッドシートを編集できるか確認してください。"
        raise SystemExit(f"{cred.name} は Google の認証ファイルではないようです。")

    # ---------- 読み込み ----------

    def load_leads(self) -> list[Lead]:
        leads = []
        for tab in self.cfg["sheet"]["tabs"]:
            try:
                ws = self.book.worksheet(tab)
            except self._gspread.exceptions.WorksheetNotFound:
                print(f"⚠ タブ「{tab}」が見つからないため読み飛ばします。")
                continue
            rows = ws.get_all_values()
            head = self._header_index(rows)
            if head is None:
                print(f"⚠ タブ「{tab}」に店名の見出しが見つからないため読み飛ばします。")
                continue
            header = [clean_header(h) for h in rows[head]]
            self.headers[tab] = header
            for i, row in enumerate(rows[head + 1:], start=head + 2):
                values = {}
                for h, v in zip(header, row):
                    if h and h not in values:
                        values[h] = v
                lead = Lead(tab=tab, row=i, values=values, cols=self.cols, header_row=head + 1)
                if lead.shop_name:  # 「宮崎」のような地域の区切り行や空行は読み飛ばす
                    leads.append(lead)
        self._link_source_rows(leads)
        self._merge_result_tab(leads)
        return leads

    def _header_index(self, rows: list[list[str]]) -> int | None:
        """店名の見出しがある行（上から10行以内）。上に表題や注意書きの行があるタブもある。"""
        names = {self.cols.get("shop_name", "")} | set(ALIASES["shop_name"])
        for i, row in enumerate(rows[:10]):
            if names & {clean_header(c) for c in row}:
                return i
        return None

    def _link_source_rows(self, leads: list[Lead]) -> None:
        """元のリスト（モビリオ タブ）の行と、それを調べ直した 01 タブなどの行（「元シート行」）を結びつける。

        同じ店に二重に送らないよう、結びついた行はリードIDと対象判定などの条件を共有する。
        """
        source_tab = self.cfg["sheet"].get("source_tab", "モビリオ")
        by_row = {}
        for lead in leads:
            if lead.tab == source_tab:
                continue
            try:
                by_row.setdefault(int(float(lead.values.get("元シート行", ""))), lead)
            except ValueError:
                pass
        for lead in leads:
            if lead.tab == source_tab and lead.row in by_row:
                lead.linked = by_row[lead.row]
                lead.linked.source = lead

    def log_ws(self):
        if self._log_ws is None:
            name = self.cfg["sheet"]["log_tab"]
            try:
                self._log_ws = self.book.worksheet(name)
            except self._gspread.exceptions.WorksheetNotFound:
                self._log_ws = self.book.add_worksheet(title=name, rows=1000, cols=len(LOG_HEADER))
                self._log_ws.append_row(LOG_HEADER, value_input_option="RAW")
            self._log_header = [h.strip() for h in self._log_ws.row_values(1)]
            # 以前のバージョンで作ったログタブには、足りない見出しを右端に追加する
            missing = [h for h in LOG_HEADER if h not in self._log_header]
            if missing:
                ws = self._log_ws
                need = len(self._log_header) + len(missing)
                if ws.col_count < need:
                    ws.add_cols(need - ws.col_count)
                for h in missing:
                    self._log_header.append(h)
                    ws.update_cell(1, len(self._log_header), h)
        return self._log_ws

    def load_log(self) -> list[dict]:
        rows = self.log_ws().get_all_values()
        if not rows:
            return []
        header = rows[0]
        return [dict(zip(header, r)) for r in rows[1:]]

    # ---------- 書き込み ----------

    def record(self, lead: Lead, method: str, result: str, target: str, memo: str = "") -> dict:
        """送信ログに1行追加し、送信済みならリストの「アプローチ回数」「最終コンタクト」も更新する。"""
        now = datetime.now().strftime("%Y-%m-%d %H:%M")
        entry = {
            "日時": now, "方法": method, "結果": result, "リードID": lead.lead_id, "店名": lead.shop_name,
            "都道府県": lead.prefecture, "宛先": target, "タブ": lead.tab, "メモ": memo,
        }
        ws = self.log_ws()
        ws.append_row([entry.get(h, "") for h in self._log_header], value_input_option="RAW")
        if result == "送信済み":
            # 01タブと元のリスト（モビリオ タブ）の両方の「最終コンタクト」を更新する
            for target_lead in filter(None, [lead, lead.linked, lead.source]):
                self._mark_contacted(target_lead, method, now[:10])
            self._write_result_tab(lead, method, now[:10])
        return entry

    # ---------- 結果を書くタブ（[record.result_tab]） ----------
    # 会社名・「問い合わせ方法」・「結果」の列がある別のタブに、送った方法と日付を書く。
    # そのタブに手で書いた「結果」も読み込むので、[filter.skip_when] で送らない条件に使える。

    def _result_tab(self):
        conf = self.cfg.get("record", {}).get("result_tab")
        if not conf:
            return None, None, None
        try:
            ws = self.book.worksheet(conf["tab"])
        except self._gspread.exceptions.WorksheetNotFound:
            print(f"⚠ 結果を書くタブ「{conf['tab']}」が見つかりません。")
            return None, None, None
        return conf, ws, ws.get_all_values()

    @staticmethod
    def _result_layout(conf, rows):
        """見出しの行番号と、「問い合わせ方法」「結果」の列番号（0始まり）。"""
        names = [conf.get("method_column", ""), conf.get("result_column", "")]
        for i, row in enumerate(rows[:10]):
            cells = [c.strip() for c in row]
            if any(n and n in cells for n in names):
                return i, [cells.index(n) if n in cells else None for n in names]
        return None, [None, None]

    @staticmethod
    def _result_rows(rows, head):
        """会社名（正規化）→ 行番号（0始まり）。どの列に会社名があってもよい。"""
        from .config import normalize_name

        found = {}
        for i, row in enumerate(rows[head + 1:], start=head + 1):
            for cell in row:
                key = normalize_name(cell)
                if key and not key.isdigit():
                    found.setdefault(key, i)
        return found

    def _merge_result_tab(self, leads: list[Lead]) -> None:
        from .config import normalize_name

        conf, ws, rows = self._result_tab()
        if not conf:
            return
        head, cols = self._result_layout(conf, rows)
        if head is None:
            return
        found = self._result_rows(rows, head)
        names = [conf.get("method_column", ""), conf.get("result_column", "")]
        for lead in leads:
            i = found.get(normalize_name(lead.shop_name))
            if i is None:
                continue
            for name, col in zip(names, cols):
                if name and col is not None and name not in lead.values:
                    lead.values[name] = rows[i][col] if col < len(rows[i]) else ""

    def _write_result_tab(self, lead: Lead, method: str, date: str) -> None:
        from .config import normalize_name

        conf, ws, rows = self._result_tab()
        if not conf:
            return
        head, (method_col, result_col) = self._result_layout(conf, rows)
        i = self._result_rows(rows, head).get(normalize_name(lead.shop_name)) if head is not None else None
        if i is None:
            print(f"  ⚠ 「{conf['tab']}」タブに {lead.shop_name} の行が見つからず、結果を書けませんでした。")
            return
        a1 = self._gspread.utils.rowcol_to_a1
        updates = []
        if method_col is not None:
            updates.append({"range": a1(i + 1, method_col + 1), "values": [[method]]})
        if result_col is not None:
            updates.append({"range": a1(i + 1, result_col + 1), "values": [[f"{conf.get('result_value', '送信済み')}（{date}）"]]})
        if updates:
            ws.batch_update(updates, value_input_option="RAW")

    def _mark_contacted(self, lead: Lead, method: str, date: str) -> None:
        ws = self.book.worksheet(lead.tab)
        header = [clean_header(h) for h in ws.row_values(lead.header_row)]
        row = self._locate_row(ws, header, lead)
        if row is None:
            print(f"  ⚠ 「{lead.tab}」で {lead.lead_id} の行が見つからず、最終コンタクトを更新できませんでした。")
            return
        current = ws.row_values(row)
        updates = []
        count_col = self._col(header, "approach_count")
        if count_col:
            old = current[count_col - 1] if len(current) >= count_col else ""
            try:
                count = int(float(old)) + 1
            except ValueError:
                count = 1
            updates.append((count_col, count))
        record = self.cfg.get("record", {})
        last_col = self._col(header, "last_contact")
        if last_col:
            updates.append((last_col, f"{date} {method}" if record.get("last_contact_with_method", True) else date))
        first_col = self._col(header, "first_contact")
        if first_col and not (current[first_col - 1].strip() if len(current) >= first_col else ""):
            updates.append((first_col, date))
        # 「営業ステータス」が未連絡（空欄）なら、送ったあとの値（「連絡済」など）にする
        status_col = self._col(header, "status")
        if status_col:
            old_status = current[status_col - 1].strip() if len(current) >= status_col else ""
            if old_status in record.get("status_before", ["", "未連絡"]):
                updates.append((status_col, record.get("status_value", "連絡済")))
        if updates:
            a1 = self._gspread.utils.rowcol_to_a1
            ws.batch_update(
                [{"range": a1(row, c), "values": [[v]]} for c, v in updates],
                value_input_option="RAW",
            )

    def write_email(self, lead: Lead, email: str) -> str:
        """ホームページで見つけたメールアドレスを、リストのメールアドレスの列に書く。

        その列にフォームの URL が入っている場合は「URL ／ メールアドレス」のように後ろに足し、
        「不明」「要問い合わせ」などはメールアドレスに置き換える。すでにアドレスがあれば何もしない。
        """
        ws = self.book.worksheet(lead.tab)
        header = [clean_header(h) for h in ws.row_values(lead.header_row)]
        col = self._col(header, "email")
        if not col and self.cols.get("email"):
            # メールアドレスの列がないリストには、見出しの右端に列を作る
            col = len(header) + 1
            if ws.col_count < col:
                ws.add_cols(col - ws.col_count)
            ws.update_cell(lead.header_row, col, self.cols["email"])
            header.append(self.cols["email"])
        row = self._locate_row(ws, header, lead) if col else None
        if not col or row is None:
            return "書き込めませんでした（列か行が見つかりません）"
        current = ws.row_values(row)
        old = current[col - 1].strip() if len(current) >= col else ""
        if "@" in old:
            return "すでにアドレスがあります"
        new = f"{old} ／ {email}" if "http" in old else email
        ws.batch_update([{"range": self._gspread.utils.rowcol_to_a1(row, col), "values": [[new]]}], value_input_option="RAW")
        return "書き込みました"

    def _col(self, header: list[str], key: str) -> int | None:
        for name in [self.cols.get(key, "")] + ALIASES.get(key, []):
            if name and name in header:
                return header.index(name) + 1
        return None

    def _locate_row(self, ws, header: list[str], lead: Lead) -> int | None:
        """読み込み後に行の並べ替え・挿入があっても正しい行に書くため、リードID（なければ店名）で行を探し直す。"""
        key = "lead_id" if lead.get("lead_id") else "shop_name"
        col = self._col(header, key)
        if col is None:
            return lead.row
        values = [v.strip() for v in ws.col_values(col)]
        if len(values) >= lead.row and values[lead.row - 1] == lead.get(key):
            return lead.row
        for i, v in enumerate(values, start=1):
            if i > lead.header_row and v == lead.get(key):
                return i
        return None
