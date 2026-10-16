import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseRevisionPlan } from "./parse.ts";
import type { RevisionPlan } from "./types.ts";

export type RevisionPlanLoad =
  | { status: "ok"; data: RevisionPlan }
  | { status: "unavailable" | "error" | "forbidden" };

function statusFrom(error: { code?: string | null; message: string }): "unavailable" | "forbidden" | "error" {
  if (error.code === "PGRST202" || error.code === "42883") return "unavailable";
  if (error.code === "42501" || error.message.includes("REVISION_FORBIDDEN")) return "forbidden";
  return "error";
}

export async function loadRevisionPlan(): Promise<RevisionPlanLoad> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_revision_plan");
    if (error) return { status: statusFrom(error) };
    const parsed = parseRevisionPlan(data);
    return parsed ? { status: "ok", data: parsed } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}
