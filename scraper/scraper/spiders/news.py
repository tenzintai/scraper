"""
Reads every source in scraper/feeds.yaml and yields one item per article.
The pipeline then keeps only articles that match a keyword (unless the source has save_all).

Run all:          scrapy crawl news
Run some:         scrapy crawl news -a only="Reuters,RFA"
"""
import calendar
import html
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import feedparser
import psycopg
import scrapy
import yaml

from ..keywords import load_keywords, search_query

DEFAULT_FEEDS_FILE = Path(__file__).resolve().parents[2] / "feeds.yaml"
TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def clean_text(value: str | None, limit: int = 1000) -> str:
    if not value:
        return ""
    text = html.unescape(TAG_RE.sub(" ", value))
    return WS_RE.sub(" ", text).strip()[:limit]


def to_datetime(struct) -> datetime | None:
    if not struct:
        return None
    return datetime.fromtimestamp(calendar.timegm(struct), tz=timezone.utc)


GDELT_API = "https://api.gdeltproject.org/api/v2/doc/doc"


def gdelt_url(domain: str, keyword_part: str) -> str:
    """GDELT news search: articles from one site in the last 24h that mention a keyword."""
    q = f"domain:{domain}" + (f" {keyword_part}" if keyword_part else "")
    return f"{GDELT_API}?query={quote(q)}&mode=ArtList&format=json&maxrecords=250&timespan=24h&sort=DateDesc"


class NewsSpider(scrapy.Spider):
    name = "news"
    custom_settings = {
        "ITEM_PIPELINES": {"scraper.pipelines_news.NewsPipeline": 300},
        "USER_AGENT": "Mozilla/5.0 (compatible; scrape-stack-news/1.0; RSS reader)",
        "DOWNLOAD_DELAY": 0.5,
        "CONCURRENT_REQUESTS_PER_DOMAIN": 2,
        "RETRY_TIMES": 2,
        "DOWNLOAD_TIMEOUT": 30,  # a site that stalls fails after 30s instead of holding up the run
        # GDELT asks for about one request every 5 seconds
        "DOWNLOAD_SLOTS": {"gdelt": {"concurrency": 1, "delay": 6}},
    }

    def __init__(self, only=None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        feeds_file = Path(os.getenv("FEEDS_FILE", DEFAULT_FEEDS_FILE))
        self.sources = yaml.safe_load(feeds_file.read_text())["sources"]
        if only:
            wanted = {s.strip().lower() for s in only.split(",") if s.strip()}
            self.sources = [s for s in self.sources if s["name"].lower() in wanted]
        # Sources whose every article is kept, regardless of keywords
        self.save_all_sources = {s["name"] for s in self.sources if s.get("save_all")}
        # feed_url -> {"source", "items", "error"}; written to feed_status by the pipeline
        self.feed_stats = {}

    async def start(self):
        with psycopg.connect(os.environ["DATABASE_URL"], prepare_threshold=None) as conn:
            keyword_part = search_query(load_keywords(conn))

        for src in self.sources:
            for url in src.get("feeds") or []:
                self.feed_stats[url] = {"source": src["name"], "items": 0, "error": None}
                yield scrapy.Request(
                    url,
                    callback=self.parse_feed,
                    errback=self.feed_error,
                    cb_kwargs={"source": src["name"], "feed_url": url},
                    dont_filter=True,
                )
            if src.get("gdelt"):
                url = gdelt_url(src["gdelt"], keyword_part)
                self.feed_stats[url] = {"source": src["name"], "items": 0, "error": None}
                yield scrapy.Request(
                    url,
                    callback=self.parse_gdelt,
                    errback=self.feed_error,
                    cb_kwargs={"source": src["name"], "feed_url": url},
                    meta={"download_slot": "gdelt"},
                    dont_filter=True,
                )

    def parse_feed(self, response, source, feed_url):
        d = feedparser.parse(response.body)
        if not d.entries:
            reason = str(d.get("bozo_exception") or "feed returned no articles")
            self.feed_stats[feed_url]["error"] = reason[:300]
            self.logger.warning("%s: %s (%s)", source, reason, feed_url)
            return

        for e in d.entries:
            title = clean_text(e.get("title"), 500)
            link = e.get("link")
            if not title or not link:
                continue
            summary = clean_text(e.get("summary"))
            self.feed_stats[feed_url]["items"] += 1
            yield {
                "source": source,
                "title": title,
                "url": link,
                "summary": summary,
                "author": clean_text(e.get("author"), 200) or None,
                "published_at": to_datetime(e.get("published_parsed") or e.get("updated_parsed")),
                "feed_url": feed_url,
            }

    def parse_gdelt(self, response, source, feed_url):
        try:
            data = json.loads(response.text) if response.text.strip() else {}
        except ValueError:
            # GDELT answers bad queries with a plain-text message
            self.feed_stats[feed_url]["error"] = "GDELT: " + response.text.strip()[:250]
            self.logger.warning("%s: GDELT said %r", source, response.text[:200])
            return
        for a in data.get("articles", []):
            title = clean_text(a.get("title"), 500)
            link = a.get("url")
            if not title or not link:
                continue
            seen = a.get("seendate")
            try:
                published = datetime.strptime(seen, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc) if seen else None
            except ValueError:
                published = None
            self.feed_stats[feed_url]["items"] += 1
            yield {
                "source": source,
                "title": title,
                "url": link,
                "summary": "",
                "author": None,
                "published_at": published,
                "feed_url": feed_url,
            }

    def feed_error(self, failure):
        req = failure.request
        url = req.cb_kwargs.get("feed_url", req.url)
        msg = failure.getErrorMessage() or failure.type.__name__
        response = getattr(failure.value, "response", None)
        if response is not None:
            msg = f"HTTP {response.status} (the site refused the request)" if response.status in (401, 403, 429) \
                else f"HTTP {response.status}"
        if url in self.feed_stats:
            self.feed_stats[url]["error"] = msg[:300]
        self.logger.warning("Feed failed: %s — %s", url, msg)
