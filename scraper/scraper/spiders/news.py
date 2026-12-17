"""
Reads every source in scraper/feeds.yaml and yields one item per article.
The pipeline then keeps only articles that match a keyword (unless the source has save_all).

Hourly run:       scrapy crawl news
Some sources:     scrapy crawl news -a only="Reuters,RFA"
Backfill:         scrapy crawl news -a since=quarter              (start of this quarter -> now)
                  scrapy crawl news -a since=2026-10-01 -a until=2026-12-31
                  Backfill searches GDELT for every source that has a `gdelt:` or `domain:`.
"""
import calendar
import html
import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

import feedparser
import psycopg
import scrapy
import yaml

from ..keywords import load_keywords, search_query

DEFAULT_FEEDS_FILE = Path(__file__).resolve().parents[2] / "feeds.yaml"
TAG_RE = re.compile(r"<[^>]+>")
UNSAFE_RE = re.compile(r"<(script|style|iframe|object|embed|form)\b.*?</\1\s*>|<(script|iframe|object|embed)\b[^>]*/?>", re.I | re.S)
WS_RE = re.compile(r"\s+")

GDELT_API = "https://api.gdeltproject.org/api/v2/doc/doc"
GDELT_MAX = 250                        # most articles GDELT returns per request
BACKFILL_CHUNK = timedelta(days=7)     # first try one week per request...
MIN_WINDOW = timedelta(hours=1)        # ...split down to 1 hour if a week has more than 250


def clean_text(value: str | None, limit: int = 1000) -> str:
    if not value:
        return ""
    text = html.unescape(TAG_RE.sub(" ", value))
    return WS_RE.sub(" ", text).strip()[:limit]


def content_html(entry) -> str:
    """Full article HTML if the feed includes it (WordPress feeds usually do), minus scripts/embeds."""
    parts = entry.get("content") or []
    html_text = max((c.get("value", "") for c in parts), key=len, default="")
    return UNSAFE_RE.sub("", html_text).strip()[:200_000]


def to_datetime(struct) -> datetime | None:
    if not struct:
        return None
    return datetime.fromtimestamp(calendar.timegm(struct), tz=timezone.utc)


def gdelt_url(domain: str, keyword_part: str, start: datetime | None = None, end: datetime | None = None) -> str:
    """GDELT news search for one site. Last 24h by default, or an exact start/end window."""
    q = f"domain:{domain}" + (f" {keyword_part}" if keyword_part else "")
    when = (
        f"&startdatetime={start:%Y%m%d%H%M%S}&enddatetime={end:%Y%m%d%H%M%S}"
        if start and end else "&timespan=24h"
    )
    return f"{GDELT_API}?query={quote(q)}&mode=ArtList&format=json&maxrecords={GDELT_MAX}{when}&sort=DateDesc"


