import { PaymentOutcome } from "@/components/student/payment-outcome";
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
    return <PaymentOutcome title={t("paymentNotCompleted")} body={t("payError")} />;
  }

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("reference, student_id, status")
    .eq("reference", reference)
    .maybeSingle();

  if (!data || data.student_id !== profile.id) {
    return <PaymentOutcome title={t("paymentNotCompleted")} body={t("payError")} />;
  }

  const result = await fulfilPaymentReference(reference, "callback").catch(() => null);
  if (result?.ok && result.status === "success") {
    redirect(`/student/payments/receipt/${encodeURIComponent(reference)}?confirmed=1`);
  }
  if (result?.ok && (result.pending || result.status === "pending")) {
    redirect(`/student/payments/pending?reference=${encodeURIComponent(reference)}`);
  }

  return (
    <PaymentOutcome title={t("paymentNotCompleted")} reference={reference}
      body={result?.status === "abandoned" ? t("cancelled") : result?.status === "failed" ? t("failed") : t("verificationUnavailable")}>
      {result?.status !== "abandoned" && result?.status !== "failed" ? (
        <a href={`/student/payments/pending?reference=${encodeURIComponent(reference)}`}>{t("checkStatus")}</a>
      ) : null}
    </PaymentOutcome>
  );
}
