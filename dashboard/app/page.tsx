import { withDb } from "@/lib/db";
import { fmtIST, hasFilters, parseFilters, toQuery, whereClause, type Filters } from "@/lib/filters";
import FilterBar from "./components/FilterBar";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function NewsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const f = parseFilters(sp);
  const pageNum = Math.max(1, parseInt(String(sp.page ?? "1")) || 1);

  const data = await withDb(async (sql) => {
    // One query at a time: Supabase's transaction pooler can stall on several at once
    const where = whereClause(sql, f);
    const [{ total }] = await sql`SELECT count(*)::int AS total FROM articles a WHERE ${where}`;
    const articles = await sql`
      SELECT a.id, a.source, a.title, a.url, a.summary, a.matched_keywords,
             COALESCE(a.published_at, a.first_seen) AS published
      FROM articles a WHERE ${where}
      ORDER BY published DESC
      LIMIT ${PAGE_SIZE} OFFSET ${(pageNum - 1) * PAGE_SIZE}`;
    const [stats] = await sql`
      SELECT count(*)::int AS all_articles,
             count(*) FILTER (WHERE first_seen > now() - interval '24 hours')::int AS last24,
             (SELECT max(finished_at) FROM runs WHERE spider = 'news') AS last_run,
             (SELECT count(*) FROM feed_status WHERE consecutive_failures > 0)::int AS failing
      FROM articles`;
    const sources = await sql`SELECT source, count(*)::int AS n FROM articles GROUP BY source ORDER BY source`;
    const keywords = await sql`
      SELECT k.keyword, count(a.id)::int AS n
      FROM keywords k LEFT JOIN articles a ON k.keyword = ANY(a.matched_keywords)
      WHERE k.active GROUP BY k.keyword ORDER BY lower(k.keyword)`;
    return { total, articles, stats, sources, keywords };
  });

  const { total, articles, stats } = data;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const first = total === 0 ? 0 : (pageNum - 1) * PAGE_SIZE + 1;
  const last = Math.min(total, pageNum * PAGE_SIZE);

  const chips: { label: string; without: Partial<Filters> }[] = [];
  if (f.q) chips.push({ label: `“${f.q}”`, without: { q: "" } });
  if (f.source) chips.push({ label: f.source, without: { source: "" } });
  if (f.keyword) chips.push({ label: `🔎 ${f.keyword}`, without: { keyword: "" } });
  if (f.from) chips.push({ label: `From ${f.from}`, without: { from: "" } });
  if (f.to) chips.push({ label: `To ${f.to}`, without: { to: "" } });

  return (
    <main>
      <div className="page-head">
        <div>
          <h1>News</h1>
          <p className="muted">Last checked {fmtIST(stats.last_run)} · checks every hour</p>
        </div>
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{stats.all_articles.toLocaleString()}</div><div className="l">Articles saved</div></div>
        <div className="stat"><div className="v">{stats.last24.toLocaleString()}</div><div className="l">New in last 24 hours</div></div>
        <div className="stat"><div className="v">{data.sources.length}</div><div className="l">Sources with articles</div></div>
        <a href="/sources" className={`stat link ${stats.failing ? "warn" : ""}`}>
          <div className="v">{stats.failing}</div><div className="l">Feeds failing →</div>
        </a>
      </div>

      <FilterBar filters={f} sources={data.sources as any} keywords={data.keywords as any} total={total} />

      {hasFilters(f) && (
        <div className="chips">
          <span className="muted small">Filtered by:</span>
          {chips.map((c) => (
            <a key={c.label} className="chip" href={`/${toQuery({ ...f, ...c.without })}`} title="Remove this filter">
              {c.label} <span aria-hidden>✕</span>
            </a>
          ))}
          <a href="/" className="small">Clear all</a>
        </div>
      )}

      <div className="list">
        {articles.length === 0 && (
          <div className="empty">
            {hasFilters(f) ? "No articles match these filters." : "No articles yet. They appear after the next hourly run."}
          </div>
        )}
        {articles.map((a) => (
          <article key={a.id} className="item">
            <div className="item-meta">
              <span className="source">{a.source}</span>
              <time>{fmtIST(a.published)}</time>
            </div>
            <a className="item-title" href={a.url} target="_blank" rel="noreferrer">{a.title}</a>
            {a.summary && <p className="item-summary">{a.summary}</p>}
            {a.matched_keywords?.length > 0 && (
              <div className="item-tags">
                {a.matched_keywords.map((k: string) => (
                  <a key={k} className="tag" href={`/${toQuery({ ...f, keyword: k })}`}>{k}</a>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>

      {total > 0 && (
        <div className="pager">
          <span className="muted small">Showing {first.toLocaleString()}–{last.toLocaleString()} of {total.toLocaleString()}</span>
          <div className="btn-group">
            {pageNum > 1 ? <a className="btn" href={`/${toQuery({ ...f, page: String(pageNum - 1) })}`}>← Newer</a> : <span className="btn disabled">← Newer</span>}
            <span className="muted small">Page {pageNum} of {pages}</span>
            {pageNum < pages ? <a className="btn" href={`/${toQuery({ ...f, page: String(pageNum + 1) })}`}>Older →</a> : <span className="btn disabled">Older →</span>}
          </div>
        </div>
      )}
    </main>
  );
}
