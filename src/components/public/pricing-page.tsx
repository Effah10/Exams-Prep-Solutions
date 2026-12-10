"use client";

import {
  ArrowRight,
  BookOpenText,
  Bot,
  Check,
  ChevronDown,
  CircleHelp,
  ClipboardCheck,
  LineChart,
  ListChecks,
  Sparkles,
  Timer,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode, type RefObject } from "react";

import { useSectionMotion } from "@/components/public/how-it-works-motion";
import { PublicClose } from "@/components/public/public-close";
import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import { Button } from "@/components/ui/button";
import { formatGhs } from "@/i18n/display";
import {
  PAID_PLANS,
  PLAN_SHARED_BENEFITS,
  TRIAL_DAYS,
  type PaidPlan,
  type PaidPlanSlug,
  planSaving,
} from "@/lib/billing/plans";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

import styles from "@/components/public/pricing-page.module.css";

type PricingViewProps = {
  signedInHref?: string;
  signedInStudent?: boolean;
  checkoutEnabled?: boolean;
  feePolicy?: "absorb" | "student";
};

function registerHrefForPlan(slug?: PaidPlanSlug) {
  return slug ? `/auth/plan?plan=${slug}&to=register` : authRoutes.register;
}

function planActionHref(slug: PaidPlanSlug, signedInHref?: string, signedInStudent?: boolean) {
  if (signedInStudent) return `/student/plans/review?plan=${slug}`;
  if (signedInHref) return signedInHref;
  return registerHrefForPlan(slug);
}

function chooseLabel(slug: PaidPlanSlug, t: ReturnType<typeof useTranslations<"public.pricing">>) {
  if (slug === "weekly") return t("chooseWeekly");
  if (slug === "monthly") return t("chooseMonthly");
  return t("chooseYearly");
}

function trialActionHref(signedInHref?: string) {
  return signedInHref ?? authRoutes.register;
}

const INCLUDE_ITEMS: { key: "practice" | "questions" | "explanations" | "mocks" | "progress" | "ai"; icon: LucideIcon }[] = [
  { key: "practice", icon: BookOpenText },
  { key: "questions", icon: ListChecks },
  { key: "explanations", icon: ClipboardCheck },
  { key: "mocks", icon: Timer },
  { key: "progress", icon: LineChart },
  { key: "ai", icon: Bot },
];

export function PricingPage({ signedInHref, signedInStudent, checkoutEnabled, feePolicy }: PricingViewProps) {
  return (
    <>
      <PricingHero />
      <PricingPlans
        signedInHref={signedInHref}
        signedInStudent={signedInStudent}
        checkoutEnabled={checkoutEnabled}
        feePolicy={feePolicy}
      />
      <PricingIncludes />
      <PricingFaq />
      <PricingClose />
    </>
  );
}

function motionClass(entered: boolean, live: boolean, reduced: boolean) {
  return cn(entered && styles.motionEntered, live && styles.motionLive, reduced && styles.motionStatic);
}

function PricingHero() {
  const t = useTranslations("public.pricing.hero");
  const { ref, entered, live, reduced } = useSectionMotion({ eager: true });

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.hero, motionClass(entered, live, reduced))}
      aria-labelledby="pricing-hero-heading"
    >
      <SectionDecor variant="pricingHero" />
      <div className={cn(styles.inner, styles.heroInner)}>
        <div>
          <span className={cn(styles.eyebrow, styles.heroEyebrow, styles.heroCopy, styles.delay0)}>
            <Sparkles aria-hidden="true" size={14} />
            {t("eyebrow")}
          </span>
          <h1 id="pricing-hero-heading" className={cn(styles.heading, styles.heroHeading, styles.heroCopy, styles.delay1)}>
            {t("title")}
          </h1>
          <p className={cn(styles.lede, styles.heroLede, styles.heroCopy, styles.delay2)}>
            {t("lede", { trialDays: TRIAL_DAYS })}
          </p>
        </div>
        <PricingCalendar label={t("illustrationLabel")} />
      </div>
      <svg className={styles.heroWave} viewBox="0 0 1440 56" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 28C180 52 360 4 540 20C720 36 900 56 1080 36C1260 16 1350 8 1440 22V56H0Z" fill="currentColor" />
      </svg>
    </section>
  );
}

