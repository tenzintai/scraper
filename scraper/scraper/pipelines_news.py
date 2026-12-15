import os
import re

import psycopg

from .alerts import notify

FEED_FAILURE_ALERT_AFTER = 3  # alert once a feed has failed this many runs in a row


class NewsPipeline:
    """Saves new articles, sends keyword alerts, tracks feed health."""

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
        self.run_id = self.conn.execute(
            "INSERT INTO runs (spider) VALUES (%s) RETURNING id", (spider.name,)
        ).fetchone()[0]
        rows = self.conn.execute("SELECT keyword FROM keywords WHERE active").fetchall()
        # Match at the start of a word, case-insensitive: "tibet" matches "Tibetan", "ai" won't match "said"
        self.keywords = [(kw, re.compile(r"(?<!\w)" + re.escape(kw), re.I)) for (kw,) in rows]
        self.seen = 0
        self.new = 0
        self.alerts = []

    def process_item(self, item):
        self.seen += 1
        row = self.conn.execute(
            """INSERT INTO articles (source, title, url, summary, author, published_at, feed_url)
               VALUES (%s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (url) DO NOTHING RETURNING id""",
            (item["source"], item["title"], item["url"], item["summary"],
             item["author"], item["published_at"], item["feed_url"]),
        ).fetchone()
        if row:
            self.new += 1
            text = f"{item['title']} {item['summary']}"
            hits = [kw for kw, rx in self.keywords if rx.search(text)]
            if hits:
                self.alerts.append(
                    f"📰 **{item['source']}**: {item['title']}\n🔎 {', '.join(hits)}\n<{item['url']}>"
                )
        return item

    def close_spider(self):
        spider = self.crawler.spider
        c = self.conn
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

        c.execute(
            """UPDATE runs SET finished_at=now(), status=%s, items_scraped=%s,
                   new_items=%s, changes=%s, errors=%s WHERE id=%s""",
            ("finished" if not failed else "finished_with_errors",
             self.seen, self.new, len(self.alerts), len(failed), self.run_id),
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
