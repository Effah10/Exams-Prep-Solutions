import { getTranslations } from "next-intl/server";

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
    return <p role="alert">{t("payError")}</p>;
  }
  const hosted = data.status === "pending" && /^https:\/\/checkout\.paystack\.com\//.test(data.authorization_url ?? "")
    ? data.authorization_url
    : null;

  return (
    <section>
      <h1>{t("waitingTitle")}</h1>
      <p role="status">{t("waitingBody")}</p>
      <PaymentStatusCheck reference={reference} />
      {hosted ? <a href={hosted}>{t("resumeHostedCheckout")}</a> : null}
    </section>
  );
}
