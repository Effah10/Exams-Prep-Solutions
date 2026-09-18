"use client";

import { BookOpenText, Check } from "lucide-react";
import Image from "next/image";

import styles from "@/components/public/how-it-works.module.css";
import { cn } from "@/utils/cn";

type HowHeroVisualProps = {
  label: string;
};

/**
 * Flattened JPEG on a black field (no alpha). Mix-blend knocks the black out
 * against the navy hero. Animate the composition as a whole — do not try to
 * move objects inside the bitmap.
 */
export function HowHeroVisual({ label }: HowHeroVisualProps) {
  return (
    <div className={styles.heroVisual} role="img" aria-label={label}>
      <span className={styles.heroGlow} />
      <div className={styles.heroStage}>
        <span className={styles.heroShadow} />
        <div className={styles.heroFloat}>
          <div className={styles.heroArt}>
            <Image
              src="/images/how-it-works/exam-preparation-hero.jpg"
              alt=""
              width={1024}
              height={1024}
              sizes="(min-width: 1024px) 28rem, min(90vw, 30rem)"
              className={styles.heroImage}
              priority
            />
          </div>
        </div>
        <span className={styles.heroRing} aria-hidden="true">
          <svg viewBox="0 0 72 72">
            <circle className={styles.heroRingTrack} cx="36" cy="36" r="28" />
            <circle className={styles.heroRingValue} cx="36" cy="36" r="28" />
          </svg>
        </span>
        <span className={styles.heroBadgeWrap} aria-hidden="true">
          <span className={styles.heroBadge}>
            <Check size={16} strokeWidth={3} />
          </span>
        </span>
      </div>
    </div>
  );
}

type HowAiVisualProps = {
  label: string;
  previewTag: string;
  studentLabel: string;
  studentText: string;
  tutorLabel: string;
  tutorText: string;
};

/**
 * AI artwork is a flattened JPEG on black. Mix-blend removes the field against
 * navy. Keep the conversation compact so it does not compete with the image.
 */
export function HowAiVisual({
  label,
  previewTag,
  studentLabel,
  studentText,
  tutorLabel,
  tutorText,
}: HowAiVisualProps) {
  return (
    <div className={styles.aiVisual}>
      <p className={cn(styles.previewTag, styles.aiPreviewTag)}>{previewTag}</p>
      <div className={styles.aiStage} role="img" aria-label={label}>
        <span className={styles.aiShadow} />
        <div className={styles.aiFloat}>
          <div className={styles.aiArt}>
            <Image
              src="/images/how-it-works/ai-learning-support.jpg"
              alt=""
              width={1024}
              height={1024}
              sizes="(min-width: 1024px) 28rem, min(90vw, 30rem)"
              className={styles.aiImage}
            />
          </div>
        </div>
      </div>
      <div className={styles.aiChat} aria-hidden="true">
        <p className={cn(styles.aiBubble, styles.aiBubbleStudent)}>
          <span className={styles.aiBubbleLabel}>{studentLabel}</span>
          {studentText}
        </p>
        <p className={cn(styles.aiBubble, styles.aiBubbleTutor)}>
          <span className={styles.aiBubbleLabel}>{tutorLabel}</span>
          {tutorText}
        </p>
      </div>
    </div>
  );
}

type PracticePreviewProps = {
  tag: string;
  subject: string;
  type: string;
  question: string;
  answer: string;
  explanationLabel: string;
  explanation: string;
  theoryLabel: string;
  theoryPrompt: string;
  studentLabel: string;
  studentAnswer: string;
  modelLabel: string;
  mark1: string;
  mark2: string;
};

export function PracticePreview({
  tag,
  subject,
  type,
  question,
  answer,
  explanationLabel,
  explanation,
  theoryLabel,
  theoryPrompt,
  studentLabel,
  studentAnswer,
  modelLabel,
  mark1,
  mark2,
}: PracticePreviewProps) {
  return (
    <figure className={styles.previewFrame}>
      <figcaption className={styles.previewTag}>{tag}</figcaption>
      <div className={styles.previewCard}>
        <div className={styles.previewBody}>
          <div className={styles.previewMeta}>
            <span className={styles.subjectPill}>
              <BookOpenText aria-hidden="true" size={13} />
              {subject}
            </span>
            <span className={styles.previewType}>{type}</span>
          </div>
          <p className={cn(styles.previewQuestion, styles.practiceQuestion)}>{question}</p>
          <p className={cn(styles.previewAnswer, styles.practiceAnswer)}>
            <Check aria-hidden="true" size={14} /> {answer}
          </p>
          <div className={styles.practiceExplain}>
            <p className={styles.previewExplainLabel}>{explanationLabel}</p>
            <p className={styles.previewExplain}>{explanation}</p>
          </div>
          <div className={styles.previewTheory}>
            <p className={styles.previewBlockLabel}>{theoryLabel}</p>
            <p className={styles.previewPrompt}>{theoryPrompt}</p>
            <p className={styles.previewBlockLabel}>{studentLabel}</p>
            <p className={styles.previewStudent}>{studentAnswer}</p>
            <p className={styles.previewBlockLabel}>{modelLabel}</p>
            <ul className={styles.markList}>
              <li>{mark1}</li>
              <li>{mark2}</li>
            </ul>
          </div>
        </div>
      </div>
    </figure>
  );
}

type MockPreviewProps = {
  tag: string;
  exampleLabel: string;
  timerLabel: string;
  timerValue: string;
  scoreLabel: string;
  scoreValue: string;
  topicsLabel: string;
  topic1: string;
  topic2: string;
};

export function MockPreview({
  tag,
  exampleLabel,
  timerLabel,
  timerValue,
  scoreLabel,
  scoreValue,
  topicsLabel,
  topic1,
  topic2,
}: MockPreviewProps) {
  return (
    <figure className={styles.previewFrame}>
      <figcaption className={styles.previewTag}>{tag}</figcaption>
      <div className={styles.previewCard}>
        <div className={styles.previewBody}>
          <p className={styles.exampleNote}>{exampleLabel}</p>
          <div className={styles.mockBoard}>
            <div className={styles.mockTimer}>
              <span className={styles.mockTimerIcon} aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="13" r="8" stroke="currentColor" strokeWidth="2" />
                  <path d="M12 9v4l2.5 1.5M9 3.5h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </span>
              <div>
                <p className={styles.mockTimerLabel}>{timerLabel}</p>
                <p className={styles.mockTimerValue}>{timerValue}</p>
              </div>
            </div>
            <div className={styles.mockScore}>
              <p className={styles.mockScoreLabel}>{scoreLabel}</p>
              <p className={styles.mockScoreValue}>{scoreValue}</p>
              <div className={styles.mockBar} aria-hidden="true">
                <span className={styles.mockBarFill} />
              </div>
            </div>
            <div className={styles.mockTopics}>
              <p className={styles.mockTopicsLabel}>{topicsLabel}</p>
              <div className={styles.mockTopicRow}>
                <span className={styles.mockTopic}>{topic1}</span>
                <span className={styles.mockTopic}>{topic2}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