function PricingCalendar({ label }: { label: string }) {
  const t = useTranslations("public.pricing.hero");
  const days = ["trial", "trial", "done", "done", "open", "open", "open"] as const;

  return (
    <div className={cn(styles.visual, styles.heroArt)} role="img" aria-label={label}>
      <span className={styles.visualGlow} />
      <div className={styles.heroFloat}>
        <div className={styles.calendar}>
          <div className={styles.calendarTop}>
            <p className={styles.calendarLabel}>{t("calendarLabel")}</p>
            <span className={styles.calendarRing} aria-hidden="true">
              <svg viewBox="0 0 36 36">
                <circle className={styles.calendarTrack} cx="18" cy="18" r="14" />
                <circle className={styles.calendarValue} cx="18" cy="18" r="14" />
              </svg>
            </span>
          </div>
          <div className={styles.calendarGrid} aria-hidden="true">
            {days.map((mark, index) => (
              <span key={index} className={styles.calendarDay} data-mark={mark === "open" ? undefined : mark}>
                {index + 1}
              </span>
            ))}
          </div>
          <p className={styles.calendarNote}>{t("calendarNote", { trialDays: TRIAL_DAYS })}</p>
        </div>
      </div>
    </div>
  );
}

function PricingPlans({ signedInHref, signedInStudent, checkoutEnabled, feePolicy }: PricingViewProps) {
  const t = useTranslations("public.pricing");
  const tPlans = useTranslations("public.pricing.plans");
  const locale = useLocale();
  const { ref, entered, live, reduced } = useSectionMotion();
  const guest = !signedInHref;

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.plans, motionClass(entered, live, reduced))}
      aria-labelledby="pricing-plans-heading"
    >
      <SectionDecor variant="page" />
      <div className={styles.inner}>
        <h2 id="pricing-plans-heading" className="sr-only">
          {t("plansHeading")}
        </h2>
        <div className={styles.trialBanner}>
          <div>
            <h3 className={styles.trialTitle}>{t("trial.title", { trialDays: TRIAL_DAYS })}</h3>
            <p className={styles.trialBody}>{t("trial.body", { trialDays: TRIAL_DAYS })}</p>
          </div>
          <Button href={trialActionHref(signedInHref)} variant="brand" shape="pill" className={styles.trialCta}>
            {guest ? t("trial.cta") : t("trial.signedInCta")}
            <ArrowRight aria-hidden="true" size={16} className={styles.cardCtaIcon} />
          </Button>
        </div>
        <div className={styles.grid}>
          {PAID_PLANS.map((plan) => (
            <article
              key={plan.slug}
              className={cn(styles.card, styles.cardReveal)}
              data-featured={plan.featured ? "true" : "false"}
            >
              <div className={styles.cardHead}>
                <h3 className={styles.cardName}>{planName(tPlans, plan.slug)}</h3>
                {plan.featured ? <span className={styles.recommended}>{tPlans("recommended")}</span> : null}
              </div>
              <p className={styles.cardSuit}>{planSuit(tPlans, plan.slug)}</p>
              <div className={styles.priceBlock}>
                <p className={styles.price}>{formatGhs(plan.price, locale)}</p>
                <p className={styles.priceNote}>{durationLabel(tPlans, plan)}</p>
                {planSaving(plan.slug) !== null ? (
                  <p className={styles.save}>
                    {tPlans("yearlySave", { amount: formatGhs(planSaving(plan.slug) ?? 0, locale) })}
                  </p>
                ) : null}
              </div>
              <ul className={styles.features}>
                {PLAN_SHARED_BENEFITS.map((feature) => (
                  <li key={feature} className={styles.feature}>
                    <Check className={styles.featureIcon} size={16} aria-hidden="true" />
                    {tPlans(`features.${feature}`)}
                  </li>
                ))}
                <li className={styles.feature}>
                  <Check className={styles.featureIcon} size={16} aria-hidden="true" />
                  {tPlans("features.aiDaily", { count: plan.aiDailyLimit })}
                </li>
                <li className={styles.feature}>
                  <Check className={styles.featureIcon} size={16} aria-hidden="true" />
                  {tPlans("features.retakes", { count: plan.retakeLimit })}
                </li>
              </ul>
              <Button
                href={planActionHref(plan.slug, signedInHref, signedInStudent)}
                variant={plan.featured ? "brandLight" : "brand"}
                shape="pill"
                className={styles.cardCta}
              >
                {guest || signedInStudent ? chooseLabel(plan.slug, t) : t("continueAccount")}
                <ArrowRight className={styles.cardCtaIcon} size={16} aria-hidden="true" />
              </Button>
            </article>
          ))}
        </div>
        <p className={styles.checkoutNote}>{checkoutEnabled ? t("checkoutReadyNote") : t("checkoutNote")}</p>
        <p className={styles.checkoutNote}>{t("noRenewal")}</p>
        <p className={styles.checkoutNote}>{feePolicy === "student" ? t("feeStudent") : t("feeAbsorb")}</p>
        <p className={styles.checkoutNote}>{t("currencyNote")}</p>
        <PlanCompare locale={locale} />
      </div>
    </section>
  );
}

