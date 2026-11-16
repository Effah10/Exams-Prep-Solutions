"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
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
    <section id="import-sections" className={styles.sectionList} aria-label={t("sectionsTitle")}>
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
  const [paperId, setPaperId] = useState(section.examPaperId ?? "");
  const [creating, setCreating] = useState(false);
  const [pending, startTransition] = useTransition();
  const sectionItems = items.filter((item) => item.sectionId === section.id);
  const savedFromSection = sectionItems.filter((item) => item.reviewState === "saved" && item.savedQuestionId).length;
  const locked = sectionItems.some((item) => item.reviewState === "saved" || item.savedQuestionId);
  const compatible = papers.filter((paper) => paper.paperType === section.kind);
  const mismatched = papers.filter((paper) => paper.paperType && paper.paperType !== section.kind);
  const detected = section.detected;
  const linked = section.linkedPaper;
  const typeLabel = papersT(`types.${section.kind}`);
  const linkedType = linked ? paperTypeName(papersT, linked.paperType, typeLabel) : typeLabel;
  const linkedLabel = linked
    ? [linked.subject, linked.year, linked.examBody, linkedType].filter(Boolean).join(" · ")
    : "";

  const options = useMemo(
    () => [
      { value: "", label: t("choosePaperPlaceholder") },
      ...compatible.map((paper) => {
        const label = paperLabel(paper, subjects, papersT);
        return {
          value: paper.id,
          label,
          group: t("compatiblePapersGroup"),
          aliases: [paper.subjectName, paper.examBody, paper.year != null ? String(paper.year) : "", paper.paperType, paper.title].filter(Boolean) as string[],
        };
      }),
      ...mismatched.map((paper) => {
        const label = `${paperLabel(paper, subjects, papersT)} — ${t("paperTypeMismatchTag")}`;
        return {
          value: `mismatch:${paper.id}`,
          label,
          group: t("incompatiblePapersGroup"),
          tone: "amber" as const,
          aliases: [paper.subjectName, paper.examBody, paper.title].filter(Boolean) as string[],
        };
      }),
    ],
    [compatible, mismatched, papersT, subjects, t],
  );

  const link = () => {
    if (!paperId || paperId.startsWith("mismatch:") || locked || pending) return;
    startTransition(async () => {
      const result = await linkImportSectionPaperAction(section.id, paperId);
      onChanged("error" in result ? result.error : undefined);
    });
  };

  return (
    <article className={styles.sectionCard} data-testid={`import-section-${section.ordinal}`}>
      <header className={styles.sectionCardHead}>
        <div className={styles.sectionHeadMain}>
          <strong>{section.sourceTitle || section.sourceLabel || t(`sectionKinds.${section.kind}`)}</strong>
          <span className={styles.statusTag}>{t(`sectionKinds.${section.kind}`)}</span>
          <span className={styles.sectionMeta}>{t("sectionQuestionCount", { count: sectionItems.length })}</span>
          <span className={styles.sectionMeta} data-testid={`import-section-saved-${section.ordinal}`}>
            {t("sectionSavedFromImport", { count: savedFromSection })}
          </span>
          <span className={styles.statusTag} data-status={linked ? "ready" : "needs_review"} data-testid={`import-section-link-status-${section.ordinal}`}>
            {linked ? t("sectionLinkedShort") : t("sectionUnlinkedShort")}
          </span>
        </div>
      </header>
      {linked ? (
        <p className={styles.hint} data-testid={`import-section-paper-${section.ordinal}`}>
          {t("linkedTo", { label: linkedLabel })}
          {linked.questionCount != null ? ` · ${t("sectionPaperTotal", { count: linked.questionCount })}` : null}
          {" · "}
          <Link href={`${adminRoutes.examPapers}/${linked.id}`} className={styles.metaLink} data-testid={`import-view-paper-${section.ordinal}`}>
            {t(section.kind === "objective" ? "openObjectivePaper" : "openTheoryPaper")}
          </Link>
        </p>
      ) : (
        <dl className={styles.detectedList} data-testid={`import-section-detected-${section.ordinal}`}>
          <div><dt>{papersT("fields.subject")}</dt><dd>{detected.subject || t("notSet")}</dd></div>
          <div><dt>{papersT("fields.year")}</dt><dd>{detected.year || t("notSet")}</dd></div>
          <div><dt>{papersT("fields.paperType")}</dt><dd>{typeLabel}</dd></div>
          <div><dt>{t("examBody")}</dt><dd>{detected.examBody || t("notSet")}</dd></div>
          <div><dt>{papersT("fields.paperNumber")}</dt><dd>{detected.paperNumber || t("notSet")}</dd></div>
        </dl>
      )}
      {detected.sharedPrompts.length ? (
        <details className={styles.sectionSource} data-testid={`import-section-source-${section.ordinal}`}>
          <summary>{t("viewSourceSectionText")}</summary>
          <div className={styles.sectionSourceBody}>
            {detected.sharedPrompts.map((prompt, index) => (
              <p key={`${section.id}-shared-${index}`}>{prompt}</p>
            ))}
          </div>
        </details>
      ) : null}
      {locked ? (
        <p className={styles.hint}>{t("sectionLocked")}</p>
      ) : (
        <div className={styles.sectionActions} data-testid={`import-section-actions-${section.ordinal}`}>
          <div className={styles.sectionLink}>
            <span id={`import-paper-label-${section.ordinal}`} className="sr-only">{t("linkExistingPaper")}</span>
            <AdminSelect
              id={`import-link-select-${section.ordinal}`}
              labelId={`import-paper-label-${section.ordinal}`}
              value={paperId}
              onChange={(value) => {
                if (value.startsWith("mismatch:")) return;
                setPaperId(value);
              }}
              options={options}
              disabled={pending}
              search={{ label: t("searchPapersPlaceholder"), noMatches: t("noMatchingPapers"), searchFrom: 0 }}
            />
          </div>
          <button type="button" className={common.buttonSecondary} disabled={pending || !paperId || paperId.startsWith("mismatch:")} onClick={link} data-testid={`import-link-paper-${section.ordinal}`}>
            {t("attachPaper")}
          </button>
          <button
            type="button"
            className={common.buttonSecondary}
            aria-expanded={creating}
            disabled={pending}
            onClick={() => setCreating((open) => !open)}
            data-testid={`import-create-toggle-${section.ordinal}`}
          >
            {t("createPaper")}
          </button>
        </div>
      )}
      {creating && !locked ? (
        <CreatePaper
          section={section}
          subjects={subjects}
          pending={pending}
          startTransition={startTransition}
          onClose={() => setCreating(false)}
          onChanged={onChanged}
        />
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

function paperLabel(
  paper: ImportPaperOption,
  subjects: ImportSubjectOption[],
  papersT: ReturnType<typeof useTranslations<"admin.examPapers">>,
) {
  const subject = paper.subjectName || subjects.find((row) => row.id === paper.subjectId)?.name || null;
  const type = paperTypeName(papersT, paper.paperType, paper.paperType || "");
  const parts = [subject, paper.year, paper.examBody, type, paper.paperNumber ? `#${paper.paperNumber}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : paper.title;
}

function CreatePaper({
  section,
  subjects,
  pending,
  startTransition,
  onClose,
  onChanged,
}: {
  section: ImportSectionRecord;
  subjects: ImportSubjectOption[];
  pending: boolean;
  startTransition: (action: () => Promise<void>) => void;
  onClose: () => void;
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const papersT = useTranslations("admin.examPapers");
  const matchedSubject = subjects.find((subject) => subject.name.toLowerCase() === (section.detected.subject ?? "").toLowerCase());
  const [subjectId, setSubjectId] = useState(matchedSubject?.id ?? "");
  const [year, setYear] = useState(section.detected.year ?? "");
  const [paperNumber, setPaperNumber] = useState(section.detected.paperNumber ?? "");
  const [examBody, setExamBody] = useState(section.detected.examBody ?? "");
  const [submitting, setSubmitting] = useState(false);
  const busy = pending || submitting;
  const typeLabel = papersT(`types.${section.kind}`);

  return (
    <form
      className={styles.createPaper}
      data-testid={`import-create-paper-${section.ordinal}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !subjectId) return;
        setSubmitting(true);
        startTransition(async () => {
          try {
            const result = await createImportSectionPaperAction({ sectionId: section.id, subjectId, year, paperNumber, examBody });
            if ("error" in result) {
              onChanged(result.error);
              return;
            }
            onClose();
            onChanged(undefined);
          } finally {
            setSubmitting(false);
          }
        });
      }}
    >
      <p className={styles.hint}>{t("createPaperHint", { type: t(`sectionKinds.${section.kind}`) })}</p>
      <label>
        <span className={common.label}>{t("detectedSubject")}</span>
        <select
          className={common.input}
          required
          value={subjectId}
          onChange={(event) => setSubjectId(event.target.value)}
          data-testid={`import-create-subject-${section.ordinal}`}
        >
          <option value="">{t("chooseSubject")}</option>
          {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
        </select>
      </label>
      <label>
        <span className={common.label}>{t("detectedYear")}</span>
        <input
          className={common.input}
          required
          inputMode="numeric"
          value={year}
          onChange={(event) => setYear(event.target.value)}
          data-testid={`import-create-year-${section.ordinal}`}
        />
      </label>
      <label>
        <span className={common.label}>{t("detectedPaperType")}</span>
        <input className={common.input} value={typeLabel} readOnly />
      </label>
      <label>
        <span className={common.label}>{t("detectedPaperNumber")}</span>
        <input className={common.input} value={paperNumber} onChange={(event) => setPaperNumber(event.target.value)} />
      </label>
      <label>
        <span className={common.label}>{t("examBody")}</span>
        <input className={common.input} value={examBody} onChange={(event) => setExamBody(event.target.value)} />
      </label>
      <div className={styles.createPaperActions}>
        <button type="button" className={common.buttonSecondary} disabled={busy} onClick={onClose}>{t("createPaperCancel")}</button>
        <button type="submit" className={common.button} disabled={busy || !subjectId} data-testid={`import-create-submit-${section.ordinal}`}>
          {t("createAndLink")}
        </button>
      </div>
    </form>
  );
}
