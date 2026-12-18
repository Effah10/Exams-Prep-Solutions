import { ArrowLeft, CircleCheck, Info, TriangleAlert, type LucideIcon } from "@/components/ui/server-icons";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { cn } from "@/utils/cn";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/admin-content.module.css";

export function PageHead({
  title,
  subtitle,
  back,
  actions,
}: {
  title: string;
  subtitle?: string;
  back?: { href: string; label: string };
  actions?: ReactNode;
}) {
  return (
    <>
      {back ? (
        <Link href={back.href} className={styles.backLink}>
          <ArrowLeft aria-hidden="true" size={15} />
          {back.label}
        </Link>
      ) : null}
      <header className={dash.dashHead}>
        <div className={dash.dashHeadText}>
          <h1 className={dash.dashTitle}>{title}</h1>
          {subtitle ? <p className={dash.subtitle}>{subtitle}</p> : null}
        </div>
        {actions ? <div className={styles.headActions}>{actions}</div> : null}
      </header>
    </>
  );
}

const BANNER: Record<"success" | "info" | "warn" | "error", { className: string; icon: LucideIcon }> = {
  success: { className: styles.bannerSuccess, icon: CircleCheck },
  info: { className: styles.bannerInfo, icon: Info },
  warn: { className: styles.bannerWarn, icon: TriangleAlert },
  error: { className: styles.bannerError, icon: TriangleAlert },
};

export function Banner({ tone, children }: { tone: keyof typeof BANNER; children: ReactNode }) {
  const { className, icon: Icon } = BANNER[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn(styles.banner, className)}>
      <Icon aria-hidden="true" size={17} />
      <span>{children}</span>
    </div>
  );
}

export function EmptyPanel({
  icon: Icon,
  title,
  body,
  action,
  headingLevel = 2,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className={styles.emptyState}>
      <span className={styles.emptyIcon} aria-hidden="true">
        <Icon size={20} />
      </span>
      <Heading className={styles.emptyTitle}>{title}</Heading>
      <p className={styles.emptyBody}>{body}</p>
      {action}
    </div>
  );
}

export function ActiveState({ active, label }: { active: boolean; label: string }) {
  return (
    <span className={styles.state} data-state={active ? "active" : "inactive"}>
      <span className={styles.stateDot} aria-hidden="true" />
      {label}
    </span>
  );
}

export async function ContentLoadError({ back }: { back: { href: string; labelKey: "subjectDetail.allSubjects" | "topics.title" } }) {
  const t = await getTranslations("admin.manage");
  return (
    <div className={dash.dashboard}>
      <PageHead back={{ href: back.href, label: t(back.labelKey) }} title={t("common.loadErrorTitle")} />
      <p className={dash.error} role="alert">
        {t("common.loadError")}
      </p>
    </div>
  );
}

export function PersistFields({ values }: { values: Record<string, string> }) {
  return (
    <>
      {Object.entries(values).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}
