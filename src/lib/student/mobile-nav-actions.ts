"use server";

import { revalidatePath } from "next/cache";

import { requireStudent } from "@/lib/auth/require-student";
import { parseMobileNav } from "@/lib/student/mobile-nav";
import { saveStudentMobileNav } from "@/lib/student/mobile-nav-queries";

export async function saveMobileNavAction(input: unknown): Promise<{ ok: true } | { ok: false; code: "invalid" | "unavailable" | "unauthorized" }> {
  const { profile } = await requireStudent();
  const choices = parseMobileNav(input);
  if (!Array.isArray(input) || choices.some((choice, index) => choice !== input[index])) {
    return { ok: false, code: "invalid" };
  }
  const saved = await saveStudentMobileNav(profile.id, choices);
  if (!saved.ok) return saved;
  revalidatePath("/student", "layout");
  return { ok: true };
}
