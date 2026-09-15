import { Button } from "@/components/ui/button";

import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/public/home-page.module.css";
import { authRoutes } from "@/lib/constants/routes";

export function HomeClose() {
  return (
    <section aria-labelledby="home-close-heading" className={styles.close}>
      <SectionDecor variant="close" />
      <RevealOnView
        className={`${styles.closeInner} mx-auto flex max-w-[1280px] flex-col items-start gap-6 px-5 py-16 sm:flex-row sm:items-center sm:justify-between sm:py-20`}
      >
        <div>
          <h2 id="home-close-heading" className={styles.closeHeading}>
            Start practising today
          </h2>
          <p className={styles.closeSub}>
            Create a free account and begin working through solved WASSCE questions in minutes.
          </p>
        </div>
        <Button href={authRoutes.register} variant="brandLight" shape="pill" className="shrink-0 px-7 py-3.5 text-[0.95rem] hover:-translate-y-0.5">
          Start free trial
        </Button>
      </RevealOnView>
    </section>
  );
}
