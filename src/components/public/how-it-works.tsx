"use client";

import {
  ArrowRight,
  BookOpenCheck,
  ClipboardCheck,
  LineChart,
  ListChecks,
  Sparkles,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { RefObject } from "react";

import { HowAiVisual, HowHeroVisual, MockPreview, PracticePreview } from "@/components/public/how-it-works-visuals";
import { useSectionMotion } from "@/components/public/how-it-works-motion";
import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import { Button } from "@/components/ui/button";
import home from "@/components/public/home-page.module.css";
import styles from "@/components/public/how-it-works.module.css";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const JOURNEY_ICONS: LucideIcon[] = [UserPlus, ListChecks, BookOpenCheck, ClipboardCheck, LineChart];
const FEATURED_STEP = 2;

export function HowItWorksPage() {
  return (
    <>
      <HowHero />
      <HowJourney />
      <HowPractice />
      <HowMocks />
      <HowAi />
      <HowClose />
    </>
  );
}

function motionClass(entered: boolean, live: boolean, reduced: boolean) {
  return cn(entered && styles.motionEntered, live && styles.motionLive, reduced && styles.motionStatic);
}

function HowHero() {
  const t = useTranslations("public.howItWorks.hero");
  const { ref, entered, live, reduced } = useSectionMotion({ eager: true });

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.hero, motionClass(entered, live, reduced))}
      aria-labelledby="how-hero-heading"
    >
      <SectionDecor variant="howHero" />
      <div className={cn(styles.inner, styles.heroInner)}>
        <div>
          <span className={cn(styles.eyebrow, styles.heroEyebrow, styles.heroCopy, styles.delay0)}>
            <Sparkles aria-hidden="true" size={14} />
            {t("eyebrow")}
          </span>
          <h1 id="how-hero-heading" className={cn(styles.heading, styles.heroHeading, styles.heroCopy, styles.delay1)}>
            {t("title")}
          </h1>
          <p className={cn(styles.lede, styles.heroLede, styles.heroCopy, styles.delay2)}>{t("lede")}</p>
          <div className={cn(styles.ctaRow, styles.heroCopy, styles.delay3)}>
            <Button href={publicRoutes.subjects} variant="onDark" shape="pill" className={styles.ctaSecondary}>
              {t("exploreSubjects")}
              <ArrowRight aria-hidden="true" size={17} className={styles.ctaIcon} />
            </Button>
            <Button href={authRoutes.register} variant="brandLight" shape="pill" className={cn(styles.ctaPrimary, styles.heroCtaPrimary)}>
              {t("createAccount")}
            </Button>
          </div>
        </div>
        <HowHeroVisual label={t("illustrationLabel")} />
      </div>
      <svg className={styles.heroWave} viewBox="0 0 1440 56" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 28C180 52 360 4 540 20C720 36 900 56 1080 36C1260 16 1350 8 1440 22V56H0Z" fill="currentColor" />
      </svg>
    </section>
  );
}

