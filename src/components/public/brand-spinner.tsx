import Image from "next/image";

import styles from "@/components/public/brand-spinner.module.css";
import { cn } from "@/utils/cn";

type BrandSpinnerProps = {
  /** "lg" for the full one-time homepage intro, "sm" for route loading states. */
  size?: "lg" | "sm";
  /** Play the entrance pop/fade animations. Route loaders stay static-in, spinning only. */
  animateIn?: boolean;
  /** Load the emblem immediately; the loading screens show it straight away. */
  eager?: boolean;
};

/**
 * The brand's circular loading motif: a faint track, a rotating blue/green arc
 * with a small gold spark at its tip, and the emblem resting in the centre.
 * Shared between the one-time homepage intro and the public route loading state
 * so the two stay visually consistent.
 */
export function BrandSpinner({ size = "lg", animateIn = true, eager }: BrandSpinnerProps) {
  const isSm = size === "sm";

  return (
    <span className={cn(styles.badge, isSm && styles.badgeSm, animateIn && styles.pop)}>
      <span className={styles.ring} />
      <span className={styles.arc} />
      <span className={styles.spark} />
      <span
        className={cn(
          styles.emblemWrap,
          isSm && styles.emblemWrapSm,
          animateIn && styles.fadeIn,
        )}
      >
        <Image
          src="/brand/exam-prep-solutions-emblem.png"
          alt=""
          width={640}
          height={576}
          loading={eager ? "eager" : undefined}
          className={cn(styles.emblem, isSm && styles.emblemSm)}
        />
      </span>
    </span>
  );
}
