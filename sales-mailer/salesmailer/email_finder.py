"""会社のホームページから、公開されているメールアドレスを探す（find-emails コマンド）。

トップページ・お問い合わせページと、そこからリンクされている「会社概要」「特定商取引法に基づく表記」などの
ページだけを見に行く。見つかったアドレスは、そのページに実際に書かれていたものだけを返す。
"""
from __future__ import annotations

import html
import re
import time
from urllib.parse import urljoin, urlparse

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}")
LINK_RE = re.compile(r"""<a\s[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>(.*?)</a>""", re.I | re.S)
TAG_RE = re.compile(r"<[^>]+>")
# 会社のメールアドレスが載っていそうなページ
USEFUL_LINK_RE = re.compile(
    r"会社概要|会社案内|企業情報|組合概要|事業所|特定商取引|特商法|お問い?合わ?せ|問合せ|連絡先|アクセス|"
    r"company|corporate|about|profile|outline|tokushoho|law|legal|contact|inquiry|access",
    re.I,
)
# メールアドレスに見えても、画像ファイル名やサンプルなど違うもの
NOT_EMAIL_RE = re.compile(r"\.(png|jpe?g|gif|svg|webp|css|js)$|example\.|sentry|wixpress|@2x|@3x|xxx|sample|your", re.I)
MAX_PAGES = 6
USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Safari/605.1.15"


def _fetch(url: str) -> str:
    try:
        import requests
    except ImportError:  # requests がない環境では標準ライブラリで取得する
        from urllib.request import Request, urlopen

        try:
            with urlopen(Request(url, headers={"User-Agent": USER_AGENT}), timeout=15) as r:
                return r.read().decode(r.headers.get_content_charset() or "utf-8", errors="replace")
        except Exception:
            return ""
    try:
        r = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=15)
        if r.status_code >= 400:
            return ""
        if not r.encoding or r.encoding.lower() == "iso-8859-1":
            r.encoding = r.apparent_encoding
        return r.text
    except Exception:
        return ""


def _emails_in(page: str) -> list[str]:
    text = html.unescape(page)
    text = text.replace("＠", "@").replace("[at]", "@").replace("(at)", "@").replace("［at］", "@")
    found = []
    for e in EMAIL_RE.findall(text):
        e = e.strip(".").lower()
        if not NOT_EMAIL_RE.search(e) and e not in found:
            found.append(e)
    return found


def _site(url: str) -> str:
    host = urlparse(url).netloc.lower()
    return host[4:] if host.startswith("www.") else host


def find_emails(start_urls: list[str]) -> list[tuple[str, str]]:
    """ホームページを見て回り、(メールアドレス, 書かれていたページの URL) の一覧を返す。

    ホームページと同じドメインのアドレスを先に並べる。
    """
    start_urls = [u for u in start_urls if u.startswith("http")]
    if not start_urls:
        return []
    sites = {_site(u) for u in start_urls}
    queue, seen, results = list(dict.fromkeys(start_urls)), set(), []
    while queue and len(seen) < MAX_PAGES:
        url = queue.pop(0)
        if url in seen:
            continue
        seen.add(url)
        page = _fetch(url)
        time.sleep(1)  # 相手のサイトに負担をかけないよう、1ページごとに少し待つ
        if not page:
            continue
        for e in _emails_in(page):
            if e not in [r[0] for r in results]:
                results.append((e, url))
        for href, label in LINK_RE.findall(page):
            link = urljoin(url, href.strip())
            if link.startswith("mailto:"):
                for e in _emails_in(link[7:]):
                    if e not in [r[0] for r in results]:
                        results.append((e, url))
                continue
            if _site(link) in sites and USEFUL_LINK_RE.search(href + " " + TAG_RE.sub("", label)):
                if link not in seen and link not in queue:
                    queue.append(link)
    return sorted(results, key=lambda r: not any(r[0].endswith("@" + s) or r[0].endswith("." + s) for s in sites))
