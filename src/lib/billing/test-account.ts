import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function isApprovedBillingTester(studentId: string) {
  const { data, error } = await createSupabaseAdminClient()
    .from("billing_test_accounts")
    .select("student_id")
    .eq("student_id", studentId)
    .is("revoked_at", null)
    .maybeSingle();
  return !error && Boolean(data);
}
