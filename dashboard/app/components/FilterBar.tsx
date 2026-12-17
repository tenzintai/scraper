"use client";

import type { Filters } from "@/lib/filters";

type Props = {
  filters: Filters;
  sources: { source: string; n: number }[];
  keywords: { keyword: string; n: number }[];
  total: number;
};

// Dropdowns and dates apply as soon as they change; the search box applies on Enter or "Apply".
// The export buttons send whatever is in this form right now, so the file always matches the filters.
export default function FilterBar({ filters, sources, keywords, total }: Props) {
  const submit = (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => e.currentTarget.form?.requestSubmit();

  return (
    <form className="filters" action="/" method="get">
      <div className="filter-row">
        <label className="field grow">
          <span>Search</span>
          <input type="search" name="q" defaultValue={filters.q} placeholder="Words in headline or summary…" />
        </label>
        <label className="field">
          <span>Source</span>
          <select name="source" defaultValue={filters.source} onChange={submit}>
            <option value="">All sources</option>
            {sources.map((s) => (
              <option key={s.source} value={s.source}>{s.source} ({s.n.toLocaleString()})</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Keyword</span>
          <select name="keyword" defaultValue={filters.keyword} onChange={submit}>
            <option value="">Any keyword</option>
            {keywords.map((k) => (
              <option key={k.keyword} value={k.keyword}>{k.keyword} ({k.n.toLocaleString()})</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>From</span>
          <input type="date" name="from" defaultValue={filters.from} onChange={submit} />
        </label>
        <label className="field">
          <span>To</span>
          <input type="date" name="to" defaultValue={filters.to} onChange={submit} />
        </label>
        <div className="field actions">
          <span>&nbsp;</span>
          <div className="btn-group">
            <button type="submit" className="btn primary">Apply</button>
            <a href="/" className="btn ghost">Reset</a>
          </div>
        </div>
      </div>

      <div className="export-row">
        <span className="muted">
          <strong>{total.toLocaleString()}</strong> {total === 1 ? "article matches" : "articles match"} these filters
        </span>
        <div className="btn-group">
          <button type="submit" className="btn" formAction="/api/export" name="format" value="csv" disabled={total === 0}>
            ⬇ Export CSV
          </button>
          <button type="submit" className="btn" formAction="/api/export" name="format" value="xlsx" disabled={total === 0}>
            ⬇ Export Excel
          </button>
        </div>
      </div>
    </form>
  );
}
