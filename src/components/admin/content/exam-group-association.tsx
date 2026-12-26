"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { confirmExamGroupAction } from "@/lib/content/exam-group-actions";
import {
  componentLabelForProfile,
  expectedComponentsFromConfirmed,
  selectableComponentsForProfile,
  organisationRowIdentity,
  profileForSubject,
  suggestComponentFromSource,
} from "@/lib/content/exam-organisation";
import type { BulkPaperRow } from "@/components/admin/content/exam-paper-bulk-list";
import { PAPER_SOURCE_CLASSIFICATIONS, type PaperSourceClassification } from "@/lib/content/paper-source";
import styles from "@/components/admin/content/exam-paper.module.css";

export function ExamGroupAssociation({ rows, canEdit }: { rows: BulkPaperRow[]; canEdit: boolean }) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [components, setComponents] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const eligible = rows.filter((row) => organisationRowIdentity(row));
  const identity = selected.length
    ? organisationRowIdentity(eligible.find((row) => row.id === selected[0]) ?? eligible[0]!)
    : null;
  const visible = identity ? eligible.filter((row) => organisationRowIdentity(row) === identity) : eligible;
  const chosen = visible.filter((row) => selected.includes(row.id));
  const profile = profileForSubject(chosen[0]?.subjectName ?? visible[0]?.subjectName);
  const expected = selectableComponentsForProfile(profile);
  const ready = chosen.length > 1 && chosen.every((row) => components[row.id]);
  const suggestionFor = (row: BulkPaperRow) => suggestComponentFromSource({
    subjectName: row.subjectName,
    paperType: row.paperType,
    headingText: `${row.name} ${row.title ?? ""} ${row.structureLabel ?? ""}`,
    questionNumbers: [],
    structureProfile: row.structureProfile,
    structureLabel: row.structureLabel,
  });
  const rowLabel = (row: BulkPaperRow) => [
    row.name,
    row.year ?? "—",
    row.sessionLabel ?? "—",
    row.paperNumber ? t("associatePaperNumber", { number: row.paperNumber }) : null,
    t("questionCount", { count: row.questionCount }),
    row.sourceClassification && (PAPER_SOURCE_CLASSIFICATIONS as readonly string[]).includes(row.sourceClassification)
      ? t(`sources.${row.sourceClassification as PaperSourceClassification}`)
      : t("associateSourceUnset"),
    t(`statuses.${row.status}`),
  ].filter(Boolean).join(" · ");
  const previewRows = chosen.map((row) => ({
    ...row,
    suggestion: suggestionFor(row),
  }));

  if (!canEdit || eligible.length < 2) return null;

  return (
    <section className={styles.examGroup} data-testid="exam-group-association">
      <h2>{t("associateTitle")}</h2>
      <p>{t("associateBody")}</p>
      <ul>
        {visible.map((row) => (
          <li key={row.id}>
            <label>
              <input
                type="checkbox"
                checked={selected.includes(row.id)}
                onChange={(event) => {
                  setPreview(false);
                  setSelected((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id));
                  if (event.target.checked && !components[row.id]) {
                    const suggestion = suggestionFor(row);
                    if (suggestion.componentKey) setComponents((current) => ({ ...current, [row.id]: suggestion.componentKey! }));
                  }
                }}
              />
              {" "}{rowLabel(row)}
            </label>
            {selected.includes(row.id) ? (
              <select
                aria-label={t("associateComponent")}
                value={components[row.id] ?? ""}
                onChange={(event) => setComponents((current) => ({ ...current, [row.id]: event.target.value }))}
              >
                <option value="">{t("associateChoose")}</option>
                {expected.map((key) => <option key={key} value={key}>{componentLabelForProfile(profile, key)}</option>)}
              </select>
            ) : null}
          </li>
        ))}
      </ul>
      <button type="button" disabled={!ready || pending} onClick={() => setPreview(true)}>{t("associatePreviewAction")}</button>
      {preview ? (
        <div data-testid="exam-group-association-preview">
          <p>{t("associatePreview", { count: previewRows.length })}</p>
          <ul>
            {previewRows.map((row) => (
              <li key={row.id}>
                {rowLabel(row)} · {componentLabelForProfile(profile, components[row.id]!)}
                {row.suggestion.evidence ? ` · ${row.suggestion.evidence}` : ""}
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={!ready || pending}
            data-testid="exam-group-association-confirm"
            onClick={() => start(async () => {
              const result = await confirmExamGroupAction({
                profileKey: profile,
                expectedComponents: expectedComponentsFromConfirmed(profile, Object.values(components)),
                members: previewRows.map((row, index) => ({
                  paperId: row.id,
                  componentKey: components[row.id]!,
                  componentLabel: componentLabelForProfile(profile, components[row.id]!),
                  componentOrder: Math.max(1, expected.indexOf(components[row.id]!) + 1 || index + 1),
                })),
              });
              setNotice("error" in result ? t("associateFailed") : t("associateSaved"));
              if (!("error" in result)) router.refresh();
            })}
          >
            {t("associateConfirm")}
          </button>
        </div>
      ) : null}
      {!ready && selected.length ? <p>{t("associateNeedComponent")}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  );
}
