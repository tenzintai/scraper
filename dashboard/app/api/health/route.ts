import postgres from "postgres";

export const dynamic = "force-dynamic";

export async function GET() {
  const url = process.env.DATABASE_URL;
  if (!url) return Response.json({ ok: false, error: "DATABASE_URL is not set in this deployment" });

  let info: Record<string, unknown>;
  try {
    const u = new URL(url);
    info = {
      user: decodeURIComponent(u.username),
      host: u.hostname,
      port: u.port || "(none)",
      database: u.pathname,
      passwordLength: decodeURIComponent(u.password).length,
      hasSpacesOrQuotes: /\s|"|'/.test(url),
    };
  } catch {
    return Response.json({ ok: false, error: "DATABASE_URL is not a valid URL" });
  }

  const sql = postgres(url, {
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require",
    prepare: false,
    max: 1,
    connect_timeout: 8,
  });
  const started = Date.now();
  try {
    const [row] = await sql`SELECT now() AS db_time, (SELECT count(*) FROM articles)::int AS articles`;
    await sql.end();
    return Response.json({ ok: true, ms: Date.now() - started, ...info, ...row });
  } catch (e: any) {
    await sql.end({ timeout: 1 }).catch(() => {});
    return Response.json({ ok: false, ms: Date.now() - started, ...info, error: e.message, code: e.code });
  }
}
