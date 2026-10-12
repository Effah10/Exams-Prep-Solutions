"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import type { ImportBatchItemRecord, ImportLinkedPaper, ImportPaperOption, ImportSectionRecord, ImportSubjectOption } from "@/lib/import/import-batch-supabase";
import { createImportSectionPaperAction, linkImportSectionPaperAction } from "@/lib/import/theory-import-actions";
import type { ImportSaveError } from "@/lib/import/rpc-errors";

export function ImportSections({
  sections,
  items,
  papers,
  subjects,
  onChanged,
}: {
  sections: ImportSectionRecord[];
  items: ImportBatchItemRecord[];
  papers: ImportPaperOption[];
  subjects: ImportSubjectOption[];
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  if (!sections.length) return null;
  return (
    <section className={styles.sectionList} aria-label={t("sectionsTitle")}>
      {sections.map((section) => (
        <SectionCard key={section.id} section={section} items={items} papers={papers} subjects={subjects} onChanged={onChanged} />
      ))}
    </section>
  );
}

function SectionCard({
  section,
  items,
  papers,
  subjects,
  onChanged,
}: {
  section: ImportSectionRecord;
  items: ImportBatchItemRecord[];
  papers: ImportPaperOption[];
  subjects: ImportSubjectOption[];
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const papersT = useTranslations("admin.examPapers");
  const [paperId, setPaperId] = useState("");
  const [creating, setCreating] = useState(false);
  const [pending, startTransition] = useTransition();
  const locked = items.some((item) => item.sectionId === section.id && (item.reviewState === "saved" || item.savedQuestionId));
  const compatible = papers.filter((paper) => paper.paperType === section.kind);
  const detected = section.detected;
  const linked = section.linkedPaper;
  const typeLabel = papersT(`types.${section.kind}`);
  const linkedType = linked ? paperTypeName(papersT, linked.paperType, typeLabel) : typeLabel;
  const linkedLabel = linked ? [linked.subject, linked.year, linkedType].filter(Boolean).join(" · ") : "";

  const link = () => {
    if (!paperId || locked) return;
    startTransition(async () => {
      const result = await linkImportSectionPaperAction(section.id, paperId);
      onChanged("error" in result ? result.error : undefined);
    });
  };

  return (
    <article className={styles.sectionCard} data-testid={`import-section-${section.ordinal}`}>
      <header className={styles.sectionCardHead}>
        <strong>{section.sourceTitle || section.sourceLabel || t(`sectionKinds.${section.kind}`)}</strong>
        <span className={styles.statusTag}>{t(`sectionKinds.${section.kind}`)}</span>
      </header>
      {linked ? (
        <SectionPaperSummary paper={linked} typeLabel={typeLabel} />
      ) : (
        <dl className={styles.detectedList} data-testid={`import-section-detected-${section.ordinal}`}>
          <div><dt>{papersT("fields.subject")}</dt><dd>{detected.subject || t("notSet")}</dd></div>
          <div><dt>{papersT("fields.year")}</dt><dd>{detected.year || t("notSet")}</dd></div>
          <div><dt>{papersT("fields.paperType")}</dt><dd>{typeLabel}</dd></div>
          <div><dt>{papersT("fields.paperNumber")}</dt><dd>{detected.paperNumber || t("notSet")}</dd></div>
        </dl>
      )}
      {detected.sharedPrompts.length ? <p className={styles.hint}>{detected.sharedPrompts.join(" ")}</p> : null}
      <p className={styles.hint} data-testid={`import-section-paper-${section.ordinal}`}>
        {linked ? t("linkedTo", { label: linkedLabel }) : t("sectionUnlinked")}
      </p>
      {linked ? (
        <Link href={`${adminRoutes.examPapers}/${linked.id}`} className={styles.metaLink} data-testid={`import-view-paper-${section.ordinal}`}>
          {t("viewPaperDetails")}
        </Link>
      ) : null}
      {locked ? null : (
        <div className={styles.sectionActions}>
          <label className={styles.sectionLink}>
            <span className="sr-only">{t("linkExistingPaper")}</span>
            <select className={common.input} value={paperId} onChange={(event) => setPaperId(event.target.value)} data-testid={`import-link-select-${section.ordinal}`} aria-label={t("linkExistingPaper")}>
              <option value="">{t("choosePaperPlaceholder")}</option>
              {compatible.map((paper) => (
                <option key={paper.id} value={paper.id}>{paper.title}</option>
              ))}
            </select>
          </label>
          <button type="button" className={common.buttonSecondary} disabled={pending || !paperId} onClick={link}>{t("attachPaper")}</button>
          <button type="button" className={common.buttonSecondary} onClick={() => setCreating((open) => !open)}>{t("createPaper")}</button>
        </div>
      )}
      {creating && !locked ? (
        <CreatePaper section={section} subjects={subjects} pending={pending} onChanged={onChanged} />
      ) : null}
    </article>
  );
}

const PAPER_TYPES = ["objective", "theory", "mixed", "practical"] as const;

function paperTypeName(
  t: ReturnType<typeof useTranslations<"admin.examPapers">>,
  value: string | null,
  fallback: string,
) {
  return value && (PAPER_TYPES as readonly string[]).includes(value) ? t(`types.${value as (typeof PAPER_TYPES)[number]}`) : fallback;
}

function SectionPaperSummary({ paper, typeLabel }: { paper: ImportLinkedPaper; typeLabel: string }) {
  const t = useTranslations("admin.import");
  const papersT = useTranslations("admin.examPapers");
  const shownType = paperTypeName(papersT, paper.paperType, typeLabel);
  return (
    <dl className={styles.detectedList} data-testid="import-linked-paper">
      <div><dt>{papersT("fields.subject")}</dt><dd>{paper.subject || t("notSet")}</dd></div>
      <div><dt>{papersT("fields.year")}</dt><dd>{paper.year ? String(paper.year) : t("notSet")}</dd></div>
      <div><dt>{papersT("fields.paperType")}</dt><dd>{shownType}</dd></div>
      <div><dt>{papersT("summaryDuration")}</dt><dd>{paper.durationMinutes ? papersT("timeMinutes", { count: paper.durationMinutes }) : t("notSet")}</dd></div>
      <div><dt>{papersT("questionsInPaper")}</dt><dd>{paper.questionCount == null ? t("notSet") : papersT("questionCount", { count: paper.questionCount })}</dd></div>
      <div><dt>{papersT("fields.expectedQuestionCount")}</dt><dd>{paper.expectedQuestionCount ? String(paper.expectedQuestionCount) : t("notSet")}</dd></div>
      <div><dt>{papersT("fields.paperNumber")}</dt><dd>{paper.paperNumber || t("notSet")}</dd></div>
    </dl>
  );
}

function CreatePaper({
  section,
  subjects,
  pending,
  onChanged,
}: {
  section: ImportSectionRecord;
  subjects: ImportSubjectOption[];
  pending: boolean;
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const [subjectId, setSubjectId] = useState("");
  const [year, setYear] = useState(section.detected.year ?? "");
  const [paperNumber, setPaperNumber] = useState(section.detected.paperNumber ?? "");
  const [examBody, setExamBody] = useState(section.detected.examBody ?? "");
  const [, startTransition] = useTransition();

  return (
    <form
      className={styles.createPaper}
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await createImportSectionPaperAction({ sectionId: section.id, subjectId, year, paperNumber, examBody });
          onChanged("error" in result ? result.error : undefined);
        });
      }}
    >
      <p className={styles.hint}>{t("createPaperHint", { type: t(`sectionKinds.${section.kind}`) })}</p>
      <label>
        <span className={common.label}>{t("detectedSubject")}</span>
        <select required value={subjectId} onChange={(event) => setSubjectId(event.target.value)} data-testid={`import-create-subject-${section.ordinal}`}>
          <option value="">{t("chooseSubject")}</option>
          {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
        </select>
      </label>
      <label>
        <span className={common.label}>{t("detectedYear")}</span>
        <input required inputMode="numeric" value={year} onChange={(event) => setYear(event.target.value)} data-testid={`import-create-year-${section.ordinal}`} />
      </label>
      <label>
        <span className={common.label}>{t("detectedPaperNumber")}</span>
        <input value={paperNumber} onChange={(event) => setPaperNumber(event.target.value)} />
      </label>
      <label>
        <span className={common.label}>{t("examBody")}</span>
        <input value={examBody} onChange={(event) => setExamBody(event.target.value)} />
      </label>
      <button type="submit" className={common.buttonSecondary} disabled={pending}>{t("createAndLink")}</button>
    </form>
  );
}
