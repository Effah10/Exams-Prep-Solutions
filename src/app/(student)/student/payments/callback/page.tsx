import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { requireStudent } from "@/lib/auth/require-student";
import { fulfilPaymentReference } from "@/lib/billing/fulfil";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function PaymentCallbackPage({
  searchParams,
}: {
  searchParams: Promise<{ reference?: string; trxref?: string }>;
}) {
  const { profile } = await requireStudent();
  const params = await searchParams;
  const reference = params.reference || params.trxref || "";
  const t = await getTranslations("student.plans.checkout");

  if (!reference) {
    return <p role="alert">{t("payError")}</p>;
  }

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("reference, student_id, status")
    .eq("reference", reference)
    .maybeSingle();

  if (!data || data.student_id !== profile.id) {
    return <p role="alert">{t("payError")}</p>;
  }

  const result = await fulfilPaymentReference(reference, "callback");
  if (result.status === "success") {
    redirect(`/student/payments/receipt/${encodeURIComponent(reference)}?confirmed=1`);
  }
  if (result.pending || result.status === "pending") {
    redirect(`/student/payments/pending?reference=${encodeURIComponent(reference)}`);
  }

  return (
    <section>
      <h1>{t("paymentNotCompleted")}</h1>
      <p role="status">{result.status === "abandoned" ? t("cancelled") : t("failed")}</p>
      <Link href="/student/plans">{t("backToPlans")}</Link>
    </section>
  );
}
