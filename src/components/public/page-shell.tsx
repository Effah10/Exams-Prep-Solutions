import type { ReactNode } from "react";

import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/public/page-shell.module.css";

type PageShellProps = {
  title: string;
  lede?: ReactNode;
  children: ReactNode;
};

/**
 * Frame shared by every public information page, so heading hierarchy, content
 * width, spacing and background decoration stay identical across them.
 */
export function PageShell({ title, lede, children }: PageShellProps) {
  return (
    <>
      <section className={styles.intro}>
        <SectionDecor variant="page" />
        <div className={styles.introInner}>
          <h1 className={styles.title}>{title}</h1>
          {lede ? <p className={styles.lede}>{lede}</p> : null}
        </div>
      </section>
      <div className={styles.body}>
        <div className={styles.bodyInner}>{children}</div>
      </div>
    </>
  );
}
