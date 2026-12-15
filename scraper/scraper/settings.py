import os

from dotenv import load_dotenv

load_dotenv()  # reads scraper/.env locally; GitHub Actions passes real env vars

BOT_NAME = "scraper"
SPIDER_MODULES = ["scraper.spiders"]
NEWSPIDER_MODULE = "scraper.spiders"

# Be a polite scraper
ROBOTSTXT_OBEY = True
USER_AGENT = os.getenv("SCRAPER_USER_AGENT", "scrape-stack-bot/1.0 (+contact: you@example.com)")
CONCURRENT_REQUESTS_PER_DOMAIN = 4
DOWNLOAD_DELAY = 0.5
AUTOTHROTTLE_ENABLED = True
AUTOTHROTTLE_START_DELAY = 0.5
AUTOTHROTTLE_MAX_DELAY = 10
RETRY_TIMES = 3

# Cap runtime so a stuck crawl doesn't burn GitHub Actions minutes
CLOSESPIDER_TIMEOUT = int(os.getenv("CLOSESPIDER_TIMEOUT", "1200"))  # seconds

ITEM_PIPELINES = {
    "scraper.pipelines.CleanPipeline": 100,
    "scraper.pipelines.PostgresPipeline": 300,
}

# Price-change threshold (percent) that triggers an alert
ALERT_MIN_PRICE_CHANGE_PCT = float(os.getenv("ALERT_MIN_PRICE_CHANGE_PCT", "1"))
# Send an alert for brand-new items too? (noisy on the very first run)
ALERT_ON_NEW_ITEMS = os.getenv("ALERT_ON_NEW_ITEMS", "false").lower() == "true"

TWISTED_REACTOR = "twisted.internet.asyncioreactor.AsyncioSelectorReactor"
FEED_EXPORT_ENCODING = "utf-8"
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")
