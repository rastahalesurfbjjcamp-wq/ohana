"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";

export async function saveAcademyKeys(f: FormData) {
  const s = await getSession();
  if (!s || s.role !== "ADMIN") redirect("/login");
  const keywords = String(f.get("keywords") ?? "").slice(0, 300);
  await db.setting.upsert({ where: { key: "_academy" }, create: { key: "_academy", value: { keywords } }, update: { value: { keywords } } });
  revalidatePath("/academy");
  redirect("/academy?cfg=1&ok=1");
}
