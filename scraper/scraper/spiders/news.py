"""
Reads every feed listed in scraper/feeds.yaml and yields one item per article.

Run all:          scrapy crawl news
Run some:         scrapy crawl news -a only="Reuters,RFA"
"""
import calendar
import html
import os
import re
from datetime import datetime, timezone
from pathlib import Path

import feedparser
import scrapy
import yaml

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


class NewsSpider(scrapy.Spider):
    name = "news"
    custom_settings = {
        "ITEM_PIPELINES": {"scraper.pipelines_news.NewsPipeline": 300},
        "USER_AGENT": "Mozilla/5.0 (compatible; scrape-stack-news/1.0; RSS reader)",
        "DOWNLOAD_DELAY": 0.5,
        "CONCURRENT_REQUESTS_PER_DOMAIN": 2,
        "RETRY_TIMES": 2,
    }

    def __init__(self, only=None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        feeds_file = Path(os.getenv("FEEDS_FILE", DEFAULT_FEEDS_FILE))
        self.sources = yaml.safe_load(feeds_file.read_text())["sources"]
        if only:
            wanted = {s.strip().lower() for s in only.split(",") if s.strip()}
            self.sources = [s for s in self.sources if s["name"].lower() in wanted]
        # feed_url -> {"source", "items", "error"}; written to feed_status by the pipeline
        self.feed_stats = {}

    async def start(self):
        for src in self.sources:
            for url in src["feeds"]:
                self.feed_stats[url] = {"source": src["name"], "items": 0, "error": None}
                yield scrapy.Request(
                    url,
                    callback=self.parse_feed,
                    errback=self.feed_error,
                    cb_kwargs={"source": src["name"], "feed_url": url},
                    dont_filter=True,
                )

    def parse_feed(self, response, source, feed_url):
        d = feedparser.parse(response.body)
        if not d.entries:
            reason = str(d.get("bozo_exception") or "feed returned no articles")
            self.feed_stats[feed_url]["error"] = reason[:300]
            self.logger.warning("%s: %s (%s)", source, reason, feed_url)
            return

        is_google = "news.google.com" in feed_url
        for e in d.entries:
            title = clean_text(e.get("title"), 500)
            link = e.get("link")
            if not title or not link:
                continue
            summary = clean_text(e.get("summary"))
            if is_google:
                # Google titles end in " - Publisher"; summary is just a repeat of the link
                publisher = (e.get("source") or {}).get("title")
                if publisher and title.endswith(f" - {publisher}"):
                    title = title[: -len(publisher) - 3]
                summary = ""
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

    def feed_error(self, failure):
        req = failure.request
        url = req.cb_kwargs.get("feed_url", req.url)
        msg = failure.getErrorMessage() or failure.type.__name__
        if url in self.feed_stats:
            self.feed_stats[url]["error"] = msg[:300]
        self.logger.warning("Feed failed: %s — %s", url, msg)
