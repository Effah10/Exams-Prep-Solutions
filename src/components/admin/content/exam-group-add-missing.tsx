"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { addExamGroupMemberAction } from "@/lib/content/exam-group-actions";
import { canonicalComponentOrder, componentLabelForProfile, profileForSubject, type OrganisationProfileKey } from "@/lib/content/exam-organisation";
import { adminRoutes } from "@/lib/constants/routes";
import type { BulkPaperRow } from "@/components/admin/content/exam-paper-bulk-list";
import styles from "@/components/admin/content/exam-paper.module.css";

export function ExamGroupAddMissing({
  groupId,
  subjectName,
  expectedComponents,
  linkedComponents,
  candidates,
}: {
  groupId: string;
  subjectName: string;
  expectedComponents: string[];
  linkedComponents: string[];
  candidates: BulkPaperRow[];
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const missing = expectedComponents.filter((key) => !linkedComponents.includes(key));
  const [componentKey, setComponentKey] = useState(missing[0] ?? "");
  const [paperId, setPaperId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const profile = profileForSubject(subjectName) as OrganisationProfileKey;
  if (!missing.length) return null;
  return (
    <div className={styles.examGroupHead} data-testid="exam-group-add-missing">
      <Link href={`${adminRoutes.questions}/import?upload=1`} className={styles.bulkLink}>{t("groupAddMissing")}</Link>
      {candidates.length ? (
        <>
          <select aria-label={t("associateComponent")} value={componentKey} onChange={(event) => setComponentKey(event.target.value)}>
            {missing.map((key) => <option key={key} value={key}>{componentLabelForProfile(profile, key)}</option>)}
          </select>
          <select aria-label={t("groupAddExisting")} value={paperId} onChange={(event) => setPaperId(event.target.value)}>
            <option value="">{t("groupAddExisting")}</option>
            {candidates.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          <button
            type="button"
            className={styles.bulkLink}
            disabled={pending || !paperId || !componentKey}
            onClick={() => start(async () => {
              const result = await addExamGroupMemberAction({
                groupId,
                paperId,
                componentKey,
                componentLabel: componentLabelForProfile(profile, componentKey),
                componentOrder: canonicalComponentOrder(profile, componentKey, expectedComponents),
              });
              setNotice("error" in result ? t(`associateErrors.${result.error}` as "associateErrors.saveFailed") : t("associateSaved"));
              if (!("error" in result)) router.refresh();
            })}
          >
            {t("groupAddConfirm")}
          </button>
        </>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
    </div>
  );
}
