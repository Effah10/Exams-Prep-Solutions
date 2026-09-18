"use client";

import { BookOpenText, Calculator, FlaskConical } from "lucide-react";
import Image from "next/image";

import styles from "@/components/public/subjects-page.module.css";

type SubjectsIllustrationProps = {
  label: string;
};

/**
 * Flattened PNG on a black field (no alpha). Mix-blend knocks the black out
 * against the navy hero. Animate the bitmap as a whole — not objects inside it.
 * Nearby symbols are separate decorative elements.
 */
export function SubjectsIllustration({ label }: SubjectsIllustrationProps) {
  return (
    <div className={styles.visual} role="img" aria-label={label}>
      <span className={styles.visualGlow} />
      <div className={styles.heroFloat}>
        <div className={styles.heroArt}>
          <Image
            src="/images/subjects/subjects-hero.png"
            alt=""
            width={1024}
            height={1024}
            sizes="(min-width: 1024px) 19rem, min(72vw, 16.25rem)"
            className={styles.heroImage}
            priority
          />
        </div>
      </div>
      <span className={styles.symbolBook} aria-hidden="true">
        <BookOpenText size={15} />
      </span>
      <span className={styles.symbolCalc} aria-hidden="true">
        <Calculator size={15} />
      </span>
      <span className={styles.symbolFlask} aria-hidden="true">
        <FlaskConical size={15} />
      </span>
    </div>
  );
}
