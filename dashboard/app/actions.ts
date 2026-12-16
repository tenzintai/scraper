"use server";

import { revalidatePath } from "next/cache";
import { withDb } from "@/lib/db";

export async function addKeyword(formData: FormData) {
  const kw = String(formData.get("keyword") ?? "").trim();
  if (kw.length < 2 || kw.length > 100) return;
  await withDb((sql) => sql`INSERT INTO keywords (keyword) VALUES (${kw}) ON CONFLICT (keyword) DO UPDATE SET active = true`);
  revalidatePath("/");
}

export async function removeKeyword(formData: FormData) {
  const id = Number(formData.get("id"));
  if (!id) return;
  await withDb((sql) => sql`DELETE FROM keywords WHERE id = ${id}`);
  revalidatePath("/");
}
