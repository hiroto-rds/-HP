"""営業メール・お問い合わせフォーム送信ツール

使い方（詳しくは README.md）:
  python3 run.py check                 送信対象の件数を確認する
  python3 run.py preview [-n 3]        送信するメールの文面を確認する（送信しない）
  python3 run.py test-mail 自分のアドレス  1通だけ自分宛てにテスト送信する
  python3 run.py mail [--limit 10]     メールを送信する（1日の上限まで）
  python3 run.py form [--limit 10]     フォームを半自動で入力する（送信ボタンは自分で押す）
  どのコマンドも --pref 宮崎 福岡（または --pref 九州）で都道府県ごとに絞り込めます
  どのコマンドも --config mfarm を付けると、config.mfarm.toml の設定（エムファーム用など）で動きます
"""
from __future__ import annotations

import argparse
import random
import sys
import time

from salesmailer.config import PLACEHOLDER, exclude_path, load_config, missing_sender_fields
from salesmailer.selection import Selector, expand_prefectures, in_prefectures, is_search_url
from salesmailer.sheet import ALIASES, SheetClient
from salesmailer.template import TemplateError, load_template, render_message


def show_config(cfg):
    """どの設定（どの会社として）で動いているかを毎回表示して、取り違えを防ぐ。"""
    s = cfg["sender"]
    print(f"■ 設定ファイル: {cfg['_file']}　送信者: {s.get('company', '')} {s.get('last_name', '')} <{s.get('email', '')}>")


def connect(cfg, args=None):
    print("スプレッドシートを読み込んでいます…")
    sheet = SheetClient(cfg)
    leads = sheet.load_leads()
    selector = Selector(cfg, sheet.load_log())
    selector.learn(leads)  # 県で絞り込む前に、全部の店から「電話でお断り」の店名を集める
    # 別のリスト（例：Mobirio のアタックリスト）で送った店・送らない店には、このリストからも送らない
    for entry in cfg["filter"].get("avoid_configs", []):
        name = entry if isinstance(entry, str) else entry["config"]
        label = name if isinstance(entry, str) else entry.get("label", name)
        print(f"{label} の送信履歴も確認しています…")
        other_cfg = load_config(name)
        other_sheet = SheetClient(other_cfg)
        other_leads = other_sheet.load_leads()
        other = Selector(other_cfg, other_sheet.load_log())
        other.learn(other_leads)
        selector.avoid(label, other, other_leads)
    words = getattr(args, "pref", None)
    if words:
        wanted = expand_prefectures(words)
        # 都道府県のほか、「市町村」「所在地」の列で市町村名（例：--pref 西都市 国富町）でも絞り込める
        leads = [
            l for l in leads
            if in_prefectures(l.prefecture, wanted)
            or any(w in l.values.get("市町村", "") + l.values.get("所在地", "") for w in wanted)
        ]
        print(f"都道府県で絞り込み: {'・'.join(wanted)}（{len(leads)} 件）")
        if not leads:
            sys.exit("指定した都道府県の会社がありません。都道府県名を確認してください。")
    return sheet, leads, selector


def require_sender(cfg):
    missing = missing_sender_fields(cfg)
    if missing:
        sys.exit(f"{cfg['_file']} の [sender] に「（要記入）」が残っています: " + ", ".join(missing))


def require_mail_account(cfg):
    """送信者アドレスが Mac の「メール」アプリに登録されているか、送る前に確認する。"""
    from salesmailer.mac_mail import MailError, check_sender

    try:
        check_sender(cfg["sender"]["email"])
    except MailError as e:
        sys.exit(f"送信できません: {e}")


def render_all(cfg, section, candidates):
    """送信前に全件の文面を作ってみて、差し込みミスがあれば送信を始めない。

    [mail] / [form] の alt_templates に書いた条件（列の値にその言葉が入っている）に当てはまる会社には、別の文面を使う。
    """
    try:
        def checked(path):
            template = load_template(path)
            if PLACEHOLDER in template[0] + template[1]:
                raise TemplateError(f"{path} に「{PLACEHOLDER}」が残っています。件名と本文を書いてください。")
            return template

        default = checked(cfg[section]["template"])
        alts = [(a["column"], a["contains"], checked(a["template"])) for a in cfg[section].get("alt_templates", [])]

        def template_for(lead):
            for column, word, template in alts:
                if word in lead.values.get(column, ""):
                    return template
            return default

        return [(lead, target, *render_message(template_for(lead), lead, cfg["sender"])) for lead, target in candidates]
    except TemplateError as e:
        sys.exit(f"文面テンプレートの問題: {e}")


