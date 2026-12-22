import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { History, Info } from "@/components/ui/server-icons";
import styles from "./student-checkout.module.css";

export async function PaymentOutcome({ title, body, reference, children, waiting }: {
  title: string;
  body: string;
  reference?: string;
  children?: ReactNode;
  waiting?: boolean;
}) {
  const t = await getTranslations("student.plans.checkout");
  const receipt = await getTranslations("student.plans.receipt");
  const billing = await getTranslations("student.billing");
  const plans = await getTranslations("student.plans");
  const Icon = waiting ? History : Info;
  return (
    <section className={styles.paymentOutcome} aria-labelledby="payment-outcome-title">
      <header>
        <Icon size={28} aria-hidden="true" />
        <h1 id="payment-outcome-title">{title}</h1>
      </header>
      <p role="status">{body}</p>
      {reference ? <dl><dt>{receipt("reference")}</dt><dd>{reference}</dd></dl> : null}
      {children}
      <nav className={styles.outcomeActions} aria-label={title}>
        <Link href="/student/billing" className={styles.changePlan}>{billing("view")}</Link>
        <Link href="/student/plans" className={styles.changePlan}>{t("backToPlans")}</Link>
        <Link href="/student/help" className={styles.changePlan}>{plans("supportCta")}</Link>
      </nav>
    </section>
  );
}
