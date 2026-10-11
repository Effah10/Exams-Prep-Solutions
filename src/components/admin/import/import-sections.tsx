"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import type { ImportBatchItemRecord, ImportPaperOption, ImportSectionRecord, ImportSubjectOption } from "@/lib/import/import-batch-supabase";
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
  const [paperId, setPaperId] = useState("");
  const [creating, setCreating] = useState(false);
  const [pending, startTransition] = useTransition();
  const locked = items.some((item) => item.sectionId === section.id && (item.reviewState === "saved" || item.savedQuestionId));
  const compatible = papers.filter((paper) => paper.paperType === section.kind);
  const detected = section.detected;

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
      <dl className={styles.detectedList}>
        <div><dt>{t("detectedSubject")}</dt><dd data-unknown={detected.subject ? undefined : true}>{detected.subject || t("unknownValue")}</dd></div>
        <div><dt>{t("detectedYear")}</dt><dd data-unknown={detected.year ? undefined : true}>{detected.year || t("unknownValue")}</dd></div>
        <div><dt>{t("detectedPaperType")}</dt><dd>{t(`sectionKinds.${section.kind}`)}</dd></div>
        <div><dt>{t("detectedPaperNumber")}</dt><dd data-unknown={detected.paperNumber ? undefined : true}>{detected.paperNumber || t("unknownValue")}</dd></div>
        <div><dt>{t("detectedDuration")}</dt><dd data-unknown="true">{t("unknownValue")}</dd></div>
        <div><dt>{t("detectedMarks")}</dt><dd data-unknown="true">{t("unknownValue")}</dd></div>
        <div><dt>{t("detectedSelection")}</dt><dd data-unknown="true">{t("unknownValue")}</dd></div>
      </dl>
      {detected.sharedPrompts.length ? <p className={styles.hint}>{detected.sharedPrompts.join(" ")}</p> : null}
      <p className={styles.hint} data-testid={`import-section-paper-${section.ordinal}`}>
        {section.examPaperId ? t("sectionLinked", { paper: section.paperTitle || t("linkedPaperUntitled") }) : t("sectionUnlinked")}
      </p>
      {locked ? <p className={styles.hint}>{t("sectionLocked")}</p> : (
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