function HowJourney() {
  const t = useTranslations("public.howItWorks.journey");
  const { ref, entered, live, reduced } = useSectionMotion();
  const steps = [
    { title: t("step1Title"), body: t("step1Body") },
    { title: t("step2Title"), body: t("step2Body") },
    { title: t("step3Title"), body: t("step3Body") },
    { title: t("step4Title"), body: t("step4Body") },
    { title: t("step5Title"), body: t("step5Body") },
  ];

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.journey, motionClass(entered, live, reduced))}
      aria-labelledby="how-journey-heading"
    >
      <SectionDecor variant="howJourney" />
      <div className={styles.inner}>
        <h2 id="how-journey-heading" className={cn(styles.heading, styles.journeyHeading)}>
          {t("title")}
        </h2>
        <div className={styles.journeyTrack}>
          <span className={styles.journeyRail} aria-hidden="true">
            <span className={styles.journeyRailTrack} />
            <span className={styles.journeyRailFill} />
          </span>
          <ol className={styles.journeyList}>
            {steps.map((step, index) => {
              const Icon = JOURNEY_ICONS[index];
              const number = String(index + 1).padStart(2, "0");

              return (
                <li
                  key={number}
                  className={cn(styles.journeyStep, index === FEATURED_STEP && styles.journeyStepFeatured)}
                >
                  <span className={styles.stepIndex} aria-hidden="true">
                    {number}
                  </span>
                  <div className={styles.stepBody}>
                    <span className={styles.stepIcon} aria-hidden="true">
                      <Icon size={22} />
                    </span>
                    <h3 className={styles.stepTitle}>{step.title}</h3>
                    <p className={styles.stepText}>{step.body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}

function HowPractice() {
  const t = useTranslations("public.howItWorks.practice");
  const { ref, entered, live, reduced } = useSectionMotion();
  const points = [t("item1"), t("item2"), t("item3"), t("item4")];

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.practice, motionClass(entered, live, reduced))}
      aria-labelledby="how-practice-heading"
    >
      <SectionDecor variant="benefits" />
      <div className={cn(styles.inner, styles.split)}>
        <div className={styles.copy}>
          <h2 id="how-practice-heading" className={cn(styles.heading, styles.sectionHeading)}>
            {t("title")}
          </h2>
          <p className={cn(styles.lede, styles.sectionLede)}>{t("lede")}</p>
          <ul className={styles.pointList}>
            {points.map((point) => (
              <li key={point} className={cn(styles.point, styles.pointOnLight)}>
                <span className={styles.pointIcon} aria-hidden="true">
                  <BookOpenCheck size={14} />
                </span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.visual}>
          <PracticePreview
            tag={t("previewTag")}
            subject={t("previewSubject")}
            type={t("previewType")}
            question={t("previewQuestion")}
            answer={t("previewOption")}
            explanationLabel={t("previewExplanationLabel")}
            explanation={t("previewExplanation")}
            theoryLabel={t("previewTheoryLabel")}
            theoryPrompt={t("previewTheoryPrompt")}
            studentLabel={t("previewStudentLabel")}
            studentAnswer={t("previewStudentAnswer")}
            modelLabel={t("previewModelLabel")}
            mark1={t("previewMark1")}
            mark2={t("previewMark2")}
          />
        </div>
      </div>
    </section>
  );
}

function HowMocks() {
  const t = useTranslations("public.howItWorks.mocks");
  const { ref, entered, live, reduced } = useSectionMotion();
  const points = [t("item1"), t("item2"), t("item3")];

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.mocks, motionClass(entered, live, reduced))}
      aria-labelledby="how-mocks-heading"
    >
      <SectionDecor variant="subjects" />
      <div className={cn(styles.inner, styles.split, styles.splitReverse)}>
        <div className={styles.copy}>
          <h2 id="how-mocks-heading" className={cn(styles.heading, styles.sectionHeading)}>
            {t("title")}
          </h2>
          <p className={cn(styles.lede, styles.sectionLede)}>{t("lede")}</p>
          <ul className={styles.pointList}>
            {points.map((point) => (
              <li key={point} className={cn(styles.point, styles.pointOnLight)}>
                <span className={styles.pointIcon} aria-hidden="true">
                  <ClipboardCheck size={14} />
                </span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.visual}>
          <MockPreview
            tag={t("previewTag")}
            exampleLabel={t("exampleLabel")}
            timerLabel={t("timerLabel")}
            timerValue={t("timerValue")}
            scoreLabel={t("scoreLabel")}
            scoreValue={t("scoreValue")}
            topicsLabel={t("topicsLabel")}
            topic1={t("topic1")}
            topic2={t("topic2")}
          />
        </div>
      </div>
    </section>
  );
}

function HowAi() {
  const t = useTranslations("public.howItWorks.ai");
  const { ref, entered, live, reduced } = useSectionMotion();

  return (
    <section
      ref={ref as RefObject<HTMLElement>}
      className={cn(styles.ai, motionClass(entered, live, reduced))}
      aria-labelledby="how-ai-heading"
    >
      <SectionDecor variant="howAi" />
      <div className={cn(styles.inner, styles.split)}>
        <div className={styles.copy}>
          <span className={cn(styles.eyebrow, styles.aiEyebrow)}>{t("eyebrow")}</span>
          <h2 id="how-ai-heading" className={cn(styles.heading, styles.aiHeading)}>
            {t("title")}
          </h2>
          <p className={cn(styles.lede, styles.aiLede)}>{t("lede")}</p>
          <div className={styles.capabilityList}>
            <article className={styles.capability}>
              <h3 className={styles.capabilityTitle}>
                {t("tutorTitle")}
              </h3>
              <p className={styles.capabilityBody}>{t("tutorBody")}</p>
            </article>
            <article className={styles.capability}>
              <h3 className={styles.capabilityTitle}>
                {t("examinerTitle")}
              </h3>
              <p className={styles.capabilityBody}>{t("examinerBody")}</p>
            </article>
          </div>
          <p className={styles.aiNote}>{t("disclaimer")}</p>
          <p className={styles.aiLimits}>{t("limits")}</p>
        </div>
        <div className={styles.visual}>
          <HowAiVisual
            label={t("illustrationLabel")}
            previewTag={t("previewTag")}
            studentLabel={t("chatStudentLabel")}
            studentText={t("chatStudent")}
            tutorLabel={t("chatTutorLabel")}
            tutorText={t("chatTutor")}
          />
        </div>
      </div>
    </section>
  );
}

function HowClose() {
  const t = useTranslations("public.howItWorks.close");

  return (
    <section className={styles.close} aria-labelledby="how-close-heading">
      <SectionDecor variant="page" />
      <RevealOnView className={styles.inner}>
        <h2 id="how-close-heading" className={cn(styles.heading, styles.closeHeading, home.revealItem)}>
          {t("title")}
        </h2>
        <p className={cn(styles.lede, styles.closeLede, home.revealItem)}>{t("lede")}</p>
        <div className={cn(styles.ctaRow, home.revealItem)}>
          <Button href={publicRoutes.subjects} variant="brand" shape="pill" className={styles.ctaPrimary}>
            {t("exploreSubjects")}
            <ArrowRight aria-hidden="true" size={17} className={styles.ctaIcon} />
          </Button>
          <Button href={publicRoutes.pricing} variant="brandOutline" shape="pill" className={styles.ctaSecondary}>
            {t("viewPlans")}
          </Button>
        </div>
      </RevealOnView>
    </section>
  );
}
