"use client";

import { ArrowRight, CircleHelp, LifeBuoy, Mail, MessageCircle, Sparkles, UserPlus, Wallet } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { RefObject } from "react";

import { ContactForm } from "@/components/forms/contact-form";
import { useSectionMotion } from "@/components/public/how-it-works-motion";
import { SectionDecor } from "@/components/public/section-decor";
import { appConfig } from "@/lib/config";
import { publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

import styles from "@/components/public/contact-page.module.css";

type ContactPageProps = {
  initialName?: string;
  initialEmail?: string;
};

function motionClass(entered: boolean, live: boolean, reduced: boolean) {
  return cn(entered && styles.motionEntered, live && styles.motionLive, reduced && styles.motionStatic);
}

export function ContactPage({ initialName, initialEmail }: ContactPageProps) {
  return (
    <>
      <ContactHero />
      <ContactBody initialName={initialName} initialEmail={initialEmail} />
    </>
  );
}

function ContactHero() {
  const t = useTranslations("public.contact.hero");
  const { ref, entered, live, reduced } = useSectionMotion({ eager: true });

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.hero, motionClass(entered, live, reduced))}
      aria-labelledby="contact-hero-heading"
    >
      <SectionDecor variant="contactHero" />
      <div className={cn(styles.inner, styles.heroInner)}>
        <div>
          <span className={cn(styles.eyebrow, styles.heroEyebrow, styles.heroCopy, styles.delay0)}>
            <Sparkles aria-hidden="true" size={14} />
            {t("eyebrow")}
          </span>
          <h1 id="contact-hero-heading" className={cn(styles.heading, styles.heroHeading, styles.heroCopy, styles.delay1)}>
            {t("title")}
          </h1>
          <p className={cn(styles.lede, styles.heroLede, styles.heroCopy, styles.delay2)}>{t("lede")}</p>
        </div>
        <ContactIllustration label={t("illustrationLabel")} />
      </div>
      <svg className={styles.heroWave} viewBox="0 0 1440 48" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 22C180 44 360 4 540 16C720 28 900 46 1080 28C1260 10 1350 6 1440 18V48H0Z" fill="currentColor" />
      </svg>
    </section>
  );
}

function ContactIllustration({ label }: { label: string }) {
  return (
    <div className={cn(styles.visual, styles.heroArt)} role="img" aria-label={label}>
      <span className={styles.visualGlow} />
      <div className={styles.heroFloat}>
        <div className={styles.stack} aria-hidden="true">
          <span className={styles.cardEnvelope}>
            <Mail className={styles.cardGlyph} strokeWidth={1.8} />
          </span>
          <span className={styles.cardBubble}>
            <MessageCircle className={styles.cardGlyph} strokeWidth={1.8} />
          </span>
        </div>
      </div>
    </div>
  );
}

function ContactBody({ initialName, initialEmail }: ContactPageProps) {
  const t = useTranslations("public.contact");
  const { ref, entered, live, reduced } = useSectionMotion({ eager: true });
  const guides = [
    { id: "start", Icon: UserPlus },
    { id: "account", Icon: LifeBuoy },
    { id: "plans", Icon: Wallet },
  ] as const;

  return (
    <section ref={ref as RefObject<HTMLElement>} className={styles.body} aria-labelledby="contact-form-heading">
      <div className={cn(styles.inner, styles.bodyInner, motionClass(entered, live, reduced))}>
        <div className={styles.formCol}>
          <div className={cn(styles.formCard, styles.delay0)}>
            <h2 id="contact-form-heading" className={styles.formTitle}>
              {t("formTitle")}
            </h2>
            <ContactForm initialName={initialName} initialEmail={initialEmail} />
          </div>
        </div>

        <div className={cn(styles.guideStack, styles.delay1)}>
          {guides.map(({ id, Icon }) => (
            <article key={id} className={styles.guideCard}>
              <span className={styles.guideIcon}>
                <Icon size={16} aria-hidden="true" />
              </span>
              <h2 className={styles.guideTitle}>{t(`guidance.${id}Title`)}</h2>
              <p className={styles.guideBody}>{t(`guidance.${id}Body`)}</p>
            </article>
          ))}
          <aside className={styles.faqPanel}>
            <span className={styles.guideIcon}>
              <CircleHelp size={16} aria-hidden="true" />
            </span>
            <h2 className={styles.guideTitle}>{t("faq.title")}</h2>
            <p className={styles.guideBody}>{t("faq.body")}</p>
            <Link href={publicRoutes.faq} className={styles.faqLink}>
              {t("faq.link")}
              <ArrowRight size={15} className={styles.faqArrow} aria-hidden="true" />
            </Link>
          </aside>
        </div>
      </div>
      <div className={cn(styles.inner, styles.directWrap)}>
        <aside className={styles.direct} aria-labelledby="contact-direct-heading">
          <h2 id="contact-direct-heading" className={styles.directTitle}>
            {t("direct.title")}
          </h2>
          <dl className={styles.directList}>
            <div>
              <dt>{t("direct.email")}</dt>
              <dd>
                <a href={`mailto:${appConfig.supportEmail}`}>{appConfig.supportEmail}</a>
              </dd>
            </div>
            <div>
              <dt>{t("direct.phone")}</dt>
              <dd>
                <a href={`tel:${appConfig.supportPhoneTel}`}>{appConfig.supportPhoneDisplay}</a>
              </dd>
            </div>
            <div>
              <dt>{t("direct.website")}</dt>
              <dd>
                <a href={appConfig.websiteUrl}>{appConfig.websiteLabel}</a>
              </dd>
            </div>
            <div>
              <dt>{t("direct.address")}</dt>
              <dd>{appConfig.address}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </section>
  );
}
