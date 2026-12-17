import os
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import psycopg
from scrapy.exceptions import DropItem

from .alerts import notify
from .keywords import find_matches, load_keywords

FEED_FAILURE_ALERT_AFTER = 3  # alert once a feed has failed this many runs in a row

# Tracking parameters that make the same article look like different URLs
TRACKING_PREFIXES = ("utm_", "mod", "cmpid", "smid", "ref", "taid", "ito", "xtor", "at_")


def normalize_url(url: str) -> str:
    """Same article from RSS and GDELT -> same URL, so it's only saved once."""
    p = urlsplit(url.strip())
    query = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True)
             if not k.lower().startswith(TRACKING_PREFIXES)]
    scheme = "https" if p.scheme in ("http", "https") else p.scheme
    return urlunsplit((scheme, p.netloc.lower(), p.path, urlencode(query), ""))


class NewsPipeline:
    """Keeps only keyword matches (except save_all sources), sends alerts, tracks feed health."""

    @classmethod
    def from_crawler(cls, crawler):
        obj = cls()
        obj.crawler = crawler
        return obj

    def open_spider(self):
        spider = self.crawler.spider
        dsn = os.getenv("DATABASE_URL")
        if not dsn:
            raise RuntimeError("DATABASE_URL is not set")
        self.conn = psycopg.connect(dsn, autocommit=True, prepare_threshold=None)
        self.backfill = getattr(spider, "backfill", False)
        self.run_id = self.conn.execute(
            "INSERT INTO runs (spider) VALUES (%s) RETURNING id",
            (spider.name + ("-backfill" if self.backfill else ""),),
        ).fetchone()[0]
        self.keywords = load_keywords(self.conn)
        if not self.keywords:
            spider.logger.warning("No active keywords: saving every article")
        self.seen = 0
        self.skipped = 0
        self.new = 0
        self.alerts = []

    def process_item(self, item):
        spider = self.crawler.spider
        self.seen += 1
        hits = find_matches(f"{item['title']} {item['summary']}", self.keywords)
        if self.keywords and not hits and item["source"] not in spider.save_all_sources:
            self.skipped += 1
            raise DropItem("no keyword match")

        row = self.conn.execute(
            """INSERT INTO articles (source, title, url, summary, content, author, published_at, feed_url, matched_keywords)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (url) DO NOTHING RETURNING id""",
            (item["source"], item["title"], normalize_url(item["url"]), item["summary"], item.get("content") or None,
             item["author"], item["published_at"],
             "GDELT backfill" if self.backfill else item["feed_url"], hits),
        ).fetchone()
        if row:
            self.new += 1
            if hits and not self.backfill:  # no alert flood for old articles
                self.alerts.append(
                    f"📰 **{item['source']}**: {item['title']}\n🔎 {', '.join(hits)}\n<{item['url']}>"
                )
        return item

    def close_spider(self):
        spider = self.crawler.spider
        c = self.conn
        if self.backfill:
            errors = spider.backfill_errors
            c.execute(
                """UPDATE runs SET finished_at=now(), status=%s, items_scraped=%s,
                       new_items=%s, changes=0, errors=%s WHERE id=%s""",
                ("finished" if not errors else "finished_with_errors",
                 self.seen, self.new, len(errors), self.run_id),
            )
            c.close()
            spider.logger.info(
                "Backfill done: %s GDELT requests, %s articles seen, %s skipped (no keyword), %s newly saved, %s errors",
                spider.backfill_requests, self.seen, self.skipped, self.new, len(errors),
            )
            for e in errors[:30]:
                spider.logger.info("  error: %s", e)
            notify("Backfill finished",
                   f"{self.new} articles added ({spider.since:%d %b %Y} → {spider.until:%d %b %Y}). "
                   f"{len(errors)} request(s) failed.")
            return
        failed = []
        for url, st in spider.feed_stats.items():
            ok = st["error"] is None
            row = c.execute(
                """INSERT INTO feed_status AS f (feed_url, source, last_checked, last_ok, last_items, last_error, consecutive_failures)
                   VALUES (%(url)s, %(source)s, now(), CASE WHEN %(ok)s THEN now() END, %(items)s, %(err)s,
                           CASE WHEN %(ok)s THEN 0 ELSE 1 END)
                   ON CONFLICT (feed_url) DO UPDATE SET
                     source = EXCLUDED.source,
                     last_checked = now(),
                     last_ok = CASE WHEN %(ok)s THEN now() ELSE f.last_ok END,
                     last_items = EXCLUDED.last_items,
                     last_error = EXCLUDED.last_error,
                     consecutive_failures = CASE WHEN %(ok)s THEN 0 ELSE f.consecutive_failures + 1 END
                   RETURNING consecutive_failures""",
                {"url": url, "source": st["source"], "ok": ok, "items": st["items"], "err": st["error"]},
            ).fetchone()
            if not ok:
                failed.append(url)
                if row[0] == FEED_FAILURE_ALERT_AFTER:
                    notify(
                        f"⚠️ Feed failing: {st['source']}",
                        f"{url}\nFailed {row[0]} runs in a row. Last error: {st['error']}",
                    )
        # Feeds removed from feeds.yaml (or old Google URLs after keyword changes) drop off after a week
        c.execute("DELETE FROM feed_status WHERE last_checked < now() - interval '7 days'")

        c.execute(
            """UPDATE runs SET finished_at=now(), status=%s, items_scraped=%s,
                   new_items=%s, changes=%s, errors=%s WHERE id=%s""",
            ("finished" if not failed else "finished_with_errors",
             self.seen, self.new, len(self.alerts), len(failed), self.run_id),
        )
        spider.logger.info(
            "Articles seen: %s, skipped (no keyword): %s, newly saved: %s",
            self.seen, self.skipped, self.new,
        )

        days = int(os.getenv("RETENTION_DAYS", "365") or 0)
        if days > 0:
            c.execute("DELETE FROM articles WHERE first_seen < now() - make_interval(days => %s)", (days,))
        c.close()

        if self.alerts:
            shown = self.alerts[:30]
            extra = len(self.alerts) - len(shown)
            body = "\n\n".join(shown) + (f"\n\n…and {extra} more on the dashboard" if extra else "")
            notify(f"{len(self.alerts)} new article(s) matched your keywords", body)
