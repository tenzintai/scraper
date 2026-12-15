# scrape-stack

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
