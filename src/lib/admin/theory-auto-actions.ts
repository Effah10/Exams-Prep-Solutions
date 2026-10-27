"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TheoryAutoException = {
  jobId: string;
  attemptId: string;
  status: string;
  reason: string | null;
};

export async function loadTheoryAutoExceptions(): Promise<TheoryAutoException[]> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return [];
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_theory_auto_exceptions", { p_limit: 20 });
    if (error || !Array.isArray(data)) return [];
    return data.flatMap((item): TheoryAutoException[] => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      if (typeof row.jobId !== "string" || typeof row.attemptId !== "string" || typeof row.status !== "string") return [];
      return [{ jobId: row.jobId, attemptId: row.attemptId, status: row.status, reason: typeof row.reason === "string" ? row.reason : null }];
    });
  } catch {
    return [];
  }
}

export async function authoriseTheoryAutoRedispatch(jobId: string) {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false as const };
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return { ok: false as const };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_authorise_theory_auto_redispatch", { p_job_id: jobId });
  if (error) return { ok: false as const };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true as const };
}
