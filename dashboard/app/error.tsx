"use client";

export default function Error({ error }: { error: Error }) {
  return (
    <main>
      <h1>Something went wrong</h1>
      <p className="sub">{error.message}</p>
      <p className="sub">
        Check <a href="/api/health">/api/health</a> for the database connection status.
      </p>
    </main>
  );
}
