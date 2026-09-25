"use server";

import { revalidatePath } from "next/cache";

import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { pinSubjectSlug, unpinSubjectSlug } from "@/lib/student/subject-pins-queries";
import type { PinActionResult } from "@/lib/student/subject-pins";

export async function pinSubjectAction(slug: string): Promise<PinActionResult> {
  await requireStudent();
  const result = await pinSubjectSlug(slug);
  if (result.status === "ok") {
    revalidatePath(studentRoutes.dashboard);
    revalidatePath(studentRoutes.subjects);
    revalidatePath(`${studentRoutes.subjects}/${slug}`);
  }
  return result;
}

export async function unpinSubjectAction(slug: string): Promise<PinActionResult> {
  await requireStudent();
  const result = await unpinSubjectSlug(slug);
  if (result.status === "ok") {
    revalidatePath(studentRoutes.dashboard);
    revalidatePath(studentRoutes.subjects);
    revalidatePath(`${studentRoutes.subjects}/${slug}`);
  }
  return result;
}
