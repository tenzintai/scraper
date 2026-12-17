"use server";

import { revalidatePath } from "next/cache";
import { withDb } from "@/lib/db";

export async function addKeyword(formData: FormData) {
  const kw = String(formData.get("keyword") ?? "").trim().replace(/\s+/g, " ");
  if (kw.replace(/\*/g, "").length < 2 || kw.length > 100) return;
  await withDb(async (sql) => {
    // Treat "tibet" and "Tibet" as the same keyword
    const [existing] = await sql`SELECT id FROM keywords WHERE lower(keyword) = lower(${kw})`;
    if (existing) await sql`UPDATE keywords SET active = true WHERE id = ${existing.id}`;
    else await sql`INSERT INTO keywords (keyword) VALUES (${kw})`;
  });
  revalidatePath("/keywords");
  revalidatePath("/");
}

export async function removeKeyword(formData: FormData) {
  const id = Number(formData.get("id"));
  if (!id) return;
  await withDb((sql) => sql`DELETE FROM keywords WHERE id = ${id}`);
  revalidatePath("/keywords");
  revalidatePath("/");
}