function planName(tPlans: ReturnType<typeof useTranslations<"public.pricing.plans">>, slug: PaidPlan["slug"]) {
  if (slug === "weekly") {
    return tPlans("weekly.name");
  }

  if (slug === "monthly") {
    return tPlans("monthly.name");
  }

  return tPlans("yearly.name");
}

function planSuit(tPlans: ReturnType<typeof useTranslations<"public.pricing.plans">>, slug: PaidPlan["slug"]) {
  if (slug === "weekly") {
    return tPlans("weekly.suit");
  }

  if (slug === "monthly") {
    return tPlans("monthly.suit");
  }

  return tPlans("yearly.suit");
}

function durationLabel(tPlans: ReturnType<typeof useTranslations<"public.pricing.plans">>, plan: PaidPlan) {
  if (plan.slug === "weekly") {
    return tPlans("accessDays", { count: 7 });
  }

  if (plan.slug === "monthly") {
    return tPlans("accessMonth");
  }

  return tPlans("accessYear");
}

function PlanCompare({ locale }: { locale: string }) {
  const t = useTranslations("public.pricing.compare");
  const tPlans = useTranslations("public.pricing.plans");
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div className={styles.compareWrap}>
      <button
        type="button"
        className={styles.compareToggle}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        {t("toggle")}
        <ChevronDown className={styles.chevron} size={18} aria-hidden="true" />
      </button>
      <div className={cn(styles.fold, open && styles.foldOpen)}>
        <div className={styles.foldInner}>
          <div id={panelId} className={styles.comparePanel} inert={!open} aria-hidden={!open}>
            <div className={styles.tableWrap}>
              <table className={styles.compareTable}>
                <caption className="sr-only">{t("caption")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("feature")}</th>
                    {PAID_PLANS.map((plan) => (
                      <th key={plan.slug} scope="col" data-featured={plan.featured ? "true" : undefined}>
                        {planName(tPlans, plan.slug)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">{t("duration")}</th>
                    {PAID_PLANS.map((plan) => (
                      <td key={plan.slug} data-featured={plan.featured ? "true" : undefined}>
                        {durationLabel(tPlans, plan)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">{t("total")}</th>
                    {PAID_PLANS.map((plan) => (
                      <td key={plan.slug} data-featured={plan.featured ? "true" : undefined}>
                        {formatGhs(plan.price, locale)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">{t("tools")}</th>
                    {PAID_PLANS.map((plan) => (
                      <td key={plan.slug} data-featured={plan.featured ? "true" : undefined}>
                        {t("sameTools")}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">{t("ai")}</th>
                    {PAID_PLANS.map((plan) => (
                      <td key={plan.slug} data-featured={plan.featured ? "true" : undefined}>
                        {plan.aiDailyLimit}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">{t("retakes")}</th>
                    {PAID_PLANS.map((plan) => (
                      <td key={plan.slug} data-featured={plan.featured ? "true" : undefined}>
                        {plan.retakeLimit}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <div className={styles.compareStacks}>
              {PAID_PLANS.map((plan) => (
                <dl key={plan.slug} className={styles.compareStack}>
                  <dt>{t("plan")}</dt>
                  <dd>{planName(tPlans, plan.slug)}</dd>
                  <dt>{t("duration")}</dt>
                  <dd>{durationLabel(tPlans, plan)}</dd>
                  <dt>{t("total")}</dt>
                  <dd>{formatGhs(plan.price, locale)}</dd>
                  <dt>{t("tools")}</dt>
                  <dd>{t("sameTools")}</dd>
                  <dt>{t("ai")}</dt>
                  <dd>{plan.aiDailyLimit}</dd>
                  <dt>{t("retakes")}</dt>
                  <dd>{plan.retakeLimit}</dd>
                </dl>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PricingIncludes() {
  const t = useTranslations("public.pricing.includes");
  const { ref, entered, live, reduced } = useSectionMotion();

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.includes, motionClass(entered, live, reduced))}
      aria-labelledby="pricing-includes-heading"
    >
      <SectionDecor variant="subjects" />
      <div className={styles.inner}>
        <RevealOnView>
          <h2 id="pricing-includes-heading" className={cn(styles.heading, styles.includesHeading)}>
            {t("title")}
          </h2>
          <p className={cn(styles.lede, styles.includesLede)}>{t("lede")}</p>
        </RevealOnView>
        <ul className={styles.includeGrid}>
          {INCLUDE_ITEMS.map((item) => {
            const Icon = item.icon;

            return (
              <li key={item.key} className={styles.includeCard}>
                <h3 className={styles.includeTitle}>
                  <Icon className={styles.includeIcon} size={18} aria-hidden="true" />
                  {includeTitle(t, item.key)}
                </h3>
                <p className={styles.includeBody}>{includeBody(t, item.key)}</p>
              </li>
            );
          })}
        </ul>
        <p className={styles.sameNote}>{t("sameAcross")}</p>
        <p className={styles.caveat}>{t("caveat")}</p>
      </div>
    </section>
  );
}

function includeTitle(
  t: ReturnType<typeof useTranslations<"public.pricing.includes">>,
  key: (typeof INCLUDE_ITEMS)[number]["key"],
) {
  if (key === "practice") {
    return t("practiceTitle");
  }

  if (key === "questions") {
    return t("questionsTitle");
  }

  if (key === "explanations") {
    return t("explanationsTitle");
  }

  if (key === "mocks") {
    return t("mocksTitle");
  }

  if (key === "progress") {
    return t("progressTitle");
  }

  return t("aiTitle");
}

function includeBody(
  t: ReturnType<typeof useTranslations<"public.pricing.includes">>,
  key: (typeof INCLUDE_ITEMS)[number]["key"],
) {
  if (key === "practice") {
    return t("practiceBody");
  }

  if (key === "questions") {
    return t("questionsBody");
  }

  if (key === "explanations") {
    return t("explanationsBody");
  }

  if (key === "mocks") {
    return t("mocksBody");
  }

  if (key === "progress") {
    return t("progressBody");
  }

  return t("aiBody");
}

function PricingFaq() {
  const t = useTranslations("public.pricing.faq");
  const { ref, entered, live, reduced } = useSectionMotion();

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.faq, motionClass(entered, live, reduced))}
      aria-labelledby="pricing-faq-heading"
    >
      <SectionDecor variant="page" />
      <div className={styles.inner}>
        <h2 id="pricing-faq-heading" className={cn(styles.heading, styles.faqHeading)}>
          {t("title")}
        </h2>
        <div className={styles.faqList}>
          <FaqItem question={t("trialQ")} answer={t("trialA", { trialDays: TRIAL_DAYS })} />
          <FaqItem question={t("includedQ")} answer={t("includedA")} />
          <FaqItem question={t("payQ")} answer={t("payA")} />
          <FaqItem question={t("endsQ")} answer={t("endsA")} />
        </div>
        <p className={styles.faqMore}>
          <Link href={publicRoutes.faq}>{t("more")}</Link>
        </p>
      </div>
    </section>
  );
}

function FaqItem({ question, answer }: { question: string; answer: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div className={styles.faqItem}>
      <h3>
        <button
          type="button"
          className={styles.faqToggle}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          {question}
          <ChevronDown className={styles.chevron} size={18} aria-hidden="true" />
        </button>
      </h3>
      <div className={cn(styles.fold, open && styles.foldOpen)}>
        <div className={styles.foldInner}>
          <p id={panelId} className={styles.faqBody} inert={!open} aria-hidden={!open}>
            {answer}
          </p>
        </div>
      </div>
    </div>
  );
}

function PricingClose() {
  const t = useTranslations("public.pricing.close");

  return (
    <PublicClose
      headingId="pricing-close-heading"
      heading={t("title")}
      description={t("lede")}
      icon={CircleHelp}
      primary={{ href: publicRoutes.faq, label: t("faqs") }}
      secondary={{ href: publicRoutes.contact, label: t("contact") }}
    />
  );
}