def confirm(question: str) -> bool:
    return input(f"{question} (y/N) > ").strip().lower() in ("y", "yes")


# ---------------- コマンド ----------------

# 会社名・メール・フォームの列は、見出しが合っていないと送信対象を正しく選べない
REQUIRED_COLUMNS = ("shop_name", "email", "form_url")


def warn_missing_columns(cfg, sheet):
    """[columns] に書いた見出し名が、スプレッドシートに見当たらなければ知らせる。"""
    if not sheet.headers:
        print(f"⚠ 読み込めたタブがありません。{cfg['_file']} の [sheet] tabs のタブ名を確認してください。")
        return
    found = {h for header in sheet.headers.values() for h in header}
    missing = {
        key: name for key, name in cfg["columns"].items()
        if name and name not in found and not found & set(ALIASES.get(key, []))
    }
    required = [f"{k} =「{missing[k]}」" for k in REQUIRED_COLUMNS if k in missing]
    optional = [f"「{n}」" for k, n in missing.items() if k not in REQUIRED_COLUMNS]
    if required:
        print(f"⚠ 次の見出しがスプレッドシートの1行目に見つかりません（{cfg['_file']} の [columns] を直してください）:")
        for m in required:
            print(f"    {m}")
        print(f"  スプレッドシートの見出し: {'、'.join(h for h in next(iter(sheet.headers.values())) if h)}")
    if optional:
        print(f"（参考）次の列はスプレッドシートにないため使いません: {'、'.join(optional)}")


def cmd_check(cfg, args):
    sheet, leads, selector = connect(cfg, args)
    mails = selector.email_candidates(leads)
    forms = selector.form_candidates(leads)
    print(f"\n読み込んだ会社: {len(leads)} 件（タブ: {', '.join(cfg['sheet']['tabs'])}）")
    warn_missing_columns(cfg, sheet)
    print(f"メール送信の対象: {len(mails)} 件（今日の送信済み {selector.sent_today('メール')} / 上限 {cfg['mail']['daily_limit']}）")
    print(f"フォーム送信の対象: {len(forms)} 件（今日の送信済み {selector.sent_today('フォーム')} / 上限 {cfg['form']['daily_limit']}）")
    counts: dict = {}
    for i, items in enumerate((mails, forms)):
        for lead, _ in items:
            counts.setdefault(lead.prefecture or "（空欄）", [0, 0])[i] += 1
    if counts:
        print("\n▼ 都道府県ごとの送信対象")
        for pref, (m, f) in sorted(counts.items(), key=lambda kv: -sum(kv[1])):
            print(f"  {pref}　メール {m} 件 / フォーム {f} 件")
    if args.pref:
        print("\n▼ 会社ごとの状況（メール / フォーム）")
        for lead, mail, form in selector.explain(leads):
            if mail == form:
                print(f"  {lead.label()}\n      送らない：{mail}")
            else:
                print(f"  {lead.label()}\n      メール：{mail}\n      フォーム：{form}")
    refused = [l for l in leads if (r := selector.skip_reason(l)) and r.startswith("電話でお断り")]
    if refused and not args.pref:
        print(f"\n▼ 電話でお断りのため除外: {len(refused)} 件")
        for l in refused:
            print(f"  {l.label()}  {selector.skip_reason(l)[len('電話でお断り'):]}")
    if selector.excludes and not args.pref:
        print(f"\n▼ 送らない会社リスト（{exclude_path(cfg).name}）で除外")
        for name, _ in selector.excludes:
            hits = [l for l in leads if selector.excluded_by(l) == name]
            if hits:
                for l in hits:
                    print(f"  {name} → {l.label()}（{l.tab}）")
            else:
                print(f"  ⚠ {name} → 一致する会社が見つかりません（店名の表記を確認してください）")
    for title, items in (("メール", mails), ("フォーム", forms)):
        if items:
            print(f"\n▼ {title}（先頭10件）")
            for lead, target in items[:10]:
                print(f"  {lead.score_label():>4}  {lead.label()}  {'（Googleでお店のサイトを探す）' if is_search_url(target) else target}")
    missing = missing_sender_fields(cfg)
    if missing:
        print(f"\n⚠ {cfg['_file']} の [sender] に「（要記入）」が残っています: " + ", ".join(missing))


def cmd_preview(cfg, args):
    _, leads, selector = connect(cfg, args)
    messages = render_all(cfg, "mail", selector.email_candidates(leads)[: args.n])
    if not messages:
        print("メール送信の対象がありません。")
    for lead, email, subject, body in messages:
        print("=" * 60)
        print(f"宛先: {email}（{lead.label()}）\n件名: {subject}\n" + "-" * 60 + f"\n{body}")


