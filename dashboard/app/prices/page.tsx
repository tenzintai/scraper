import { withDb } from "@/lib/db";

export const dynamic = "force-dynamic"; // always read fresh data

const fmt = (d: Date | null) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";

const EVENT_LABEL: Record<string, string> = {
  new_item: "🆕 New", price_drop: "📉 Price drop", price_rise: "📈 Price rise",
  back_in_stock: "✅ Back in stock", out_of_stock: "❌ Out of stock",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const like = `%${q}%`;

  const [[totals], runs, events, items] = await withDb(async (sql) => {
    // One query at a time: Supabase's transaction pooler can stall on several at once
    const totals = await sql`SELECT
            (SELECT count(*) FROM items)::int AS items,
            (SELECT count(*) FROM items WHERE in_stock)::int AS in_stock,
            (SELECT count(*) FROM events WHERE created_at > now() - interval '24 hours' AND kind <> 'new_item')::int AS changes_24h,
            (SELECT max(finished_at) FROM runs) AS last_run`;
    const runs = await sql`SELECT * FROM runs ORDER BY started_at DESC LIMIT 10`;
    const events = await sql`SELECT e.*, i.title, i.url FROM events e JOIN items i ON i.id = e.item_id
          WHERE e.kind <> 'new_item' ORDER BY e.created_at DESC LIMIT 25`;
    const items = await sql`SELECT i.*,
            (SELECT min(price) FROM price_history h WHERE h.item_id = i.id) AS low,
            (SELECT max(price) FROM price_history h WHERE h.item_id = i.id) AS high
          FROM items i WHERE i.title ILIKE ${like}
          ORDER BY i.last_seen DESC LIMIT 100`;
    return [totals, runs, events, items] as const;
  });

  return (
    <main>
      <h1>Price tracker</h1>
      <div className="sub">Last run finished: {fmt(totals.last_run)}</div>

      <div className="stats">
        <div className="stat"><div className="v">{totals.items}</div><div className="l">Tracked items</div></div>
        <div className="stat"><div className="v">{totals.in_stock}</div><div className="l">In stock</div></div>
        <div className="stat"><div className="v">{totals.changes_24h}</div><div className="l">Changes (24h)</div></div>
        <div className="stat"><div className="v">{runs.length ? runs[0].items_scraped : 0}</div><div className="l">Items in last run</div></div>
      </div>

      <h2>Recent changes</h2>
      <div className="card">
        <table>
          <thead><tr><th>When</th><th>Event</th><th>Item</th><th>Old</th><th>New</th></tr></thead>
          <tbody>
            {events.length === 0 && <tr><td colSpan={5} className="sub">No changes yet — they appear after the second run.</td></tr>}
            {events.map((e) => (
              <tr key={e.id}>
                <td>{fmt(e.created_at)}</td>
                <td className={e.kind === "price_drop" ? "down" : e.kind === "price_rise" ? "up" : ""}>{EVENT_LABEL[e.kind] ?? e.kind}</td>
                <td className="t"><a href={e.url} target="_blank">{e.title}</a></td>
                <td>{e.old_value}</td><td>{e.new_value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Items</h2>
      <form><input name="q" placeholder="Search title…" defaultValue={q} /><button>Search</button></form>
      <div className="card">
        <table>
          <thead><tr><th>Title</th><th>Price</th><th>Low</th><th>High</th><th>Stock</th><th>Source</th><th>Last seen</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td className="t"><a href={i.url} target="_blank">{i.title}</a></td>
                <td>{i.price}</td><td>{i.low}</td><td>{i.high}</td>
                <td>{i.in_stock == null ? "—" : <span className={`pill ${i.in_stock ? "ok" : "bad"}`}>{i.in_stock ? "In stock" : "Out"}</span>}</td>
                <td>{i.source}</td><td>{fmt(i.last_seen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Runs</h2>
      <div className="card">
        <table>
          <thead><tr><th>Spider</th><th>Started</th><th>Status</th><th>Items</th><th>New</th><th>Changes</th><th>Errors</th></tr></thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td>{r.spider}</td><td>{fmt(r.started_at)}</td>
                <td><span className={`pill ${r.status === "finished" ? "ok" : "bad"}`}>{r.status}</span></td>
                <td>{r.items_scraped}</td><td>{r.new_items}</td><td>{r.changes}</td><td>{r.errors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
