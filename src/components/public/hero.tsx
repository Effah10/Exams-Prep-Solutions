import { ArrowRight, BookOpenText, Check, ChevronLeft, ChevronRight, Sparkles, TrendingUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/public/home-page.module.css";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const chips = ["Core and elective subjects", "Timed mock exams", "Clear explanations"];

export function Hero() {
  return (
    <section className={styles.hero} aria-labelledby="home-hero-heading">
      <SectionDecor variant="hero" />

      <div className={cn("relative z-10 mx-auto max-w-[1280px] px-5 py-14 sm:py-16 lg:py-20", styles.heroInner)}>
        <div className={styles.heroCopy}>
          <span className={cn(styles.eyebrow, styles.reveal, styles.delay0)}>
            <Sparkles aria-hidden="true" size={14} />
            Learn today, lead tomorrow
          </span>
          <h1
            id="home-hero-heading"
            className={cn(styles.heading, styles.reveal, styles.delay1)}
          >
            Prepare for WASSCE.
            <span className={styles.headingAccent}>Practise with confidence.</span>
          </h1>
          <p className={cn(styles.lede, styles.reveal, styles.delay2)}>
            Practise solved questions, take timed mock exams and understand your answers as you
            prepare for WASSCE, at your own pace.
          </p>
          <div className={cn(styles.ctaRow, styles.reveal, styles.delay3)}>
            <Button href={authRoutes.register} variant="brand" shape="pill" className={styles.ctaPrimary}>
              Start free trial
              <ArrowRight aria-hidden="true" size={17} className={styles.ctaIcon} />
            </Button>
            <Button href={publicRoutes.howItWorks} variant="brandOutline" shape="pill" className={styles.ctaSecondary}>
              See how it works
            </Button>
          </div>
          <ul className={cn(styles.chipRow, styles.reveal, styles.delay4)}>
            {chips.map((chip) => (
              <li key={chip} className={styles.chip}>
                <Check aria-hidden="true" size={13} />
                {chip}
              </li>
            ))}
          </ul>
          <p className={cn(styles.footnote, styles.reveal, styles.delay4)}>
            For school, private and remedial candidates.
          </p>
        </div>
        <div className={styles.visual}>
          <PracticePreview />
        </div>
      </div>
    </section>
  );
}

function PracticePreview() {
  const options = ["Hardworking", "Careless", "Curious", "Reluctant"];

  return (
    <figure className={styles.stage}>
      <span className={styles.previewTag}>Sample practice preview</span>
      <div className={styles.window} aria-hidden="true">
        <div className={styles.windowTopBar}>
          <span className={styles.dot} />
          <span className={styles.dot} />
          <span className={styles.dot} />
        </div>
        <div className={styles.windowBody}>
          <div className={styles.windowHeaderRow}>
            <span className={styles.subjectPill}>
              <BookOpenText aria-hidden="true" size={13} />
              English Language
            </span>
            <span className={styles.questionMeta}>Question 6 of 20</span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: "30%" }} />
          </div>
          <p className={styles.questionText}>
            Choose the option nearest in meaning to the underlined word: The{" "}
            <span className={styles.underlinedWord}>diligent</span> student completed her assignment
            early.
          </p>
          <div className={styles.optionsList}>
            {options.map((option, index) => (
              <div key={option} className={cn(styles.optionRow, index === 0 && styles.optionRowActive)}>
                <span className={styles.optionRadio} />
                <span>{option}</span>
              </div>
            ))}
          </div>
          <div className={styles.windowFooterRow}>
            <span className={styles.navBtn}>
              <ChevronLeft aria-hidden="true" size={15} />
              Previous
            </span>
            <span className={cn(styles.navBtn, styles.navBtnPrimary)}>
              Next
              <ChevronRight aria-hidden="true" size={15} />
            </span>
          </div>
        </div>
      </div>
      <div className={styles.sidePanel} aria-hidden="true">
        <span className={styles.sidePanelIcon}>
          <TrendingUp aria-hidden="true" size={16} />
        </span>
        <div>
          <p className={styles.sidePanelLabel}>Recommended next</p>
          <p className={styles.sidePanelValue}>Comprehension practice</p>
        </div>
      </div>
    </figure>
  );
}