def cmd_test_mail(cfg, args):
    from salesmailer.mac_mail import MailError, send_mail

    require_sender(cfg)
    require_mail_account(cfg)
    _, leads, selector = connect(cfg)
    # メールの送信先がない設定でも、フォームの送信先や一覧の先頭の会社を見本にして文面を確認できるようにする
    sample = selector.email_candidates(leads)[:1] or selector.form_candidates(leads)[:1] or [(l, "") for l in leads[:1]]
    messages = render_all(cfg, "mail", sample)
    if not messages:
        sys.exit("文面の見本にする会社がありません。")
    lead, _, subject, body = messages[0]
    try:
        send_mail(args.address, f"[テスト] {subject}", body, cfg["sender"]["email"])
    except MailError as e:
        sys.exit(f"送信に失敗しました: {e}")
    print(f"{args.address} に「{lead.shop_name}」宛ての文面でテスト送信しました。届いたメールを確認してください。")


def cmd_mail(cfg, args):
    from salesmailer.mac_mail import MailError, send_mail

    require_sender(cfg)
    require_mail_account(cfg)
    sheet, leads, selector = connect(cfg, args)
    remaining = cfg["mail"]["daily_limit"] - selector.sent_today("メール")
    if args.limit is not None:
        remaining = min(remaining, args.limit)
    if remaining <= 0:
        sys.exit("今日の送信上限に達しています。また明日実行してください。")
    messages = render_all(cfg, "mail", selector.email_candidates(leads)[:remaining])
    if not messages:
        sys.exit("メール送信の対象がありません。")

    low, high = cfg["mail"]["interval_seconds"]
    print(f"\n次の {len(messages)} 件に、{cfg['sender']['email']} からメールを送信します（1通ごとに {low}〜{high} 秒あけます）。")
    for lead, email, _, _ in messages:
        print(f"  {lead.label()}  {email}")
    if not args.yes and not confirm("送信を始めますか？"):
        return

    errors_in_row = 0
    for i, (lead, email, subject, body) in enumerate(messages, start=1):
        try:
            send_mail(email, subject, body, cfg["sender"]["email"])
        except MailError as e:
            print(f"[{i}/{len(messages)}] ✗ {lead.label()} {email}: {e}")
            sheet.record(lead, "メール", "エラー", email, str(e)[:200])
            errors_in_row += 1
            if errors_in_row >= 3:
                sys.exit("3回続けて失敗したため停止しました。メールアプリの状態を確認してください。")
            continue
        errors_in_row = 0
        sheet.record(lead, "メール", "送信済み", email)
        print(f"[{i}/{len(messages)}] ✓ {lead.label()} {email}")
        if i < len(messages):
            wait = random.randint(low, high)
            print(f"  次の送信まで {wait} 秒待ちます…（中断は Ctrl+C）")
            time.sleep(wait)
    print("\n完了しました。送信結果はスプレッドシートの送信ログタブに記録しています。")


FORM_HELP = "Enter=送信した  s=スキップ  n=営業お断り（今後送らない）  r=今のページに入力し直す  g=Googleで探す  q=終了"


def cmd_find_emails(cfg, args):
    """メールアドレスがない会社のホームページを見て、公開されているアドレスを探す。"""
    from salesmailer.email_finder import find_emails
    from salesmailer.selection import extract_url, shop_key

    sheet, leads, selector = connect(cfg, args)
    targets, seen = [], set()
    for lead in leads:
        key = shop_key(lead) or lead.lead_id
        if key in seen or selector.skip_reason(lead) or selector.email_for(lead):
            continue
        seen.add(key)
        targets.append(lead)
    if args.limit is not None:
        targets = targets[: args.limit]
    if not targets:
        sys.exit("メールアドレスを探す会社がありません（全社にアドレスがあるか、送らない条件に当てはまります）。")
    print(f"\nメールアドレスがない {len(targets)} 社のホームページを調べます（1社あたり10〜30秒ほどかかります）。\n")
    found = []
    for i, lead in enumerate(targets, start=1):
        urls = [u for u in (extract_url(lead.get("homepage")), extract_url(lead.get("form_url"))) if u]
        print(f"[{i}/{len(targets)}] {lead.label()} … ", end="", flush=True)
        results = find_emails(urls) if urls else []
        if results:
            email, page = results[0]
            others = f"（ほかに {len(results) - 1} 件）" if len(results) > 1 else ""
            print(f"{email}{others}\n      掲載ページ: {page}")
            found.append((lead, email))
        else:
            print("見つかりませんでした" if urls else "ホームページのURLがありません")
    print(f"\n見つかった会社: {len(found)} / {len(targets)} 社")
    if not found:
        return
    print("見つかったアドレスは、各社のホームページに書かれていたものです。念のため、上の掲載ページで確認できます。")
    if not args.yes and not confirm("スプレッドシートのメールアドレスの列に書き込みますか？"):
        print("書き込みませんでした。")
        return
    for lead, email in found:
        print(f"  {lead.shop_name}: {sheet.write_email(lead, email)}")
    print("\n書き込みました。python3 run.py check で、メールで送れる会社が増えたか確認してください。")


