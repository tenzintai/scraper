import ExcelJS from "exceljs";
import { withDb } from "@/lib/db";
import { parseFilters, whereClause, type Filters } from "@/lib/filters";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_ROWS = 50_000;

// "2026-12-17 09:30" in India time; sorts correctly in Excel and Sheets
function stamp(d: Date | null): string {
  if (!d) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(d)).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function fileName(f: Filters, ext: string): string {
  const today = stamp(new Date()).slice(0, 10);
  const bits = [f.source, f.keyword, f.q].filter(Boolean).map((b) => b.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-"));
  return `news-${today}${bits.length ? "-" + bits.join("-").slice(0, 60) : ""}.${ext}`;
}

// Stop spreadsheet apps from treating a headline as a formula
const safeCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

const HEADERS = ["Published (IST)", "Source", "Headline", "URL", "Summary", "Matched keywords", "Author", "First seen (IST)"];

export async function GET(req: Request) {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const f = parseFilters(params);
  const format = params.format === "xlsx" ? "xlsx" : "csv";

  const rows = await withDb(
    (sql) => sql`
      SELECT a.source, a.title, a.url, a.summary, a.author, a.matched_keywords,
             COALESCE(a.published_at, a.first_seen) AS published, a.first_seen
      FROM articles a WHERE ${whereClause(sql, f)}
      ORDER BY published DESC
      LIMIT ${MAX_ROWS}`,
    45_000,
  );

  const records = rows.map((r) => [
    stamp(r.published), r.source, r.title, r.url, r.summary ?? "",
    (r.matched_keywords ?? []).join(", "), r.author ?? "", stamp(r.first_seen),
  ]);

  if (format === "csv") {
    const esc = (v: string) => {
      const s = safeCell(String(v));
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = "\uFEFF" + [HEADERS, ...records].map((r) => r.map(esc).join(",")).join("\r\n");
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName(f, "csv")}"`,
      },
    });
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Articles", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: HEADERS[0], width: 17 },
    { header: HEADERS[1], width: 18 },
    { header: HEADERS[2], width: 70 },
    { header: HEADERS[3], width: 40 },
    { header: HEADERS[4], width: 70 },
    { header: HEADERS[5], width: 24 },
    { header: HEADERS[6], width: 20 },
    { header: HEADERS[7], width: 17 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of records) {
    const row = ws.addRow(r);
    row.getCell(4).value = { text: r[3], hyperlink: r[3] };
    row.getCell(4).font = { color: { argb: "FF1F6FEB" }, underline: true };
    row.getCell(3).alignment = { wrapText: true, vertical: "top" };
    row.getCell(5).alignment = { wrapText: true, vertical: "top" };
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
