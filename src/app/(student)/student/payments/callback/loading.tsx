import { getTranslations } from "next-intl/server";
import { PaymentOutcome } from "@/components/student/payment-outcome";

export default async function Loading() {
  const t = await getTranslations("student.plans.checkout");
  return <PaymentOutcome waiting title={t("checkingStatus")} body={t("waitingBody")} />;
}
