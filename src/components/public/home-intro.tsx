import { BrandSpinner } from "@/components/public/brand-spinner";
import styles from "@/components/public/home-intro.module.css";

/**
 * The branded opening screen for the public homepage.
 *
 * It is a fixed, fully opaque, full-viewport overlay above the header and
 * footer, so while it is on screen the page reads as a blank screen carrying
 * only the brand mark: the header, hero and footer are painting underneath, but
 * none of them is visible yet.
 *
 * Deliberately server-rendered with no client JavaScript. The overlay is part
 * of the very first painted frame (so there is no flash of the page before it
 * appears), and it dismisses itself with a CSS animation, which means it also
 * behaves correctly with JavaScript disabled. Reduced-motion users skip it
 * entirely.
 */
export function HomeIntro() {
  return (
    <div className={styles.overlay} role="presentation" aria-hidden="true">
      <BrandSpinner size="lg" eager />
      <p className={styles.title}>Exam Prep Solutions</p>
      <p className={styles.subtitle}>Learn today, lead tomorrow</p>
    </div>
  );
}
