import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadSubjectPapers } from "@/lib/student/past-papers/queries";
import { canStartSubjectLearning, isSubjectLaunched } from "@/lib/student/subject-launch";

/** Server gate for practice / mock / direct start routes. */
export async function subjectAllowsNewAttempt(
  subjectId: string,
): Promise<{ ok: true; slug: string } | { ok: false; code: "coming_soon" | "papers_coming_soon" | "not_found" }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("subjects").select("slug").eq("id", subjectId).maybeSingle();
    if (error || !data?.slug) return { ok: false, code: "not_found" };
    const slug = String(data.slug);
    if (!isSubjectLaunched(slug)) return { ok: false, code: "coming_soon" };
    const papers = await loadSubjectPapers(subjectId);
    const hasPaper = papers.status === "ok" && papers.papers.length > 0;
    if (!canStartSubjectLearning(slug, hasPaper)) return { ok: false, code: "papers_coming_soon" };
    return { ok: true, slug };
  } catch {
    return { ok: false, code: "not_found" };
  }
}
