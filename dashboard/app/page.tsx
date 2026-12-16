import { withDb } from "@/lib/db";
import { addKeyword, removeKeyword } from "./actions";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 100;

const fmt = (d: Date | null) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";

type Search = { q?: string; source?: string; matches?: string; page?: string };

export default async function NewsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { q = "", source = "", matches = "", page = "1" } = await searchParams;
  const pageNum = Math.max(1, parseInt(page) || 1);

  const [articles, [counts], sources, keywords, feeds] = await withDb(async (sql) => {
    const conds = [sql`true`];
    if (source) conds.push(sql`a.source = ${source}`);
    if (q) conds.push(sql`(a.title ILIKE ${"%" + q + "%"} OR a.summary ILIKE ${"%" + q + "%"})`);
    if (matches)
      conds.push(sql`EXISTS (SELECT 1 FROM keywords k WHERE k.active
                       AND (a.title ILIKE '%' || k.keyword || '%' OR a.summary ILIKE '%' || k.keyword || '%'))`);
    const where = conds.reduce((acc, c) => sql`${acc} AND ${c}`);

    // One query at a time: Supabase's transaction pooler can stall on several at once
    const articles = await sql`SELECT a.* FROM articles a WHERE ${where}
          ORDER BY COALESCE(a.published_at, a.first_seen) DESC
          LIMIT ${PAGE_SIZE + 1} OFFSET ${(pageNum - 1) * PAGE_SIZE}`;
    const counts = await sql`SELECT count(*)::int AS total,
                 count(*) FILTER (WHERE first_seen > now() - interval '24 hours')::int AS last24,
                 (SELECT max(finished_at) FROM runs WHERE spider = 'news') AS last_run
          FROM articles`;
    const sources = await sql`SELECT source, count(*)::int AS n FROM articles GROUP BY source ORDER BY source`;
    const keywords = await sql`SELECT * FROM keywords ORDER BY keyword`;
    const feeds = await sql`SELECT * FROM feed_status ORDER BY consecutive_failures DESC, source`;
    return [articles, counts, sources, keywords, feeds] as const;
  });

  const hasNext = articles.length > PAGE_SIZE;
  const rows = articles.slice(0, PAGE_SIZE);
  const failing = feeds.filter((f) => f.consecutive_failures > 0).length;
  const link = (p: Partial<Search>) => {
    const s = new URLSearchParams({ q, source, matches, page: String(pageNum), ...p } as Record<string, string>);
    for (const [k, v] of [...s.entries()]) if (!v || (k === "page" && v === "1")) s.delete(k);
    const str = s.toString();
    return str ? `/?${str}` : "/";
  };

  return (
    <main>
      <h1>News monitor</h1>
      <div className="sub">Last check: {fmt(counts.last_run)} · checks every hour</div>

      <div className="stats">
        <div className="stat"><div className="v">{counts.total.toLocaleString()}</div><div className="l">Articles stored</div></div>
        <div className="stat"><div className="v">{counts.last24.toLocaleString()}</div><div className="l">New in last 24h</div></div>
        <div className="stat"><div className="v">{sources.length}</div><div className="l">Sources</div></div>
        <div className="stat"><div className="v" style={{ color: failing ? "var(--red)" : undefined }}>{failing}</div><div className="l">Feeds failing</div></div>
      </div>

      <h2>Keywords</h2>
      <div className="card" style={{ padding: 14 }}>
        <div className="sub" style={{ marginBottom: 10 }}>
          New articles matching these are sent to Discord / email. Matching ignores capitals and catches word starts
          (“tibet” also matches “Tibetan”).
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          {keywords.length === 0 && <span className="sub">No keywords yet: nothing is alerted, everything is still saved.</span>}
          {keywords.map((k) => (
            <form key={k.id} action={removeKeyword} style={{ margin: 0 }}>
              <input type="hidden" name="id" value={k.id} />
              <button className="pill" title="Remove">{k.keyword} ✕</button>
            </form>
          ))}
        </div>
        <form action={addKeyword} style={{ margin: 0 }}>
          <input name="keyword" placeholder="Add keyword or phrase…" required minLength={2} />
          <button>Add</button>
        </form>
      </div>

      <h2>Articles</h2>
      <form>
        <input name="q" placeholder="Search headlines & summaries…" defaultValue={q} />
        <select name="source" defaultValue={source}>
          <option value="">All sources</option>
          {sources.map((s) => <option key={s.source} value={s.source}>{s.source} ({s.n})</option>)}
        </select>
        <label className="sub" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input type="checkbox" name="matches" value="1" defaultChecked={!!matches} style={{ width: "auto" }} /> keyword matches only
        </label>
        <button>Filter</button>
        {(q || source || matches) && <a href="/" style={{ alignSelf: "center" }}>Clear</a>}
      </form>
      <div className="card">
        <table>
          <thead><tr><th>Published</th><th>Source</th><th>Headline</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={3} className="sub">No articles yet. They appear after the first run.</td></tr>}
            {rows.map((a) => (
              <tr key={a.id}>
                <td>{fmt(a.published_at ?? a.first_seen)}</td>
                <td>{a.source}</td>
                <td className="t wrap">
                  <a href={a.url} target="_blank" rel="noreferrer">{a.title}</a>
                  {a.summary && <div className="sub small">{a.summary.slice(0, 220)}{a.summary.length > 220 ? "…" : ""}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", gap: 16, marginTop: 10 }}>
        {pageNum > 1 && <a href={link({ page: String(pageNum - 1) })}>← Newer</a>}
        {hasNext && <a href={link({ page: String(pageNum + 1) })}>Older →</a>}
      </div>

      <h2>Feed health</h2>
      <div className="card">
        <table>
          <thead><tr><th>Source</th><th>Status</th><th>Last items</th><th>Last OK</th><th>Feed</th></tr></thead>
          <tbody>
            {feeds.length === 0 && <tr><td colSpan={5} className="sub">Shows up after the first run.</td></tr>}
            {feeds.map((f) => (
              <tr key={f.feed_url}>
                <td>{f.source}</td>
                <td>
                  {f.consecutive_failures === 0
                    ? <span className="pill ok">OK</span>
                    : <span className="pill bad" title={f.last_error ?? ""}>Failing ×{f.consecutive_failures}</span>}
                </td>
                <td>{f.last_items}</td>
                <td>{fmt(f.last_ok)}</td>
                <td className="t small"><a href={f.feed_url} target="_blank" rel="noreferrer">{f.feed_url}</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
