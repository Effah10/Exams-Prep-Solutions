import Link from "next/link";
import Image from "next/image";
import { CheckCircle2 } from "@/components/ui/server-icons";
import { getLocale, getTranslations } from "next-intl/server";

import { requireStudent } from "@/lib/auth/require-student";
import { isApprovedBillingTester } from "@/lib/billing/test-account";
import { formatPesewasLabel } from "@/lib/billing/money";
import { formatDate } from "@/i18n/display";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import styles from "@/components/student/student-checkout.module.css";
import { ReceiptControls } from "@/components/student/receipt-controls";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";

export default async function PaymentReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ reference: string }>;
  searchParams: Promise<{ confirmed?: string; resend?: string }>;
}) {
  const { profile, user } = await requireStudent();
  const { reference } = await params;
  const t = await getTranslations("student.plans.receipt");
  const nav = await getTranslations("student.nav");
  const auth = await getTranslations("auth.login");
  const locale = await getLocale();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("reference, student_id, status, environment, amount, paid_at, payment_channel, plan_price_pesewas, discount_pesewas, fee_pesewas, total_pesewas, access_starts_at, access_expires_at, quote_breakdown, subscription_plans!payments_plan_id_fkey(name, slug)")
    .eq("reference", reference)
    .eq("student_id", profile.id)
    .maybeSingle();

  if (!data || data.student_id !== profile.id || !["success", "refunded", "reversed"].includes(data.status) ||
      (data.environment === "test" && !(await isApprovedBillingTester(profile.id)))) {
    return <p role="alert">{t("missing")}</p>;
  }

  const breakdown = (data.quote_breakdown ?? {}) as {
    plan?: string;
    planPricePesewas?: number;
    discountPesewas?: number;
    feePesewas?: number;
    totalPesewas?: number;
  };
  const planRelation = data.subscription_plans as { name?: string } | { name?: string }[] | null;
  const planName = Array.isArray(planRelation) ? planRelation[0]?.name : planRelation?.name;
  const confirmed = data.status === "success" && (await searchParams).confirmed === "1";
  const receiptHref = `/student/payments/receipt/${encodeURIComponent(reference)}`;
  const amount = formatPesewasLabel(breakdown.totalPesewas ?? data.total_pesewas ?? Math.round(Number(data.amount) * 100));
  const method = t(data.payment_channel === "mobile_money" ? "momo" : data.payment_channel === "card" ? "card" : "provider");

  if (confirmed) {
    const plans = await getTranslations("student.plans");
    return (
      <article className={styles.receipt}>
        <StudentBreadcrumb items={[{ label: nav("subscription"), href: "/student/plans" }, { label: t("paymentConfirmed") }]} />
        <header className={styles.receiptHeading}>
          <CheckCircle2 size={28} aria-hidden="true" />
          <h1>{t("paymentConfirmed")}</h1>
        </header>
        {data.environment === "test" ? <strong className={`${styles.receiptBadge} ${styles.receiptTestBadge}`}>TEST MODE</strong> : null}
        <dl className={styles.summaryList}>
          <div className={styles.totalRow}><dt>{t("total")}</dt><dd>{amount}</dd></div>
          <div><dt>{t("plan")}</dt><dd>{planName ?? breakdown.plan}</dd></div>
          <div><dt>{method}</dt><dd>{data.paid_at ? formatDate(data.paid_at, locale) : "—"}</dd></div>
          <div><dt>{t("expires")}</dt><dd>{data.access_expires_at ? formatDate(data.access_expires_at, locale) : "—"}</dd></div>
        </dl>
        <p>{t("carryForward")}</p>
        <div className={styles.receiptActions}>
          <Link className={styles.payButton} href="/student/dashboard">{auth("continueDashboard")}</Link>
          <Link className={styles.textLink} href={receiptHref}>{plans("viewReceipt")}</Link>
          <Link className={styles.textLink} href="/student/plans">{t("back")}</Link>
        </div>
      </article>
    );
  }

  return (
    <article className={styles.receipt} data-print-payment-receipt>
      <StudentBreadcrumb items={[{ label: nav("subscription"), href: "/student/plans" }, { label: t("title") }]} />
      <Image src="/brand/exam-prep-solutions-logo-horizontal.png" alt="Exam Prep Solutions" width={180} height={48} style={{ height: "auto" }} />
      <p>J.S AKOTO ENTERPRISE · Paystack</p>
      <header className={styles.receiptHeading}>
        {data.status === "success" ? <CheckCircle2 size={24} aria-hidden="true" /> : null}
        <h1>{t("title")}</h1>
      </header>
      <div className={styles.receiptBadges}>
        <strong className={styles.receiptBadge}>{t(`status.${data.status as "success" | "refunded" | "reversed"}`)}</strong>
        {data.environment === "test" ? <strong className={`${styles.receiptBadge} ${styles.receiptTestBadge}`}>TEST MODE</strong> : null}
      </div>
      <p>{profile.fullName} · {user.email}</p>
      {data.paid_at ? <time dateTime={data.paid_at}>{new Intl.DateTimeFormat(locale, {
        dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra",
      }).format(new Date(data.paid_at))}</time> : null}
      {data.payment_channel ? <p>{method}</p> : null}
      <dl className={styles.summaryList}>
        <div>
          <dt>{t("plan")}</dt>
          <dd>{planName ?? breakdown.plan}</dd>
        </div>
        <div>
          <dt>{t("price")}</dt>
          <dd>{formatPesewasLabel(breakdown.planPricePesewas ?? data.plan_price_pesewas ?? 0)}</dd>
        </div>
        <div>
          <dt>{t("discount")}</dt>
          <dd>{formatPesewasLabel(breakdown.discountPesewas ?? data.discount_pesewas ?? 0)}</dd>
        </div>
        <div>
          <dt>{t("fee")}</dt>
          <dd>{formatPesewasLabel(breakdown.feePesewas ?? data.fee_pesewas ?? 0)}</dd>
        </div>
        <div className={styles.totalRow}>
          <dt>{t("total")}</dt>
          <dd>{amount}</dd>
        </div>
        <div>
          <dt>{t("reference")}</dt>
          <dd>{data.reference}</dd>
        </div>
        <div>
          <dt>{t("starts")}</dt>
          <dd>{data.access_starts_at ? formatDate(data.access_starts_at, locale) : "—"}</dd>
        </div>
        <div>
          <dt>{t("expires")}</dt>
          <dd>{data.access_expires_at ? formatDate(data.access_expires_at, locale) : "—"}</dd>
        </div>
      </dl>
      <p>{t("noRenewal")}</p>
      <div data-receipt-controls className={styles.receiptActions}>
        <ReceiptControls reference={data.reference} />
        {data.status === "success" && (
          <form action="/api/payments/receipt-resend" method="post">
            <input type="hidden" name="reference" value={data.reference} />
            <button className={styles.textLink} type="submit">{t("resendReceipt")}</button>
          </form>
        )}
        {(await searchParams).resend && (
          <p role="status">{t((await searchParams).resend === "queued" ? "resendQueued" : "resendUnavailable")}</p>
        )}
        <Link className={styles.payButton} href="/student/dashboard">{auth("continueDashboard")}</Link>
        <Link className={styles.textLink} href="/student/plans">{t("back")}</Link>
      </div>
    </article>
  );
}
