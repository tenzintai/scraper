import type { Sql } from "./db";

// One set of filters, used by both the News page and the Export download,
// so an export always contains exactly what the page is showing.
export type Filters = { q: string; source: string; keyword: string; from: string; to: string };

type Params = Record<string, string | string[] | undefined>;

export function parseFilters(sp: Params): Filters {
  const get = (k: string) => {
    const v = sp[k];
    return String((Array.isArray(v) ? v[0] : v) ?? "").trim();
  };
  const date = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  return {
    q: get("q").slice(0, 200),
    source: get("source").slice(0, 100),
    keyword: get("keyword").slice(0, 100),
    from: date(get("from")),
    to: date(get("to")),
  };
}

export function whereClause(sql: Sql, f: Filters) {
  const c = [sql`true`];
  if (f.source) c.push(sql`a.source = ${f.source}`);
  if (f.keyword) c.push(sql`${f.keyword} = ANY(a.matched_keywords)`);
  if (f.q) {
    const like = `%${f.q}%`;
    c.push(sql`(a.title ILIKE ${like} OR a.summary ILIKE ${like})`);
  }
  // Dates are whole days in India time, both ends included
  if (f.from)
    c.push(sql`COALESCE(a.published_at, a.first_seen) >= ((${f.from}::date)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.to)
    c.push(sql`COALESCE(a.published_at, a.first_seen) < (((${f.to}::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  return c.reduce((acc, x) => sql`${acc} AND ${x}`);
}

export function toQuery(f: Partial<Filters> & { page?: string }): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v && !(k === "page" && v === "1")) s.set(k, v);
  const str = s.toString();
  return str ? `?${str}` : "";
}

export const hasFilters = (f: Filters) => Boolean(f.q || f.source || f.keyword || f.from || f.to);

export function fmtIST(d: Date | string | null, withTime = true): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}
