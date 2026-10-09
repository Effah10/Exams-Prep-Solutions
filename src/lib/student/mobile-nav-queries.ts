import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseMobileNav, type MobileNavChoice } from "@/lib/student/mobile-nav";

export async function loadStudentMobileNav(userId: string): Promise<MobileNavChoice[]> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("student_onboarding")
      .select("mobile_nav")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return parseMobileNav(null);
    return parseMobileNav(data.mobile_nav);
  } catch {
    return parseMobileNav(null);
  }
}

export async function saveStudentMobileNav(
  userId: string,
  choices: readonly MobileNavChoice[],
): Promise<{ ok: true } | { ok: false; code: "unavailable" | "unauthorized" }> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user || user.id !== userId) return { ok: false, code: "unauthorized" };

    const { error } = await supabase.from("student_onboarding").upsert(
      { user_id: userId, mobile_nav: [...choices] },
      { onConflict: "user_id" },
    );
    if (error) return { ok: false, code: "unavailable" };
    return { ok: true };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}
