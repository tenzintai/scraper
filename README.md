# scrape-stack

## News monitor (main job)

**Keyword-only:** articles are saved only if the headline or summary mentions one of your keywords
(managed on the dashboard's Keywords page). Sources marked `save_all: true` in `scraper/feeds.yaml`
(the Tibet-focused ones) keep every article. Sites without usable RSS (Reuters, AP, CNN, Hindustan Times,
The Times, Kyodo, Washington Post) are searched through GDELT, a free public news database API,
for your keywords directly.

Keyword rules: whole words, capitals ignored (`Kham` won't match "Khamenei"); `*` at the end means
any ending (`Himalaya*` = Himalaya, Himalayas, Himalayan); phrases work (`Dalai Lama`).

**Backfill (older articles):** Actions → backfill → Run workflow. By default it fills in everything
from the start of the current quarter until today, searching GDELT for every source in `feeds.yaml`
that has a `domain:` or `gdelt:`. Safe to re-run; existing articles are skipped. The hourly job then
keeps adding new ones. You can also give exact dates (`since` / `until`) or limit it to some sources.

**Export:** on the News page, set filters, then Export CSV or Export Excel. The file contains exactly
the filtered articles (all pages, up to 50,000).

Upgrading from the earlier version: run `db/keyword_update.sql` once in the Supabase SQL Editor.

Every hour, `.github/workflows/news.yml` reads every feed in `scraper/feeds.yaml` (14 sources),
saves new articles to the `articles` table, and alerts Discord/email when a new article matches a keyword.
The dashboard home page lists all articles, lets you search and filter them, and lets you add or remove keywords.

Setup: run `db/news_schema.sql` once in the Supabase SQL Editor. It uses the same secrets as below.

- **Add or remove a site:** edit `scraper/feeds.yaml`.
- **Keywords:** add them on the dashboard, or in SQL: `insert into keywords (keyword) values ('tibet');`
  Matching ignores capitals and catches word starts ("tibet" also matches "Tibetan").
- **Storage:** articles older than `RETENTION_DAYS` (default 365, set under Actions → Variables) are deleted.
- **Feed health:** a feed that fails 3 runs in a row sends one alert. The dashboard shows each feed's status.
- **Test one source:** Actions → news → Run workflow → only = `Reuters`.
- Sites without their own working RSS (Reuters, AP, CNN, Hindustan Times, The Times, Kyodo) come through
  Google News search feeds: headline + link only, up to 100 stories per check.

---

## Price tracker (example)

Scrapy on GitHub Actions (cron) → Postgres (Neon or Supabase) → Next.js dashboard on Vercel → alerts to Discord / email.

```
scraper/                  Scrapy project
  scraper/spiders/books.py   example spider (price + stock tracker)
  scraper/pipelines.py       upsert, price history, change detection, alerts
  scraper/alerts.py          Discord webhook + SMTP email
db/schema.sql             run once in your DB
.github/workflows/scrape.yml  runs every 6h + manual button
dashboard/                Next.js app for Vercel
```

## 1. Database (pick one)

**Neon**: create a project → **Connection string** → turn on **Pooled connection** → copy it
(`...-pooler...neon.tech/neondb?sslmode=require`).

**Supabase**: Project → **Connect** → copy the **Session pooler** string (port 5432) for GitHub Actions,
and the **Transaction pooler** string (port 6543) for Vercel.
⚠️ Don't use Supabase's "Direct connection": it's IPv6-only and GitHub runners can't reach it.

Then open the SQL editor and run `db/schema.sql`.

## 2. Run locally

```bash
cd scraper
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env        # paste DATABASE_URL (+ webhook/SMTP if you want)
scrapy crawl books -a max_pages=2
```

Run it twice. Changes only show up from the second run onward.

## 3. GitHub Actions

Push this repo to GitHub, then go to **Settings → Secrets and variables → Actions**:

| Secret | Required |
|---|---|
| `DATABASE_URL` | yes |
| `DISCORD_WEBHOOK_URL` | for Discord alerts |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `ALERT_EMAIL_TO` | for email alerts |

Optional **Variables**: `ALERT_MIN_PRICE_CHANGE_PCT` (default 1), `ALERT_ON_NEW_ITEMS` (default false).

Test it from **Actions → scrape → Run workflow**. After that it runs on the schedule in `scrape.yml`.

Notes:
- GitHub cron can run 5–30 min late, and **scheduled workflows are disabled after 60 days without repo activity** (any commit re-enables them).
- Public repos get unlimited Actions minutes. Private repos have a monthly free quota.
- Gmail SMTP: `smtp.gmail.com`, port `587`, and an **App Password** (needs 2FA turned on), not your normal password.

## 4. Dashboard on Vercel

1. Vercel → **Add New Project** → import the repo → set **Root Directory** to `dashboard`.
2. Environment variables: `DATABASE_URL` (pooled string) and optionally `DASHBOARD_PASSWORD` (turns on a browser login prompt).
3. Deploy. Or use the Neon / Supabase integration in the Vercel Marketplace, which sets `DATABASE_URL` for you.

Local: `cd dashboard && npm install && DATABASE_URL=... npm run dev`

## 5. Add your own spider

Copy `scraper/spiders/books.py`, change `name`, `allowed_domains`, `start_urls` and the CSS selectors.
Each yielded item needs `url` + `title`. `price`, `in_stock` and `data` (any JSON) are optional.
Add the spider name to the `matrix.spider` list in `scrape.yml`.

Useful while writing selectors: `scrapy shell "https://example.com/page"`

**JavaScript-heavy sites**: add `scrapy-playwright` and run `playwright install --with-deps chromium` in the workflow.

**Be nice**: `ROBOTSTXT_OBEY=True` and AutoThrottle are on by default. Check the site's terms before scraping it.
