"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { SubjectPinButton } from "@/components/student/subject-pin-button";
import styles from "@/components/student/student-subjects.module.css";

type SubjectDetailPinProps = {
  slug: string;
  subjectLabel: string;
  initialPinned: boolean;
  initialPinnedCount: number;
};

/**
 * Client island for the subject-detail pin control so catalogue and detail stay in sync
 * after optimistic writes without nesting the button inside a link.
 */
export function SubjectDetailPin({
  slug,
  subjectLabel,
  initialPinned,
  initialPinnedCount,
}: SubjectDetailPinProps) {
  const t = useTranslations("student.pins");
  const [pinned, setPinned] = useState(initialPinned);
  const [pinnedCount, setPinnedCount] = useState(initialPinnedCount);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; message: string } | null>(null);

  return (
    <div className={styles.detailPin}>
      <SubjectPinButton
        slug={slug}
        subjectLabel={subjectLabel}
        pinned={pinned}
        pinnedCount={pinnedCount}
        compact={false}
        onPinsChange={(slugs) => {
          setPinned(slugs.includes(slug));
          setPinnedCount(slugs.length);
          setStatus(null);
        }}
        onError={(message) => setStatus({ kind: "error", message })}
        onAnnounced={(message) => setStatus({ kind: "ok", message })}
      />
      <div className={styles.pinStatus} aria-live="polite" aria-atomic="true">
        {status ? (
          <p
            className={status.kind === "error" ? styles.pinStatusError : styles.pinStatusOk}
            role={status.kind === "error" ? "alert" : "status"}
          >
            {status.message}
          </p>
        ) : pinned ? (
          <p className={styles.detailPinHint}>{t("pinnedHint")}</p>
        ) : null}
      </div>
    </div>
  );
}