def cmd_form(cfg, args):
    from playwright.sync_api import sync_playwright

    from salesmailer.form_filler import build_values, fill_page, find_captcha, find_contact_link, page_warnings
    from salesmailer.selection import search_url

    require_sender(cfg)
    sheet, leads, selector = connect(cfg, args)
    remaining = cfg["form"]["daily_limit"] - selector.sent_today("フォーム")
    if args.limit is not None:
        remaining = min(remaining, args.limit)
    if remaining <= 0:
        sys.exit("今日のフォーム送信の上限に達しています。")
    messages = render_all(cfg, "form", selector.form_candidates(leads))
    if not messages:
        sys.exit("フォーム送信の対象がありません。")
    print(f"\nフォーム送信の対象は {len(messages)} 件です（今日はあと {remaining} 件まで）。")
    print("ブラウザが開いたら、入力内容を確認して自分で送信ボタンを押してください。")
    print("送信したらブラウザは閉じずに、ターミナルに戻ってキーを押してください。")
    print(f"操作: {FORM_HELP}\n")

    sent = 0
    with sync_playwright() as p:
        channel = cfg["form"].get("browser_channel") or None
        browser = page = None

        def live_page():
            """ブラウザのウィンドウやタブが閉じられていたら、開き直す。"""
            nonlocal browser, page
            if browser is None or not browser.is_connected():
                browser = p.chromium.launch(headless=False, channel=channel)
                page = None
            if page is None or page.is_closed():
                page = browser.new_page(viewport={"width": 1200, "height": 900})
            return page

        def open_url(url):
            page = live_page()
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1500)
            return page

        for i, (lead, url, subject, body) in enumerate(messages, start=1):
            if sent >= remaining:
                print("今日の上限に達したので終了します。")
                break
            print("=" * 60)
            print(f"[{i}/{len(messages)}] {lead.label()}  {'（公式サイトの登録なし → Googleで検索）' if is_search_url(url) else url}")
            values = build_values(cfg["sender"], subject, body)
            try:
                try:
                    page = open_url(url)
                except Exception:
                    page = open_url(url)  # 閉じられたウィンドウを開き直して、もう一度だけ試す
            except Exception as e:
                print(f"  ✗ ページを開けませんでした（{type(e).__name__}）")
                sheet.record(lead, "フォーム", "エラー", url, "ページを開けない")
                continue

            answer = ""
            contact_tried = False  # ホームページからお問い合わせページを自動で探したか
            while True:
                if page.is_closed():
                    print("  ⚠ ブラウザが閉じられていたので開き直しました。")
                    page = open_url(url)
                captcha = None if is_search_url(page.url) else find_captcha(page)
                if captcha:
                    print(f"  → 画像認証（{captcha}）があるため、送らずにスキップしました")
                    sheet.record(lead, "フォーム", "画像認証あり", page.url, captcha)
                    answer = "captcha"
                    break
                if is_search_url(page.url):
                    print("  Googleでお店を検索しました。お店の公式サイトを開き、問い合わせページを表示してから r を押してください。")
                    print("  見つからない場合や、問い合わせフォームがない場合は s を押してください。")
                else:
                    for w in page_warnings(page, [lead.shop_name, lead.get("company")]):
                        print(f"  ⚠ {w}")
                    result = fill_page(page, values)
                    if "お問い合わせ内容" not in result.filled and not contact_tried:
                        # 本文を入れる欄がない（ホームページのトップなど）ときは、お問い合わせページを探して開く
                        contact_tried = True
                        link = find_contact_link(page)
                        if link:
                            try:
                                page.goto(link, wait_until="domcontentloaded", timeout=30000)
                                page.wait_for_timeout(1500)
                                print(f"  お問い合わせページを開きました: {link}")
                                continue
                            except Exception as e:
                                print(f"  ✗ お問い合わせページを開けませんでした（{type(e).__name__}）")
                    if result.filled:
                        print("  入力した項目: " + "、".join(result.filled))
                    else:
                        print("  ⚠ 入力欄が見つかりません。ブラウザで問い合わせページを開いてから r を押してください。")
                    for w in result.warnings:
                        print(f"  ⚠ {w}")
                    print("  ※ 選択肢・チェックボックス・未入力の欄は、ブラウザで直接入力してください。")
                answer = input(f"  {FORM_HELP}\n  > ").strip().lower()
                if answer == "g":
                    try:
                        page = live_page()
                        page.goto(search_url(lead), wait_until="domcontentloaded", timeout=30000)
                    except Exception as e:
                        print(f"  ✗ Google検索を開けませんでした（{type(e).__name__}）")
                    continue
                if answer == "" and not page.is_closed() and is_search_url(page.url):
                    print("  まだGoogle検索のページです。問い合わせページを開いて r、見つからなければ s を押してください。")
                    continue
                if answer != "r":
                    break

            if answer == "captcha":
                continue
            if answer == "q":
                print("終了します。")
                break
            if answer == "s":
                sheet.record(lead, "フォーム", "スキップ", url)
                print("  → スキップとして記録しました")
            elif answer == "n":
                sheet.record(lead, "フォーム", "営業お断り", url)
                print("  → 営業お断りとして記録しました（今後は送りません）")
            else:
                sheet.record(lead, "フォーム", "送信済み", page.url)
                sent += 1
                print("  → 送信済みとして記録しました")
        if browser is not None and browser.is_connected():
            browser.close()
    print(f"\n今回フォームで送信した件数: {sent} 件")


