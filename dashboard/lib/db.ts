import postgres from "postgres";

export type Sql = ReturnType<typeof postgres>;

// Opens a fresh connection for each request and always closes it.
// Keeping one connection open between requests can hang on Vercel: the function
// is frozen while idle, the connection goes stale, and the next query waits forever.
export async function withDb<T>(fn: (sql: Sql) => Promise<T>, limitMs = 15_000): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set in Vercel → Settings → Environment Variables");
  const sql = postgres(url, {
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require",
    prepare: false, // required for Supabase's transaction pooler (port 6543)
    max: 1,
    connect_timeout: 10,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Database took longer than ${limitMs / 1000} seconds to answer`)),
      limitMs,
    );
  });
  try {
    return await Promise.race([fn(sql), limit]);
  } finally {
    clearTimeout(timer);
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}
