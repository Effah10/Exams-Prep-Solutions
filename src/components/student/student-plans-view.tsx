import Link from "next/link";
import {
  ArrowRight,
  BookOpenCheck,
  CalendarDays,
  Check,
  MessageCircle,
  Timer,
  UserRound,
} from "@/components/ui/server-icons";
import { getLocale, getTranslations } from "next-intl/server";

import { planCopy, type PlanCopy } from "@/components/student/plan-copy";
import {
  PAID_PLANS,
  paidPlanPeriodKey,
  type PaidPlan,
  type PaidPlanSlug,
} from "@/lib/billing/plans";
import { formatDate } from "@/i18n/display";
import type { StudentAccessSummaryResult } from "@/lib/student/access-summary";
import { studentPlanReviewHref } from "@/lib/student/plans-links";
import { studentRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-plans.module.css";

export async function StudentPlansView({ access }: { access: StudentAccessSummaryResult }) {
  const t = await getTranslations("student.plans");
  const tPricing = await getTranslations("public.pricing.plans");
  const locale = await getLocale();
  const billing = await getTranslations("student.billing");
  const currentSlug =
    access.status === "ok" && access.access.kind === "active" ? access.access.planSlug : null;

  return (
    <div className={cn(styles.page, styles.plansPage)}>
      <div className={styles.topBand}>
        <header className={styles.intro}>
          <p className={styles.eyebrow}>{t("eyebrow")}</p>
          <h1 className={styles.title}>{t("title")}</h1>
          <p className={styles.lede}>{t("lede")}</p>
        </header>
        <AccessStatusCard access={access} />
      </div>

      <section className={styles.planSection} aria-labelledby="student-plans-heading">
        <div className={styles.planSectionHeader}>
          <h2 id="student-plans-heading">{t("plansHeading")}</h2>
          <Link className={styles.supportInline} href="/student/billing">{billing("view")} <ArrowRight size={14} aria-hidden="true" /></Link>
        </div>
        <div className={styles.planGrid}>
          {PAID_PLANS.map((plan) => {
            const copy = planCopy(tPricing, plan, locale);
            return (
              <PlanCard
                key={plan.slug}
                plan={plan}
                copy={copy}
                period={t(`period.${paidPlanPeriodKey(plan.slug)}`)}
                chooseLabel={currentSlug === plan.slug ? t("renewPlan", { plan: copy.name }) : t("choosePlan", { plan: copy.name })}
                currentLabel={t("currentPlan")}
                recommendedLabel={tPricing("recommended")}
                isCurrent={currentSlug === plan.slug}
              />
            );
          })}
        </div>
      </section>

      <footer className={styles.pageFoot}>
        <p className={styles.coverageNote}>{t("coverageNote")}</p>
        <p className={styles.supportLine}>
          <MessageCircle size={15} aria-hidden="true" />
          <span>{t("supportPrompt")}</span>
          <Link href={studentRoutes.help} className={styles.supportInline}>
            {t("supportCta")}
            <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </p>
      </footer>
    </div>
  );
}

function millisecondsUntil(date: string) {
  return Math.max(0, Date.parse(date) - Date.now());
}

export async function AccessStatusCard({ access }: { access: StudentAccessSummaryResult }) {
  const t = await getTranslations("student.plans");
  const locale = await getLocale();

  if (access.status === "error") {
    return (
      <section className={cn(styles.statusCard, styles.statusMuted)} aria-live="polite">
        <span className={styles.statusIcon} aria-hidden="true">
          <UserRound size={18} />
        </span>
        <div>
          <h2 className={styles.statusTitle}>{t("statusTitle")}</h2>
          <p className={styles.statusBody}>{t("statusError")}</p>
        </div>
      </section>
    );
  }

  if (access.access.kind === "active") {
    const active = access.access;
    const left = millisecondsUntil(active.expiresAt);
    const duration = active.startsAt ? Date.parse(active.expiresAt) - Date.parse(active.startsAt) : 0;
    return (
      <section className={cn(styles.statusCard, styles.statusActive)} aria-live="polite">
        <span className={styles.statusIcon} aria-hidden="true">
          <UserRound size={18} />
        </span>
        <div className={styles.activeSummary}>
          <div>
          <h2 className={styles.statusTitle}>{t("statusTitle")}</h2>
          <p className={styles.statusPlan}>{access.access.planName}</p>
          {!active.startsAt && <p className={styles.statusBody}>{t("statusActive", { date: formatDate(active.expiresAt, locale) })}</p>}
          {active.startsAt ? <p>{formatDate(active.startsAt, locale)} – {formatDate(active.currentPeriodEndsAt ?? active.expiresAt, locale)}</p> : null}
          {active.currentPeriodEndsAt && active.currentPeriodEndsAt !== active.expiresAt ? <p className={styles.statusBody}>{t("statusActive", { date: formatDate(active.expiresAt, locale) })}</p> : null}
          </div>
          <div className={styles.accessMeter}>
          <p>{t("remainingDays", { days: Math.ceil(left / 86400000) })}</p>
          {duration > 0 ? <progress aria-label={t("remainingDays", { days: Math.ceil(left / 86400000) })} value={Math.min(left, duration)} max={duration} /> : null}
          {active.planSlug ? <p><Link href={studentPlanReviewHref(active.planSlug)}>{t("renewPlan", { plan: active.planName })}</Link></p> : null}

          </div>
        </div>
      </section>
    );
  }

  if (access.access.kind === "expired") {
    return (
      <section className={cn(styles.statusCard, styles.statusExpired)} aria-live="polite">
        <span className={styles.statusIcon} aria-hidden="true">
          <UserRound size={18} />
        </span>
        <div>
          <h2 className={styles.statusTitle}>{t("statusTitle")}</h2>
          <p className={styles.statusPlan}>{access.access.planName}</p>
          <p className={styles.statusBody}>
            {t("statusExpired", { date: formatDate(access.access.expiredAt, locale) })}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.statusCard} aria-live="polite">
      <span className={styles.statusIcon} aria-hidden="true">
        <UserRound size={18} />
      </span>
      <div>
        <h2 className={styles.statusTitle}>{t("statusTitle")}</h2>
        <p className={styles.statusBody}>{t("statusNone")}</p>
      </div>
    </section>
  );
}

export function PlanIcon({ slug, size = 18 }: { slug: PaidPlanSlug; size?: number }) {
  const Icon = slug === "weekly" ? CalendarDays : slug === "monthly" ? Timer : BookOpenCheck;
  return (
    <span
      className={cn(
        styles.planIcon,
        slug === "weekly" ? styles.iconWeekly : slug === "monthly" ? styles.iconMonthly : styles.iconYearly,
      )}
      aria-hidden="true"
    >
      <Icon size={size} />
    </span>
  );
}

function PlanCard({
  plan,
  copy,
  period,
  chooseLabel,
  currentLabel,
  recommendedLabel,
  isCurrent,
}: {
  plan: PaidPlan;
  copy: PlanCopy;
  period: string;
  chooseLabel: string;
  currentLabel: string;
  recommendedLabel: string;
  isCurrent: boolean;
}) {
  return (
    <article
      className={cn(styles.planCard, plan.featured && styles.planCardFeatured)}
      data-featured={plan.featured ? "true" : "false"}
      data-current={isCurrent ? "true" : "false"}
    >
      <div className={styles.planHead}>
        <PlanIcon slug={plan.slug} />
        <div className={styles.badgeRow}>
          {plan.featured ? <span className={styles.recommendedBadge}>{recommendedLabel}</span> : null}
          {isCurrent ? <span className={styles.currentBadge}>{currentLabel}</span> : null}
        </div>
      </div>
      <h3 className={styles.planName}>{copy.name}</h3>
      <p className={styles.planSuit}>{copy.suit}</p>
      <div className={styles.priceBlock}>
        <p className={styles.priceRow}>
          <span className={styles.price}>{copy.price}</span>
          <span className={styles.period}>{period}</span>
        </p>
        <p className={styles.durationLine}>{copy.duration}</p>
        {copy.saving ? <p className={styles.saving}>{copy.saving}</p> : null}
      </div>
      <ul className={styles.includeList}>
        {copy.benefits.map((item) => (
          <li key={item}>
            <Check size={14} aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
      <Link
        href={studentPlanReviewHref(plan.slug)}
        className={cn(styles.planCta, plan.featured ? styles.planCtaPrimary : styles.planCtaGhost)}
      >
        {chooseLabel}
        <ArrowRight size={14} aria-hidden="true" />
      </Link>
    </article>
  );
}
