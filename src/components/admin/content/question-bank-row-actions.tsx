"use client";

import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { ActionMenu } from "@/components/admin/content/exam-paper-ui";
import c from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

export function QuestionBankRowActions({
  openHref,
  openLabel,
  autoHref,
  autoLabel,
}: {
  openHref: string;
  openLabel: string;
  autoHref?: string | null;
  autoLabel?: string;
}) {
  const t = useTranslations("admin.questionBank");
  const router = useRouter();
  return (
    <div className={styles.actionStack}>
      <Link href={openHref} className={c.buttonQuiet} aria-label={openLabel}>
        {t("open")}
      </Link>
      {autoHref && autoLabel ? (
        <ActionMenu
          label={t("moreActions")}
          iconOnly
          trigger={<MoreHorizontal aria-hidden="true" size={16} />}
          items={[
            {
              key: "auto",
              label: autoLabel,
              onSelect: () => {
                router.push(autoHref);
              },
            },
          ]}
        />
      ) : null}
    </div>
  );
}
