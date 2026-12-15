"""
Example spider: tracks price + stock on books.toscrape.com (a site built for
scraping practice). Copy this file to make your own spider — just yield dicts
with at least `url` and `title`; `price`, `in_stock` and `data` are optional.
"""
import scrapy


class BooksSpider(scrapy.Spider):
    name = "books"
    allowed_domains = ["books.toscrape.com"]
    start_urls = ["https://books.toscrape.com/catalogue/page-1.html"]

    # Limit pages while testing:  scrapy crawl books -a max_pages=2
    def __init__(self, max_pages=None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.max_pages = int(max_pages) if max_pages else None
        self.pages_seen = 0

    def parse(self, response):
        self.pages_seen += 1
        for book in response.css("article.product_pod"):
            yield {
                "url": response.urljoin(book.css("h3 a::attr(href)").get()),
                "title": book.css("h3 a::attr(title)").get(),
                "price": book.css("p.price_color::text").get(),   # "£51.77" -> cleaned in pipeline
                "in_stock": "In stock" in " ".join(book.css("p.availability::text").getall()),
                "data": {
                    "rating": (book.css("p.star-rating::attr(class)").get() or "").replace("star-rating", "").strip(),
                    "currency": "GBP",
                },
            }

        if self.max_pages and self.pages_seen >= self.max_pages:
            return
        next_page = response.css("li.next a::attr(href)").get()
        if next_page:
            yield response.follow(next_page, self.parse)