def main():
    config_help = "使う設定ファイル（例: --config mfarm → config.mfarm.toml）。省略すると config.toml"
    parser = argparse.ArgumentParser(description="スプレッドシートの会社リストに営業メール・フォームを送るツール")
    parser.add_argument("--config", "-c", help=config_help)
    # --config はコマンドの前でも後ろでも書けるようにする（python3 run.py check --config mfarm でも可）
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--config", "-c", default=argparse.SUPPRESS, help=config_help)
    sub = parser.add_subparsers(dest="command", required=True)
    pref_help = "都道府県・地方で絞り込む（例: --pref 宮崎 福岡 / --pref 九州）"
    search_help = "公式フォームの登録がない会社も、Google検索で探して対象にする"
    p = sub.add_parser("check", parents=[common], help="送信対象の件数を確認する")
    p.add_argument("--pref", nargs="+", help=pref_help)
    p.add_argument("--search", action="store_true", help=search_help)
    p = sub.add_parser("preview", parents=[common], help="メール文面を確認する（送信しない）")
    p.add_argument("-n", type=int, default=3, help="表示する件数")
    p.add_argument("--pref", nargs="+", help=pref_help)
    p = sub.add_parser("test-mail", parents=[common], help="自分宛てにテスト送信する")
    p.add_argument("address", help="テストメールの宛先（自分のアドレス）")
    p = sub.add_parser("mail", parents=[common], help="メールを送信する")
    p.add_argument("--limit", type=int, help="今回送る件数の上限")
    p.add_argument("--yes", action="store_true", help="確認を省略して送信を始める")
    p.add_argument("--pref", nargs="+", help=pref_help)
    p = sub.add_parser("find-emails", parents=[common], help="メールアドレスがない会社のホームページから、公開されているアドレスを探す")
    p.add_argument("--limit", type=int, help="今回調べる会社の数の上限")
    p.add_argument("--yes", action="store_true", help="確認を省略してスプレッドシートに書き込む")
    p.add_argument("--pref", nargs="+", help=pref_help)
    p = sub.add_parser("form", parents=[common], help="フォームを半自動で入力する")
    p.add_argument("--limit", type=int, help="今回送る件数の上限")
    p.add_argument("--pref", nargs="+", help=pref_help)
    p.add_argument("--search", action="store_true", help=search_help)
    args = parser.parse_args()

    cfg = load_config(args.config)
    show_config(cfg)
    if getattr(args, "search", False):
        cfg["form"]["search_when_no_form"] = True
    commands = {"check": cmd_check, "preview": cmd_preview, "test-mail": cmd_test_mail, "mail": cmd_mail, "form": cmd_form, "find-emails": cmd_find_emails}
    try:
        commands[args.command](cfg, args)
    except KeyboardInterrupt:
        print("\n中断しました。ここまでの送信結果は送信ログに記録済みです。")


if __name__ == "__main__":
    main()
