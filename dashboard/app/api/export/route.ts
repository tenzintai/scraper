import ExcelJS from "exceljs";
import { withDb } from "@/lib/db";
import { parseFilters, whereClause, type Filters } from "@/lib/filters";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_ROWS = 50_000;

// Same columns, order and date style as the media-articles import file
const HEADERS = ["title", "content", "published_on", "source", "journalist", "link"];

// "2026-12-17" in India time
function day(d: Date | null): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(d));
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Full article HTML when the feed gave it, otherwise the summary as a paragraph
function contentHtml(content: string | null, summary: string | null): string {
  if (content && content.trim()) return content.trim();
  if (summary && summary.trim()) return `<p>${escapeHtml(summary.trim())}</p>`;
  return "";
}

function fileName(f: Filters, ext: string): string {
  const bits = [f.source, f.keyword, f.q].filter(Boolean).map((b) => b.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-"));
  return `media-articles-${day(new Date())}${bits.length ? "-" + bits.join("-").slice(0, 60) : ""}.${ext}`;
}

// Stop spreadsheet apps from running a headline that starts with "=" as a formula
const safeCell = (v: string) => (/^[=+@]/.test(v) ? `'${v}` : v);

export async function GET(req: Request) {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const f = parseFilters(params);
  const format = params.format === "xlsx" ? "xlsx" : "csv";

  const rows = await withDb(
    (sql) => sql`
      SELECT a.title, a.content, a.summary, a.source, a.author, a.url,
             COALESCE(a.published_at, a.first_seen) AS published
      FROM articles a WHERE ${whereClause(sql, f)}
      ORDER BY published DESC
      LIMIT ${MAX_ROWS}`,
    45_000,
  );

  const records: string[][] = rows.map((r) => [
    r.title ?? "",
    contentHtml(r.content, r.summary),
    day(r.published),
    r.source ?? "",
    r.author ?? "",
    r.url ?? "",
  ]);

  if (format === "csv") {
    const esc = (v: string) => {
      const s = safeCell(String(v));
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    // UTF-8 with BOM and \n line endings, matching the import file
    const csv = "\uFEFF" + [HEADERS, ...records].map((r) => r.map(esc).join(",")).join("\n") + "\n";
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName(f, "csv")}"`,
      },
    });
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("media-articles", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "title", width: 60 },
    { header: "content", width: 80 },
    { header: "published_on", width: 13 },
    { header: "source", width: 20 },
    { header: "journalist", width: 20 },
    { header: "link", width: 50 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of records) {
    const row = ws.addRow(r);
    if (r[5]) {
      row.getCell(6).value = { text: r[5], hyperlink: r[5] };
      row.getCell(6).font = { color: { argb: "FF1F6FEB" }, underline: true };
    }
    row.getCell(1).alignment = { wrapText: true, vertical: "top" };
    row.getCell(2).alignment = { vertical: "top" };
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: HEADERS.length } };

  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName(f, "xlsx")}"`,
    },
  });
}
