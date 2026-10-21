import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";

import { parseMotivationSummary } from "./parse.ts";
import type { MotivationSummaryResult } from "./types.ts";

export async function loadMotivationSummary(): Promise<MotivationSummaryResult> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_motivation_summary");
    if (error) {
      if (error.code === "PGRST202" || error.message?.includes("student_motivation_summary")) {
        return { status: "unavailable" };
      }
      if (error.code === "42501" || error.message?.includes("MOTIVATION_FORBIDDEN")) {
        return { status: "forbidden" };
      }
      return { status: "error" };
    }
    const parsed = parseMotivationSummary(data);
    if (!parsed) return { status: "error" };
    return { status: "ok", data: parsed };
  } catch {
    return { status: "error" };
  }
}
