import "./globals.css";

export const metadata = { title: "Scrape Dashboard" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <a href="/">News</a>
          <a href="/prices">Price tracker</a>
        </nav>
        {children}
      </body>
    </html>
  );
}
