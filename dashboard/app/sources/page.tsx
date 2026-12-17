import { withDb } from "@/lib/db";
import { fmtIST, toQuery } from "@/lib/filters";

export const dynamic = "force-dynamic";

export default async function SourcesPage() {
  const { feeds, counts } = await withDb(async (sql) => {
    const feeds = await sql`SELECT * FROM feed_status ORDER BY source, feed_url`;
    const counts = await sql`
      SELECT source, count(*)::int AS n,
             count(*) FILTER (WHERE first_seen > now() - interval '7 days')::int AS week,
             max(COALESCE(published_at, first_seen)) AS newest
      FROM articles GROUP BY source`;
    return { feeds, counts };
  });

  const bySource = new Map<string, any[]>();
  for (const f of feeds) bySource.set(f.source, [...(bySource.get(f.source) ?? []), f]);
  const countOf = new Map(counts.map((c) => [c.source, c]));

  return (
    <main>
      <div className="page-head">
        <div>
          <h1>Sources</h1>
          <p className="muted">
            Each feed's status from the latest run. A feed that fails 3 runs in a row sends one alert.
            Add or remove sites in <code>scraper/feeds.yaml</code>.
          </p>
        </div>
      </div>

      <div className="card">
        <table>
          <thead>
            <tr><th>Source</th><th>Status</th><th className="num">Saved</th><th className="num">Last 7 days</th><th>Newest article</th><th>Feeds</th></tr>
          </thead>
          <tbody>
            {bySource.size === 0 && <tr><td colSpan={6} className="muted">Shows up after the first run.</td></tr>}
            {[...bySource.entries()].map(([source, list]) => {
              const failing = list.filter((f) => f.consecutive_failures > 0);
              const c = countOf.get(source);
              return (
                <tr key={source}>
                  <td><a href={`/${toQuery({ source })}`}><b>{source}</b></a></td>
                  <td>
                    {failing.length === 0
                      ? <span className="pill ok">OK</span>
                      : <span className="pill bad" title={failing.map((f) => f.last_error).join("\n")}>
                          {failing.length}/{list.length} failing
                        </span>}
                  </td>
                  <td className="num">{(c?.n ?? 0).toLocaleString()}</td>
                  <td className="num">{(c?.week ?? 0).toLocaleString()}</td>
                  <td>{c ? fmtIST(c.newest) : "—"}</td>
                  <td className="small">
                    {list.map((f) => (
                      <div key={f.feed_url} className="feed-line">
                        <span className={f.consecutive_failures ? "dot bad" : "dot ok"} />
                        <a href={f.feed_url} target="_blank" rel="noreferrer" className="trunc">
                          {f.feed_url.includes("api.gdeltproject.org")
                            ? `GDELT search: ${decodeURIComponent(f.feed_url).match(/domain:(\S+)/)?.[1] ?? ""}`
                            : f.feed_url}
                        </a>
                        {f.consecutive_failures > 0 && <span className="err">{f.last_error}</span>}
                      </div>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </main>
  );
}
