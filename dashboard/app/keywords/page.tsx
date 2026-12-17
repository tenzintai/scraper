import { withDb } from "@/lib/db";
import { toQuery } from "@/lib/filters";
import { addKeyword, removeKeyword } from "../actions";

export const dynamic = "force-dynamic";

export default async function KeywordsPage() {
  const keywords = await withDb(
    (sql) => sql`
      SELECT k.id, k.keyword, k.created_at, count(a.id)::int AS n,
             count(a.id) FILTER (WHERE a.first_seen > now() - interval '7 days')::int AS week
      FROM keywords k LEFT JOIN articles a ON k.keyword = ANY(a.matched_keywords)
      GROUP BY k.id ORDER BY lower(k.keyword)`,
  );

  return (
    <main>
      <div className="page-head">
        <div>
          <h1>Keywords</h1>
          <p className="muted">
            Only articles that mention one of these are saved (except sources marked “save everything”).
            New matches are sent to Discord / email.
          </p>
        </div>
      </div>

      <div className="card pad">
        <form action={addKeyword} className="inline-form">
          <input name="keyword" placeholder="Add a keyword or phrase, e.g. Dalai Lama or Himalaya*" required minLength={2} maxLength={100} />
          <button className="btn primary">Add keyword</button>
        </form>
        <ul className="rules">
          <li><b>Whole words, capitals ignored:</b> <code>Kham</code> matches “Kham” but not “Khamenei”.</li>
          <li><b>Any ending:</b> put <code>*</code> at the end. <code>Himalaya*</code> matches Himalaya, Himalayas, Himalayan.</li>
          <li><b>Phrases</b> work as typed: <code>Panchen Lama</code>.</li>
          <li>Changes apply from the <b>next hourly run</b>. Articles already saved aren't re-checked.</li>
        </ul>
      </div>

      <div className="card">
        <table>
          <thead>
            <tr><th>Keyword</th><th className="num">Articles</th><th className="num">Last 7 days</th><th></th></tr>
          </thead>
          <tbody>
            {keywords.length === 0 && (
              <tr><td colSpan={4} className="muted">No keywords: every article from every source is being saved.</td></tr>
            )}
            {keywords.map((k) => (
              <tr key={k.id}>
                <td><a href={`/${toQuery({ keyword: k.keyword })}`} className="tag big">{k.keyword}</a></td>
                <td className="num">{k.n.toLocaleString()}</td>
                <td className="num">{k.week.toLocaleString()}</td>
                <td className="right">
                  <form action={removeKeyword}>
                    <input type="hidden" name="id" value={k.id} />
                    <button className="btn ghost small danger">Remove</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
