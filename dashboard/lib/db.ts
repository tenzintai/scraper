import postgres from "postgres";

// Works with Neon or Supabase. Use the *pooled* connection string on Vercel.
// prepare:false is required for transaction-mode poolers (Supabase :6543, PgBouncer).
const globalForDb = globalThis as unknown as { sql?: ReturnType<typeof postgres> };

export const sql =
  globalForDb.sql ??
  postgres(process.env.DATABASE_URL!, {
    ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "") ? false : "require",
    prepare: false,
    max: 1,
  });

if (process.env.NODE_ENV !== "production") globalForDb.sql = sql;
