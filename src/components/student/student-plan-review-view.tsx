import Link from "next/link";
import { ArrowLeft, ArrowRight, Ban, Check, ChevronDown, MessageCircle, UserRound } from "@/components/ui/server-icons";
import { getLocale, getTranslations } from "next-intl/server";

import { CheckoutReviewForm } from "@/components/student/checkout-review-form";
import { CheckoutPaymentMethods } from "@/components/student/checkout-payment-methods";
import { planCopy } from "@/components/student/plan-copy";
import { PlanIcon } from "@/components/student/student-plans-view";
import { checkoutDisabledReason, paystackEnvironment } from "@/lib/billing/paystack-config";
import { isApprovedBillingTester } from "@/lib/billing/test-account";
import { buildServerQuote } from "@/lib/billing/quote";
import { resolvePaidPlan } from "@/lib/billing/plans";
import { studentRoutes } from "@/lib/constants/routes";
import { studentPlansHref } from "@/lib/student/plans-links";
import { cn } from "@/utils/cn";
import plansStyles from "@/components/student/student-plans.module.css";
import styles from "@/components/student/student-checkout.module.css";

export type CheckoutAccount = {
  name: string;
  email: string | null;
};

type StudentPlanReviewViewProps = {
  planSlug: string | null | undefined;
  account: CheckoutAccount;
  studentId: string;
  campaign?: string;
};

export async function StudentPlanReviewView({ planSlug, account, studentId, campaign }: StudentPlanReviewViewProps) {
  const t = await getTranslations("student.plans");
  const tc = await getTranslations("student.plans.checkout");
  const tPricing = await getTranslations("public.pricing.plans");
  const locale = await getLocale();
  const plan = resolvePaidPlan(planSlug);

  if (!plan) {
    return (
      <div className={plansStyles.page}>
        <Link href={studentPlansHref()} className={plansStyles.backLink}>
          <ArrowLeft size={14} aria-hidden="true" />
          {t("backToPlans")}
        </Link>
        <section className={plansStyles.unavailable} role="alert">
          <Ban size={20} aria-hidden="true" />
          <h1 className={plansStyles.title}>{t("invalidTitle")}</h1>
          <p className={plansStyles.lede}>{t("invalidBody")}</p>
          <Link href={studentPlansHref()} className={cn(plansStyles.planCta, plansStyles.planCtaPrimary)}>
            {t("chooseAnother")}
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </section>
      </div>
    );
  }

  const copy = planCopy(tPricing, plan, locale);
  const environment = paystackEnvironment();
  const disabledReason = checkoutDisabledReason(account.email) ??
    (environment === "test" && !(await isApprovedBillingTester(studentId)) ? "tester_approval_required" : null);
  const checkoutEnabled = disabledReason === null;
  if (disabledReason) console.info("[billing] Checkout unavailable", { reason: disabledReason, mode: environment });
  const quoted = await buildServerQuote({ planSlug: plan.slug, studentId });

  return (
    <div className={styles.page}>
      <Link href={studentPlansHref()} className={plansStyles.backLink}>
        <ArrowLeft size={14} aria-hidden="true" />
        {t("backToPlans")}
      </Link>

      <header className={plansStyles.intro}>
        <p className={plansStyles.eyebrow}>{tc("eyebrow")}</p>
        <h1 className={plansStyles.title}>{tc("title")}</h1>
        <p className={plansStyles.lede}>{tc("lede")}</p>
      </header>

      <div className={styles.grid}>
        <div className={styles.mainCol}>
          <section className={cn(styles.card, styles.accountCard)} aria-labelledby="checkout-account">
            <h2 id="checkout-account" className={styles.cardTitle}>
              {tc("accountTitle")}
            </h2>
            <div className={styles.accountRow}>
              <span className={styles.accountAvatar} aria-hidden="true">
                <UserRound size={18} />
              </span>
              <dl className={styles.accountList}>
                <div>
                  <dt className="sr-only">{tc("accountName")}</dt>
                  <dd className={styles.accountName}>{account.name}</dd>
                </div>
                <div>
                  <dt className="sr-only">{tc("accountEmail")}</dt>
                  <dd className={account.email ? styles.accountEmail : styles.accountError}>
                    {account.email ?? tc("accountEmailError")}
                  </dd>
                </div>
              </dl>
              <Link href={studentRoutes.settings} className={styles.textLink}>
                {tc("manageAccount")}
              </Link>
            </div>
          </section>
          <CheckoutPaymentMethods formId="student-checkout" />
        </div>

        <aside className={styles.sideCol} aria-label={tc("summaryTitle")}>
          <section
            className={cn(styles.card, styles.planCard, plan.featured && styles.planCardFeatured)}
            aria-labelledby="checkout-plan"
          >
            <p className={styles.overline}>{tc("selectedPlan")}</p>
            <div className={styles.planRow}>
              <PlanIcon slug={plan.slug} size={20} />
              <div className={styles.planText}>
                <h2 id="checkout-plan" className={styles.planName}>
                  {copy.name}
                  {plan.featured ? (
                    <span className={plansStyles.recommendedBadge}>{tPricing("recommended")}</span>
                  ) : null}
                </h2>
                <p className={styles.planMeta}>{copy.duration}</p>
              </div>
              <p className={styles.planPrice}>{copy.price}</p>
            </div>
            {copy.saving ? <p className={plansStyles.saving}>{copy.saving}</p> : null}
            <details className={styles.included}>
              <summary className={styles.includedSummary}>
                {tc("includedToggle")}
                <ChevronDown size={16} aria-hidden="true" className={styles.includedChevron} />
              </summary>
              <ul className={plansStyles.includeList}>
                {copy.benefits.map((item) => (
                  <li key={item}>
                    <Check size={14} aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </details>
            <Link href={studentPlansHref()} className={styles.changePlan}>
              {tc("changePlan")}
            </Link>
          </section>

          <section className={cn(styles.card, styles.summaryCard)} aria-labelledby="checkout-summary">
            <h2 id="checkout-summary" className={styles.cardTitle}>
              {tc("summaryTitle")}
            </h2>
            <p>{tc("accessPeriod", { period: copy.duration })}</p>
            {quoted.ok ? (
              <CheckoutReviewForm
                planSlug={plan.slug}
                checkoutEnabled={checkoutEnabled}
                campaign={campaign}
                formId="student-checkout"
                initialQuote={{
                  planSlug: quoted.quote.planSlug,
                  planPricePesewas: quoted.quote.planPricePesewas,
                  discountPesewas: quoted.quote.discountPesewas,
                  feePesewas: quoted.quote.feePesewas,
                  totalPesewas: quoted.quote.totalPesewas,
                  fingerprint: quoted.quote.fingerprint,
                  promoCode: quoted.quote.promoCode,
                  promoProblem: quoted.quote.promoProblem,
                }}
              />
            ) : (
              <p className={styles.gateNotice} role="status">
                {quoted.reason === "fee_rate_unconfirmed" ? tc("feeUnconfirmed") : tc("paymentsUnavailable")}
              </p>
            )}
            <p className={plansStyles.supportLine}>
              <MessageCircle size={15} aria-hidden="true" />
              <span>{tc("supportPrompt")}</span>
              <Link href={studentRoutes.help} className={plansStyles.supportInline}>
                {t("supportCta")}
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
