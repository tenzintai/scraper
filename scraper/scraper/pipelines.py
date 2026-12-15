import json
import os
import re
from decimal import Decimal, InvalidOperation

import psycopg
from scrapy.exceptions import DropItem

from .alerts import notify


class CleanPipeline:
    """Normalise fields: price strings like '£1,299.00' -> Decimal('1299.00')."""

    def process_item(self, item):
        if not item.get("url") or not item.get("title"):
            raise DropItem("missing url/title")
        item["title"] = item["title"].strip()
        price = item.get("price")
        if isinstance(price, str):
            cleaned = re.sub(r"[^\d.]", "", price.replace(",", ""))
            try:
                item["price"] = Decimal(cleaned) if cleaned else None
            except InvalidOperation:
                item["price"] = None
        elif price is not None:
            item["price"] = Decimal(str(price))
        item.setdefault("in_stock", None)
        item.setdefault("data", {})
        return item


class PostgresPipeline:
    """Upserts items, records price history + change events, then alerts once per run."""

    def __init__(self, dsn, min_pct, alert_new):
        self.dsn = dsn
        self.min_pct = min_pct
        self.alert_new = alert_new

    @classmethod
    def from_crawler(cls, crawler):
        dsn = os.getenv("DATABASE_URL")
        if not dsn:
            raise RuntimeError("DATABASE_URL is not set")
        s = crawler.settings
        obj = cls(dsn, s.getfloat("ALERT_MIN_PRICE_CHANGE_PCT"), s.getbool("ALERT_ON_NEW_ITEMS"))
        obj.crawler = crawler
        return obj

    def open_spider(self):
        spider = self.crawler.spider
        # prepare_threshold=None -> no server-side prepared statements, which keeps
        # this working through Supabase's transaction pooler and Neon's pooler.
        self.conn = psycopg.connect(self.dsn, autocommit=True, prepare_threshold=None)
        self.run_id = self.conn.execute(
            "INSERT INTO runs (spider) VALUES (%s) RETURNING id", (spider.name,)
        ).fetchone()[0]
        self.stats = {"items": 0, "new": 0, "changes": 0}
        self.alerts = []

    def process_item(self, item):
        spider = self.crawler.spider
        c = self.conn
        self.stats["items"] += 1
        row = c.execute(
            "SELECT id, price, in_stock FROM items WHERE url = %s", (item["url"],)
        ).fetchone()

        if row is None:
            item_id = c.execute(
                """INSERT INTO items (source, url, title, price, in_stock, data)
                   VALUES (%s, %s, %s, %s, %s, %s) RETURNING id""",
                (spider.name, item["url"], item["title"], item["price"],
                 item["in_stock"], json.dumps(item["data"])),
            ).fetchone()[0]
            self._history(item_id, item)
            self._event(item_id, "new_item", None, item["price"])
            self.stats["new"] += 1
            if self.alert_new:
                self.alerts.append(f"🆕 {item['title']} — {item['price']}\n<{item['url']}>")
            return item

        item_id, old_price, old_stock = row
        c.execute(
            """UPDATE items SET title=%s, price=%s, in_stock=%s, data=%s, last_seen=now()
               WHERE id=%s""",
            (item["title"], item["price"], item["in_stock"], json.dumps(item["data"]), item_id),
        )

        new_price = item["price"]
        changed = False
        if old_price is not None and new_price is not None and new_price != old_price:
            pct = float((new_price - old_price) / old_price * 100)
            kind = "price_drop" if pct < 0 else "price_rise"
            self._event(item_id, kind, old_price, new_price)
            changed = True
            if abs(pct) >= self.min_pct:
                arrow = "📉" if pct < 0 else "📈"
                self.alerts.append(
                    f"{arrow} {item['title']}: {old_price} → {new_price} ({pct:+.1f}%)\n<{item['url']}>"
                )
        if old_stock is not None and item["in_stock"] is not None and old_stock != item["in_stock"]:
            kind = "back_in_stock" if item["in_stock"] else "out_of_stock"
            self._event(item_id, kind, old_stock, item["in_stock"])
            changed = True
            self.alerts.append(
                f"{'✅ Back in stock' if item['in_stock'] else '❌ Out of stock'}: {item['title']}\n<{item['url']}>"
            )
        if changed:
            self.stats["changes"] += 1
            self._history(item_id, item)
        return item

    def close_spider(self):
        spider = self.crawler.spider
        errors = spider.crawler.stats.get_value("log_count/ERROR", 0)
        status = "finished" if errors == 0 else "finished_with_errors"
        self.conn.execute(
            """UPDATE runs SET finished_at=now(), status=%s, items_scraped=%s,
                   new_items=%s, changes=%s, errors=%s WHERE id=%s""",
            (status, self.stats["items"], self.stats["new"], self.stats["changes"], errors, self.run_id),
        )
        self.conn.close()

        if self.alerts:
            shown = self.alerts[:40]
            extra = len(self.alerts) - len(shown)
            body = "\n".join(shown) + (f"\n…and {extra} more" if extra else "")
            notify(f"[{spider.name}] {len(self.alerts)} change(s) detected", body)
        if self.stats["items"] == 0:
            notify(f"[{spider.name}] ⚠️ scraped 0 items", "The site layout may have changed — check the spider.")

    # helpers
    def _history(self, item_id, item):
        self.conn.execute(
            "INSERT INTO price_history (item_id, price, in_stock) VALUES (%s, %s, %s)",
            (item_id, item["price"], item["in_stock"]),
        )

    def _event(self, item_id, kind, old, new):
        self.conn.execute(
            "INSERT INTO events (item_id, kind, old_value, new_value) VALUES (%s, %s, %s, %s)",
            (item_id, kind, None if old is None else str(old), None if new is None else str(new)),
        )