def parse_since(value: str) -> datetime:
    now = datetime.now(timezone.utc)
    if value.strip().lower() in ("quarter", "q", ""):
        return datetime(now.year, 3 * ((now.month - 1) // 3) + 1, 1, tzinfo=timezone.utc)
    return datetime.strptime(value.strip(), "%Y-%m-%d").replace(tzinfo=timezone.utc)


def parse_until(value: str | None) -> datetime:
    now = datetime.now(timezone.utc)
    if not value or not value.strip():
        return now
    end = datetime.strptime(value.strip(), "%Y-%m-%d").replace(tzinfo=timezone.utc) + timedelta(days=1)
    return min(end, now)


class NewsSpider(scrapy.Spider):
    name = "news"
    custom_settings = {
        "ITEM_PIPELINES": {"scraper.pipelines_news.NewsPipeline": 300},
        "USER_AGENT": "Mozilla/5.0 (compatible; scrape-stack-news/1.0; RSS reader)",
        "DOWNLOAD_DELAY": 0.5,
        "CONCURRENT_REQUESTS_PER_DOMAIN": 2,
        "RETRY_TIMES": 3,
        "DOWNLOAD_TIMEOUT": 30,  # a site that stalls fails after 30s instead of holding up the run
        # GDELT asks for about one request every 5 seconds
        "DOWNLOAD_SLOTS": {"gdelt": {"concurrency": 1, "delay": 6}},
        "CLOSESPIDER_TIMEOUT": 0,  # backfills can take a while; the workflow has its own time limit
    }

    def __init__(self, only=None, since=None, until=None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        feeds_file = Path(os.getenv("FEEDS_FILE", DEFAULT_FEEDS_FILE))
        self.sources = yaml.safe_load(feeds_file.read_text())["sources"]
        if only:
            wanted = {s.strip().lower() for s in only.split(",") if s.strip()}
            self.sources = [s for s in self.sources if s["name"].lower() in wanted]
        # Sources whose every article is kept, regardless of keywords
        self.save_all_sources = {s["name"] for s in self.sources if s.get("save_all")}
        # feed_url -> {"source", "items", "error"}; written to feed_status by the pipeline (not in backfill)
        self.feed_stats = {}
        self.backfill = since is not None
        if self.backfill:
            self.since = parse_since(since)
            self.until = parse_until(until)
            self.backfill_requests = 0
            self.backfill_errors: list[str] = []

    def _stat(self, url, source):
        return self.feed_stats.setdefault(url, {"source": source, "items": 0, "error": None})

    def _gdelt_request(self, source, domain, keyword_part, start=None, end=None):
        url = gdelt_url(domain, keyword_part, start, end)
        self._stat(url, source)
        return scrapy.Request(
            url,
            callback=self.parse_gdelt,
            errback=self.feed_error,
            cb_kwargs={"source": source, "feed_url": url},
            meta={"download_slot": "gdelt", "window": (domain, keyword_part, start, end)},
            dont_filter=True,
        )

    async def start(self):
        with psycopg.connect(os.environ["DATABASE_URL"], prepare_threshold=None) as conn:
            keyword_part = search_query(load_keywords(conn))

        if self.backfill:
            self.logger.info("Backfill %s → %s", self.since, self.until)
            for src in self.sources:
                domain = src.get("gdelt") or src.get("domain")
                if not domain:
                    self.logger.warning("%s: no domain in feeds.yaml, can't backfill", src["name"])
                    continue
                # save_all sources: every article from the site; others: only keyword matches
                kp = "" if src.get("save_all") else keyword_part
                t = self.since
                while t < self.until:
                    end = min(t + BACKFILL_CHUNK, self.until)
                    yield self._gdelt_request(src["name"], domain, kp, t, end)
                    t = end
            return

        for src in self.sources:
            for url in src.get("feeds") or []:
                self._stat(url, src["name"])
                yield scrapy.Request(
                    url,
                    callback=self.parse_feed,
                    errback=self.feed_error,
                    cb_kwargs={"source": src["name"], "feed_url": url},
                    dont_filter=True,
                )
            if src.get("gdelt"):
                yield self._gdelt_request(src["name"], src["gdelt"], keyword_part)

    def parse_feed(self, response, source, feed_url):
        d = feedparser.parse(response.body)
        if not d.entries:
            reason = str(d.get("bozo_exception") or "feed returned no articles")
            self._stat(feed_url, source)["error"] = reason[:300]
            self.logger.warning("%s: %s (%s)", source, reason, feed_url)
            return

        for e in d.entries:
            title = clean_text(e.get("title"), 500)
            link = e.get("link")
            if not title or not link:
                continue
            summary = clean_text(e.get("summary"))
            self._stat(feed_url, source)["items"] += 1
            yield {
                "source": source,
                "title": title,
                "url": link,
                "summary": summary,
                "content": content_html(e),
                "author": clean_text(e.get("author"), 200) or None,
                "published_at": to_datetime(e.get("published_parsed") or e.get("updated_parsed")),
                "feed_url": feed_url,
            }

    def parse_gdelt(self, response, source, feed_url):
        if self.backfill:
            self.backfill_requests += 1
        try:
            data = json.loads(response.text) if response.text.strip() else {}
        except ValueError:
            # GDELT answers bad queries with a plain-text message
            msg = "GDELT: " + response.text.strip()[:250]
            self._stat(feed_url, source)["error"] = msg
            if self.backfill:
                self.backfill_errors.append(f"{source}: {msg}")
            self.logger.warning("%s: GDELT said %r", source, response.text[:200])
            return

        articles = data.get("articles", [])
        domain, kp, start, end = response.meta["window"]
        # Backfill: a full page means there may be more in this window -> split it in two and ask again
        if self.backfill and start and len(articles) >= GDELT_MAX and (end - start) > MIN_WINDOW:
            mid = start + (end - start) / 2
            yield self._gdelt_request(source, domain, kp, start, mid)
            yield self._gdelt_request(source, domain, kp, mid, end)
            return
        if self.backfill and len(articles) >= GDELT_MAX:
            self.logger.warning("%s: more than %s articles in one hour, some skipped", source, GDELT_MAX)

        for a in articles:
            title = clean_text(a.get("title"), 500)
            link = a.get("url")
            if not title or not link:
                continue
            seen = a.get("seendate")
            try:
                published = datetime.strptime(seen, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc) if seen else None
            except ValueError:
                published = None
            self._stat(feed_url, source)["items"] += 1
            yield {
                "source": source,
                "title": title,
                "url": link,
                "summary": "",
                "content": "",
                "author": None,
                "published_at": published,
                "feed_url": feed_url,
            }

    def feed_error(self, failure):
        req = failure.request
        url = req.cb_kwargs.get("feed_url", req.url)
        source = req.cb_kwargs.get("source", "?")
        msg = failure.getErrorMessage() or failure.type.__name__
        response = getattr(failure.value, "response", None)
        if response is not None:
            msg = f"HTTP {response.status} (the site refused the request)" if response.status in (401, 403, 429) \
                else f"HTTP {response.status}"
        self._stat(url, source)["error"] = msg[:300]
        if self.backfill:
            self.backfill_errors.append(f"{source}: {msg}")
        self.logger.warning("Feed failed: %s — %s", url, msg)
