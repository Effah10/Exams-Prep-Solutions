"use server";

import { revalidatePath } from "next/cache";

import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { isStudyTimezoneOption } from "./parse.ts";

export type SetStudyTimezoneResult =
  | { status: "ok"; timezone: string; isDefault: boolean }
  | { status: "invalid" }
  | { status: "unavailable" }
  | { status: "error" };

export async function setStudyTimezoneAction(timezone: string): Promise<SetStudyTimezoneResult> {
  await requireStudent();
  if (timezone !== "" && !isStudyTimezoneOption(timezone)) {
    return { status: "invalid" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_set_study_timezone", {
      p_timezone: timezone || null,
    });
    if (error) {
      if (error.code === "PGRST202" || error.message?.includes("student_set_study_timezone")) {
        return { status: "unavailable" };
      }
      if (error.message?.includes("MOTIVATION_BAD_TIMEZONE") || error.code === "22023") {
        return { status: "invalid" };
      }
      if (error.message?.includes("MOTIVATION_BUSY") || error.code === "P0001") {
        return { status: "error" };
      }
      return { status: "error" };
    }
    const row = data && typeof data === "object" ? (data as { timezone?: string; isDefault?: boolean }) : null;
    revalidatePath(studentRoutes.dashboard);
    revalidatePath(studentRoutes.settings);
    return {
      status: "ok",
      timezone: typeof row?.timezone === "string" ? row.timezone : timezone || "Africa/Accra",
      isDefault: row?.isDefault === true,
    };
  } catch {
    return { status: "error" };
  }
}
