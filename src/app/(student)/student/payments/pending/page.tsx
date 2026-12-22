import { getTranslations } from "next-intl/server";

import { redirect } from "next/navigation";
import { PaymentOutcome } from "@/components/student/payment-outcome";
import { PaymentStatusCheck } from "@/components/student/payment-status-check";
import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function PaymentPendingPage({
  searchParams,
}: {
  searchParams: Promise<{ reference?: string }>;
}) {
  const { profile } = await requireStudent();
  const params = await searchParams;
  const reference = params.reference ?? "";
  const t = await getTranslations("student.plans.checkout");
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("reference, student_id, status, authorization_url")
    .eq("reference", reference)
    .maybeSingle();

  if (!data || data.student_id !== profile.id) {
    return <PaymentOutcome title={t("paymentNotCompleted")} body={t("payError")} />;
  }
  if (data.status === "success") redirect("/student/payments/receipt/" + encodeURIComponent(reference));
  if (data.status === "failed" || data.status === "abandoned") {
    return <PaymentOutcome title={t("paymentNotCompleted")} body={t(data.status === "failed" ? "failed" : "cancelled")} reference={reference} />;
  }
  const hosted = data.status === "pending" && /^https:\/\/checkout\.paystack\.com\//.test(data.authorization_url ?? "")
    ? data.authorization_url
    : null;

  return (
    <PaymentOutcome waiting title={t("waitingTitle")} body={t("waitingBody")} reference={reference}>
      <PaymentStatusCheck reference={reference} />
      {hosted ? <a href={hosted}>{t("resumeHostedCheckout")}</a> : null}
    </PaymentOutcome>
  );
}
