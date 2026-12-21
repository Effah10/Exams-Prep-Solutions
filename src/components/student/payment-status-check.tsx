"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import styles from "./student-checkout.module.css";
import { checkPaymentStatusAction } from "@/lib/billing/checkout-actions";

export function PaymentStatusCheck({ reference }: { reference: string }) {
  const t = useTranslations("student.plans.checkout");
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <div>
      <button
        type="button"
        className={styles.changePlan}
        disabled={pending}
        onClick={() => {
          setPending(true);
          void checkPaymentStatusAction(reference).then((result) => {
            setPending(false);
            if (result.ok && result.status === "success") {
              router.push(`/student/payments/receipt/${encodeURIComponent(reference)}`);
              return;
            }
            if (result.ok && (result.pending || result.status === "pending")) {
              setMessage(t("waitingBody"));
              return;
            }
            setMessage(result.status === "abandoned" ? t("cancelled") : result.status === "failed" ? t("failed") : t("verificationUnavailable"));
          }).catch(() => {
            setPending(false);
            setMessage(t("verificationUnavailable"));
          });
        }}
      >
        {pending ? t("checkingStatus") : t("checkStatus")}
      </button>
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
