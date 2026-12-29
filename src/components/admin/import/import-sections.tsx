"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import { OptionalMark, RequiredLegend, RequiredMark } from "@/components/admin/content/required-mark";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import type { ImportBatchItemRecord, ImportPaperOption, ImportSectionRecord, ImportSubjectOption } from "@/lib/import/import-batch-supabase";
import { importDestinationMode, importSharesMixedPaper } from "@/lib/import/mixed-destination";
import {
  createImportMixedPaperAction,
  createImportSectionPaperAction,
  linkImportMixedPaperAction,
  linkImportSectionPaperAction,
  setImportDestinationModeAction,
} from "@/lib/import/theory-import-actions";
import type { ImportSaveError } from "@/lib/import/rpc-errors";
import { ImportSetupPanel } from "@/components/admin/import/import-setup-panel";
import { ImportGroupChecklist } from "@/components/admin/import/import-group-checklist";
import { recoverImportedInstructions } from "@/lib/import/exam-instructions";
import { theorySourceSectionLabel } from "@/lib/import/item-identity";
import { EXAM_PAPER_SESSIONS, parseExamPaperSession, type ExamPaperSession } from "@/lib/content/exam-paper-rules";

export function ImportSections({
  batchId,
  documentKind,
  destinationPreference,
  requestedSession = null,
  sections,
  items,
  papers,
  subjects,
  onChanged,
}: {
  batchId: string;
  documentKind: "objective" | "theory" | "mixed" | null;
  destinationPreference?: "mixed" | "split" | null;
  requestedSession?: ExamPaperSession | null;
  sections: ImportSectionRecord[];
  items: ImportBatchItemRecord[];
  papers: ImportPaperOption[];
  subjects: ImportSubjectOption[];
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const [pending, startTransition] = useTransition();
  if (!sections.length) return null;

  const mode = importDestinationMode({
    documentKind,
    preference: destinationPreference ?? null,
    sections: sections.map((section) => ({
      kind: section.kind,
      examPaperId: section.examPaperId,
      paperType: section.linkedPaper?.paperType ?? null,
    })),
  });
  const lockedSplit = sections.some((section) => {
    const sectionItems = items.filter((item) => item.sectionId === section.id);
    return sectionItems.some((item) => item.reviewState === "saved" || item.savedQuestionId);
  }) && !importSharesMixedPaper(
    sections.map((section) => ({ kind: section.kind, examPaperId: section.examPaperId })),
  );
  const canSwitchToMixed = documentKind === "mixed" && !lockedSplit;

  const setMode = (next: "mixed" | "split") => {
    if (pending || next === mode) return;
    if (next === "mixed" && lockedSplit) return;
    startTransition(async () => {
      const result = await setImportDestinationModeAction(batchId, next);
      onChanged("error" in result ? result.error : undefined);
    });
  };

  const theorySections = sections.filter((section) => section.kind === "theory");
  const setupSections = [...new Set(items.flatMap((item) => {
    const label = theorySourceSectionLabel(item);
    return label ? [label.replace(/^SECTION\s+/i, "")] : [];
  }))].map((label) => {
    const sectionItems = items.filter((item) => theorySourceSectionLabel(item) === `SECTION ${label}`);
    const source = sectionItems.find((item) => item.theory?.section)?.theory?.section ?? null;
    const stored = theorySections.flatMap((section) => section.detected.sectionPrompts ?? []).find((part) => part.label.replace(/^SECTION\s+/i, "") === label);
    const sectionPrompts = [
      ...(stored?.prompts ?? []),
      ...sectionItems.flatMap((item) => {
        const preamble = item.working.sectionPreamble?.trim();
        return preamble ? [preamble] : [];
      }),
    ];
    return {
      label,
      title: stored?.title ?? (source?.includes("—") ? source.split("—").slice(1).join("—").trim() : null),
      prompts: [...new Set(sectionPrompts)],
      questionNumbers: sectionItems.map((item) => item.sourceNumber).filter((value): value is number => value != null),
    };
  });
  const linked = sections.find((section) => section.examPaperId);
  const instructionText = recoverImportedInstructions(
    theorySections.map((section) => section.detected.instructions).find(Boolean) ?? null,
    theorySections.flatMap((section) => section.detected.sharedPrompts),
  );

  return (
    <section id="import-sections" className={styles.sectionList} aria-label={t("sectionsTitle")}>
      <ImportSetupPanel
        checklist={<ImportGroupChecklist key={items.filter(item => item.savedQuestionId).length} paperId={linked?.examPaperId ?? null} />}
        batchId={batchId}
        paperId={linked?.examPaperId ?? null}
        paperStatus={linked?.linkedPaper?.status ?? null}
        instructions={instructionText}
        durationMinutes={theorySections.find((section) => section.detected.durationMinutes)?.detected.durationMinutes ?? null}
        questionCount={items.filter((item) => item.itemKind === "theory").length || items.length}
        sections={setupSections}
        existingInstructions={linked?.linkedPaper?.instructions ?? null}
        existingStructure={Boolean(linked?.linkedPaper?.hasStructure)}
        existingDurationMinutes={linked?.linkedPaper?.durationMinutes ?? null}
        existingExpectedQuestionCount={linked?.linkedPaper?.expectedQuestionCount ?? null}
      />
      {documentKind === "mixed" ? (
        <div className={styles.destinationModeBar} data-testid="import-destination-mode">
          <p className={styles.hint}>{t("destinationModeHint")}</p>
          <div className={styles.destinationModeActions}>
            <button
              type="button"
              className={mode === "mixed" ? common.button : common.buttonSecondary}
              disabled={pending || !canSwitchToMixed}
              data-testid="import-destination-mixed"
              onClick={() => setMode("mixed")}
            >
              {t("useMixedPaper")}
            </button>
            <button
              type="button"
              className={mode === "split" ? common.button : common.buttonSecondary}
              disabled={pending}
              data-testid="import-destination-split"
              onClick={() => setMode("split")}
            >
              {t("useSeparatePapers")}
            </button>
          </div>
        </div>
      ) : null}
      {mode === "mixed" && documentKind === "mixed" ? (
        <MixedDestinationCard
          batchId={batchId}
          requestedSession={requestedSession}
          sections={sections}
          items={items}
          papers={papers}
          subjects={subjects}
          onChanged={onChanged}
        />
      ) : (
        sections.map((section) => (
          <SectionCard
            key={section.id}
            section={section}
            requestedSession={requestedSession}
            items={items}
            papers={papers}
            subjects={subjects}
            onChanged={onChanged}
          />
        ))
      )}
    </section>
  );
}

function MixedDestinationCard({
  batchId,
  requestedSession,
  sections,
  items,
  papers,
  subjects,
  onChanged,
}: {
  batchId: string;
  requestedSession: ExamPaperSession | null;
  sections: ImportSectionRecord[];
  items: ImportBatchItemRecord[];
  papers: ImportPaperOption[];
  subjects: ImportSubjectOption[];
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const papersT = useTranslations("admin.examPapers");
  const [paperId, setPaperId] = useState("");
  const [creating, setCreating] = useState(false);
  const [changing, setChanging] = useState(false);
  const [pending, startTransition] = useTransition();
  const shared = importSharesMixedPaper(sections.map((section) => ({ kind: section.kind, examPaperId: section.examPaperId })));
  const linked = sections.find((section) => section.examPaperId)?.linkedPaper ?? null;
  const locked = items.some((item) => item.reviewState === "saved" || item.savedQuestionId);
  const savedFromImport = items.filter((item) => item.reviewState === "saved" && item.savedQuestionId).length;
  const mixedPapers = papers.filter((paper) => paper.paperType === "mixed");
  const detected = sections.find((section) => section.kind === "objective")?.detected
    ?? sections.find((section) => section.kind === "theory")?.detected
    ?? {
      subject: null,
      year: null,
      paperNumber: null,
      examBody: null,
      paperType: null,
      durationMinutes: null,
      instructions: null,
      proposalConfident: false,
      sectionPrompts: [],
      marks: null,
      selectionRule: null,
      sharedPrompts: [] as string[],
    };
  const showLinkControls = (!shared || changing) && !locked;

  const options = useMemo(
    () => [
      { value: "", label: t("chooseMixedPaperPlaceholder") },
      ...mixedPapers.map((paper) => ({
        value: paper.id,
        label: paperLabel(paper, subjects, papersT),
        aliases: [paper.subjectName, paper.examBody, paper.year != null ? String(paper.year) : "", paper.title].filter(Boolean) as string[],
      })),
    ],
    [mixedPapers, papersT, subjects, t],
  );

  const link = () => {
    if (!paperId || locked || pending) return;
    startTransition(async () => {
      const result = await linkImportMixedPaperAction(batchId, paperId);
      if (!("error" in result)) setChanging(false);
      onChanged("error" in result ? result.error : undefined);
    });
  };

  const linkedLabel = linked
    ? [linked.subject, linked.year, linked.examBody, paperTypeName(papersT, linked.paperType, papersT("types.mixed")), linked.paperNumber ? `#${linked.paperNumber}` : null]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <article className={styles.sectionCard} data-testid="import-mixed-destination">
      <header className={styles.sectionCardHead}>
        <div className={styles.sectionHeadMain}>
          <strong>{linked?.title || t("mixedDestinationTitle")}</strong>
          <span className={styles.statusTag}>{papersT("types.mixed")}</span>
          <span className={styles.sectionMeta}>{t("sectionQuestionCount", { count: items.length })}</span>
          <span className={styles.sectionMeta} data-testid="import-mixed-saved">
            {t("sectionSavedFromImport", { count: savedFromImport })}
          </span>
          <span className={styles.statusTag} data-status={shared ? "ready" : "needs_review"} data-testid="import-mixed-link-status">
            {shared ? t("sectionLinkedShort") : t("sectionUnlinkedShort")}
          </span>
        </div>
      </header>
      {shared && linked ? (
        <div className={styles.linkedSummary} data-testid="import-mixed-paper">
          <p className={styles.hint}>
            {t("linkedTo", { label: linkedLabel })}
            {linked.questionCount != null ? ` · ${t("sectionPaperTotal", { count: linked.questionCount })}` : null}
          </p>
          <div className={styles.linkedActions}>
            <Link href={`${adminRoutes.examPapers}/${linked.id}`} className={styles.metaLink} data-testid="import-open-mixed-paper">
              {t("openPaper")}
            </Link>
            {locked ? (
              <p className={styles.hint}>{t("sectionLocked")}</p>
            ) : (
              <button
                type="button"
                className={common.buttonQuiet}
                disabled={pending}
                aria-expanded={changing}
                onClick={() => {
                  setChanging((open) => !open);
                  setCreating(false);
                }}
                data-testid="import-change-mixed-paper"
              >
                {t("changePaper")}
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className={styles.hint} data-testid="import-mixed-unlinked-hint">{t("mixedDestinationHint")}</p>
      )}
      {showLinkControls ? (
        <div className={styles.sectionActions} data-testid="import-mixed-actions">
          <div className={styles.sectionLink}>
            <span id="import-mixed-paper-label" className="sr-only">{t("linkExistingPaper")}</span>
            <AdminSelect
              id="import-mixed-link-select"
              labelId="import-mixed-paper-label"
              value={paperId}
              onChange={setPaperId}
              options={options}
              disabled={pending}
              search={{ label: t("searchPapersPlaceholder"), noMatches: t("noMatchingPapers"), searchFrom: 0 }}
            />
          </div>
          <button type="button" className={common.buttonSecondary} disabled={pending || !paperId} onClick={link} data-testid="import-link-mixed-paper">
            {t("attachMixedPaper")}
          </button>
          <button
            type="button"
            className={common.buttonSecondary}
            aria-expanded={creating}
            disabled={pending}
            onClick={() => setCreating((open) => !open)}
            data-testid="import-create-mixed-toggle"
          >
            {t("createMixedPaper")}
          </button>
        </div>
      ) : null}
      {creating && showLinkControls ? (
        <CreateMixedPaper
          batchId={batchId}
          requestedSession={requestedSession}
          subjects={subjects}
          detected={detected}
          detectedItemCount={items.length}
          pending={pending}
          startTransition={startTransition}
          onClose={() => setCreating(false)}
          onChanged={(error) => {
            if (!error) setChanging(false);
            onChanged(error);
          }}
        />
      ) : null}
    </article>
  );
}

function sectionHeading(section: ImportSectionRecord, items: ImportBatchItemRecord[]) {
  const labels = [...new Set(items.map((item) => item.theory?.section).filter((value): value is string => Boolean(value)))];
  if (labels.length > 1) return labels.map((label) => label.replace(/^SECTION\s+/i, "Section ")).join(" · ");
  return section.sourceTitle || section.sourceLabel || "";
}

function SectionCard({
  section,
  requestedSession,
  items,
  papers,
  subjects,
  onChanged,
}: {
  section: ImportSectionRecord;
  requestedSession: ExamPaperSession | null;
  items: ImportBatchItemRecord[];
  papers: ImportPaperOption[];
  subjects: ImportSubjectOption[];
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const papersT = useTranslations("admin.examPapers");
  const [paperId, setPaperId] = useState(section.examPaperId ?? "");
  const [creating, setCreating] = useState(false);
  const [changing, setChanging] = useState(false);
  const [pending, startTransition] = useTransition();
  const sectionItems = items.filter((item) => item.sectionId === section.id);
  const savedFromSection = sectionItems.filter((item) => item.reviewState === "saved" && item.savedQuestionId).length;
  const locked = sectionItems.some((item) => item.reviewState === "saved" || item.savedQuestionId);
  const compatible = papers.filter((paper) => paper.paperType === section.kind || paper.paperType === "mixed");
  const mismatched = papers.filter((paper) => paper.paperType && paper.paperType !== section.kind && paper.paperType !== "mixed");
  const detected = section.detected;
  const linked = section.linkedPaper;
  const isLinked = Boolean(linked?.id || section.examPaperId);
  const showLinkControls = (!isLinked || changing) && !locked;
  const typeLabel = papersT(`types.${section.kind}`);
  const linkedType = linked ? paperTypeName(papersT, linked.paperType, typeLabel) : typeLabel;
  const linkedLabel = linked
    ? [linked.subject, linked.year, linked.examBody, linkedType, linked.paperNumber ? `#${linked.paperNumber}` : null]
        .filter(Boolean)
        .join(" · ")
    : "";

  const similarPapers = useMemo(() => {
    const year = detected.year ? Number(detected.year) : null;
    const subjectName = (detected.subject ?? "").trim().toLowerCase();
    return compatible.filter((paper) => {
      const yearMatch = year == null || paper.year === year;
      const subjectMatch =
        !subjectName ||
        (paper.subjectName ?? "").trim().toLowerCase() === subjectName ||
        subjects.find((row) => row.id === paper.subjectId)?.name.toLowerCase() === subjectName;
      const sessionMatch = !requestedSession || !paper.session || paper.session === requestedSession;
      return yearMatch && subjectMatch && sessionMatch;
    });
  }, [compatible, detected.subject, detected.year, requestedSession, subjects]);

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
      if (!("error" in result)) setChanging(false);
      onChanged("error" in result ? result.error : undefined);
    });
  };

  return (
    <article className={styles.sectionCard} data-testid={`import-section-${section.ordinal}`}>
      <header className={styles.sectionCardHead}>
        <div className={styles.sectionHeadMain}>
          <strong>{sectionHeading(section, sectionItems)}</strong>
          <span className={styles.statusTag}>{t(`sectionKinds.${section.kind}`)}</span>
          <span className={styles.sectionMeta}>{t("sectionQuestionCount", { count: sectionItems.length })}</span>
          <span className={styles.sectionMeta} data-testid={`import-section-saved-${section.ordinal}`}>
            {t("sectionSavedFromImport", { count: savedFromSection })}
          </span>
          <span className={styles.statusTag} data-status={isLinked ? "ready" : "needs_review"} data-testid={`import-section-link-status-${section.ordinal}`}>
            {isLinked ? t("sectionLinkedShort") : t("sectionUnlinkedShort")}
          </span>
        </div>
      </header>
      {isLinked && linked ? (
        <div className={styles.linkedSummary} data-testid={`import-section-paper-${section.ordinal}`}>
          <p className={styles.hint}>
            {t("linkedTo", { label: linkedLabel })}
            {linked.questionCount != null ? ` · ${t("sectionPaperTotal", { count: linked.questionCount })}` : null}
          </p>
          <div className={styles.linkedActions}>
            <Link href={`${adminRoutes.examPapers}/${linked.id}`} className={styles.metaLink} data-testid={`import-view-paper-${section.ordinal}`}>
              {t(section.kind === "objective" ? "openObjectivePaper" : "openTheoryPaper")}
            </Link>
            {locked ? (
              <p className={styles.hint}>{t("sectionLocked")}</p>
            ) : (
              <button
                type="button"
                className={common.buttonQuiet}
                disabled={pending}
                aria-expanded={changing}
                onClick={() => {
                  setChanging((open) => !open);
                  setCreating(false);
                }}
                data-testid={`import-change-paper-${section.ordinal}`}
              >
                {t("changePaper")}
              </button>
            )}
          </div>
        </div>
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
      {showLinkControls ? (
        <div className={styles.sectionActions} data-testid={`import-section-actions-${section.ordinal}`}>
          {similarPapers.length && !isLinked ? (
            <p className={styles.hint} data-testid={`import-section-similar-${section.ordinal}`}>
              {t("similarPapersHint", { count: similarPapers.length })}
            </p>
          ) : null}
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
          {changing ? (
            <button type="button" className={common.buttonQuiet} disabled={pending} onClick={() => setChanging(false)}>
              {t("createPaperCancel")}
            </button>
          ) : null}
        </div>
      ) : null}
      {creating && showLinkControls ? (
        <CreatePaper
          section={section}
          requestedSession={requestedSession}
          subjects={subjects}
          similarCount={similarPapers.length}
          detectedItemCount={sectionItems.length}
          pending={pending}
          startTransition={startTransition}
          onClose={() => setCreating(false)}
          onChanged={(error) => {
            if (!error) setChanging(false);
            onChanged(error);
          }}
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
  const parts = [
    subject,
    paper.year,
    paper.examBody,
    type,
    paper.paperNumber ? `#${paper.paperNumber}` : null,
    paper.session ? papersT(`sessions.${paper.session as "may_june"}` as "sessions.may_june") : null,
    paper.status ? papersT(`statuses.${paper.status as "draft"}` as "statuses.draft") : null,
    paper.questionCount != null ? papersT("questionCount", { count: paper.questionCount }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : paper.title;
}

function subjectOptions(subjects: ImportSubjectOption[], chooseLabel: string) {
  return [
    { value: "", label: chooseLabel },
    ...subjects.map((subject) => ({ value: subject.id, label: subject.name, aliases: [subject.name] })),
  ];
}

function SessionSelect({
  id,
  value,
  onChange,
  testId,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  testId: string;
}) {
  const papersT = useTranslations("admin.examPapers");
  return (
    <label>
      <span className={common.label}>{papersT("fields.session")}<RequiredMark /></span>
      <select id={id} className={common.input} required value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId}>
        <option value="">{papersT("placeholders.sessionRequired")}</option>
        {EXAM_PAPER_SESSIONS.map((session) => (
          <option key={session} value={session}>
            {papersT(`sessions.${session}`)}
          </option>
        ))}
      </select>
      {value === "custom" ? <span className={styles.hint}>{papersT("sessionCustomHint")}</span> : null}
    </label>
  );
}

function CreatePaper({
  section,
  requestedSession,
  subjects,
  similarCount,
  detectedItemCount,
  pending,
  startTransition,
  onClose,
  onChanged,
}: {
  section: ImportSectionRecord;
  requestedSession: ExamPaperSession | null;
  subjects: ImportSubjectOption[];
  similarCount: number;
  detectedItemCount: number;
  pending: boolean;
  startTransition: (action: () => Promise<void>) => void;
  onClose: () => void;
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const papersT = useTranslations("admin.examPapers");
  const matchedSubject = subjects.find(
    (subject) => subject.name.toLowerCase() === (section.detected.subject ?? section.linkedPaper?.subject ?? "").trim().toLowerCase(),
  );
  const [subjectId, setSubjectId] = useState(matchedSubject?.id ?? "");
  const [year, setYear] = useState(section.detected.year ?? "");
  const [paperSession, setPaperSession] = useState<string>(
    parseExamPaperSession(section.linkedPaper?.session) ?? requestedSession ?? "",
  );
  const [paperNumber, setPaperNumber] = useState(section.detected.paperNumber ?? "");
  const [examBody, setExamBody] = useState(section.detected.examBody ?? "");
  const [expectedCount, setExpectedCount] = useState(detectedItemCount ? String(detectedItemCount) : "");
  const [forceCreate, setForceCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const busy = pending || submitting;
  const typeLabel = papersT(`types.${section.kind}`);
  const needsConfirm = similarCount > 0 && !forceCreate;

  return (
    <form
      className={styles.createPaper}
      data-testid={`import-create-paper-${section.ordinal}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !subjectId || !paperSession || needsConfirm) return;
        setSubmitting(true);
        startTransition(async () => {
          try {
            const result = await createImportSectionPaperAction({
              sectionId: section.id,
              subjectId,
              year,
              paperNumber,
              examBody,
              expectedQuestionCount: expectedCount,
              session: paperSession,
              acknowledgePossible: forceCreate,
            });
            if ("error" in result) {
              if (result.error === "possiblePaperMatch") {
                setForceCreate(false);
              }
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
      <RequiredLegend />
      {similarCount > 0 ? (
        <div className={styles.notice} data-testid={`import-create-similar-${section.ordinal}`}>
          <p>{t("similarPapersBeforeCreate", { count: similarCount })}</p>
          <label>
            <input type="checkbox" checked={forceCreate} onChange={(event) => setForceCreate(event.target.checked)} />{" "}
            {t("createSeparatePaperAnyway")}
          </label>
        </div>
      ) : null}
      <div>
        <span className={common.label} id={`import-create-subject-label-${section.ordinal}`}>{t("detectedSubject")}<RequiredMark /></span>
        <AdminSelect
          id={`import-create-subject-${section.ordinal}`}
          labelId={`import-create-subject-label-${section.ordinal}`}
          value={subjectId}
          onChange={setSubjectId}
          options={subjectOptions(subjects, t("chooseSubject"))}
          disabled={busy}
          search={{ label: papersT("searchSubjects"), noMatches: t("noMatchingSubjects"), searchFrom: 0 }}
        />
      </div>
      <label>
        <span className={common.label}>{t("detectedYear")}<RequiredMark /></span>
        <input
          className={common.input}
          required
          inputMode="numeric"
          value={year}
          onChange={(event) => setYear(event.target.value)}
          data-testid={`import-create-year-${section.ordinal}`}
        />
      </label>
      <SessionSelect
        id={`import-create-session-${section.ordinal}`}
        value={paperSession}
        onChange={setPaperSession}
        testId={`import-create-session-${section.ordinal}`}
      />
      <label>
        <span className={common.label}>{t("detectedPaperType")}</span>
        <input className={common.input} value={typeLabel} readOnly />
      </label>
      <label>
        <span className={common.label}>{t("detectedPaperNumber")}<OptionalMark /></span>
        <input className={common.input} value={paperNumber} onChange={(event) => setPaperNumber(event.target.value)} />
      </label>
      <label>
        <span className={common.label}>{t("examBody")}<OptionalMark /></span>
        <input className={common.input} value={examBody} onChange={(event) => setExamBody(event.target.value)} />
      </label>
      <label>
        <span className={common.label}>{papersT("fields.expectedQuestionCount")}<OptionalMark /></span>
        <input
          className={common.input}
          inputMode="numeric"
          min={1}
          max={500}
          value={expectedCount}
          onChange={(event) => setExpectedCount(event.target.value)}
          data-testid={`import-create-expected-${section.ordinal}`}
        />
        <span className={styles.hint}>
          {t("confirmDetectedQuestionCount", {
            count: detectedItemCount || "—",
          })}
        </span>
      </label>
      <div className={styles.createPaperActions}>
        <button type="button" className={common.buttonSecondary} disabled={busy} onClick={onClose}>{t("createPaperCancel")}</button>
        <button
          type="submit"
          className={common.button}
          disabled={busy || !subjectId || !paperSession || needsConfirm}
          data-testid={`import-create-submit-${section.ordinal}`}
        >
          {t("createAndLink")}
        </button>
      </div>
    </form>
  );
}

function CreateMixedPaper({
  batchId,
  requestedSession,
  subjects,
  detected,
  detectedItemCount,
  pending,
  startTransition,
  onClose,
  onChanged,
}: {
  batchId: string;
  requestedSession: ExamPaperSession | null;
  subjects: ImportSubjectOption[];
  detected: ImportSectionRecord["detected"];
  detectedItemCount: number;
  pending: boolean;
  startTransition: (action: () => Promise<void>) => void;
  onClose: () => void;
  onChanged: (error?: ImportSaveError) => void;
}) {
  const t = useTranslations("admin.import");
  const papersT = useTranslations("admin.examPapers");
  const matchedSubject = subjects.find((subject) => subject.name.toLowerCase() === (detected.subject ?? "").trim().toLowerCase());
  const [subjectId, setSubjectId] = useState(matchedSubject?.id ?? "");
  const [year, setYear] = useState(detected.year ?? "");
  const [paperSession, setPaperSession] = useState<string>(requestedSession ?? "");
  const [paperNumber, setPaperNumber] = useState(detected.paperNumber ?? "");
  const [examBody, setExamBody] = useState(detected.examBody ?? "");
  const [expectedCount, setExpectedCount] = useState(detectedItemCount ? String(detectedItemCount) : "");
  const [submitting, setSubmitting] = useState(false);
  const [forceCreate, setForceCreate] = useState(false);
  const [possibleMatches, setPossibleMatches] = useState<
    Array<{ id: string; title: string; status: string; session: string | null; paperNumber: string; questionCount: number }>
  >([]);
  const busy = pending || submitting;
  const needsConfirm = possibleMatches.length > 0 && !forceCreate;

  return (
    <form
      className={styles.createPaper}
      data-testid="import-create-mixed-paper"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !subjectId || !paperSession || needsConfirm) return;
        setSubmitting(true);
        startTransition(async () => {
          try {
            const result = await createImportMixedPaperAction({
              batchId,
              subjectId,
              year,
              paperNumber,
              examBody,
              expectedQuestionCount: expectedCount,
              session: paperSession,
              acknowledgePossible: forceCreate,
            });
            if ("error" in result) {
              if (result.error === "possiblePaperMatch" && result.possibleMatches?.length) {
                setPossibleMatches(result.possibleMatches);
                setForceCreate(false);
              }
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
      <p className={styles.hint}>{t("createMixedPaperHint")}</p>
      <RequiredLegend />
      {possibleMatches.length ? (
        <div className={styles.notice} data-testid="import-create-mixed-possible">
          <p>{t("similarPapersBeforeCreate", { count: possibleMatches.length })}</p>
          <ul data-testid="import-possible-paper-matches">
            {possibleMatches.map((match) => (
              <li key={match.id}>
                {match.title} · {match.status} · {match.questionCount} · {match.id}
              </li>
            ))}
          </ul>
          <label>
            <input type="checkbox" checked={forceCreate} onChange={(event) => setForceCreate(event.target.checked)} />{" "}
            {t("createSeparatePaperAnyway")}
          </label>
        </div>
      ) : null}
      <div>
        <span className={common.label} id="import-create-mixed-subject-label">{t("detectedSubject")}<RequiredMark /></span>
        <AdminSelect
          id="import-create-mixed-subject"
          labelId="import-create-mixed-subject-label"
          value={subjectId}
          onChange={setSubjectId}
          options={subjectOptions(subjects, t("chooseSubject"))}
          disabled={busy}
          search={{ label: papersT("searchSubjects"), noMatches: t("noMatchingSubjects"), searchFrom: 0 }}
        />
      </div>
      <label>
        <span className={common.label}>{t("detectedYear")}<RequiredMark /></span>
        <input className={common.input} required inputMode="numeric" value={year} onChange={(event) => setYear(event.target.value)} />
      </label>
      <SessionSelect id="import-create-mixed-session" value={paperSession} onChange={setPaperSession} testId="import-create-mixed-session" />
      <label>
        <span className={common.label}>{t("detectedPaperType")}</span>
        <input className={common.input} value={papersT("types.mixed")} readOnly />
      </label>
      <label>
        <span className={common.label}>{t("detectedPaperNumber")}<OptionalMark /></span>
        <input className={common.input} value={paperNumber} onChange={(event) => setPaperNumber(event.target.value)} />
      </label>
      <label>
        <span className={common.label}>{t("examBody")}<OptionalMark /></span>
        <input className={common.input} value={examBody} onChange={(event) => setExamBody(event.target.value)} />
      </label>
      <label>
        <span className={common.label}>{papersT("fields.expectedQuestionCount")}<OptionalMark /></span>
        <input
          className={common.input}
          inputMode="numeric"
          min={1}
          max={500}
          value={expectedCount}
          onChange={(event) => setExpectedCount(event.target.value)}
        />
      </label>
      <div className={styles.createPaperActions}>
        <button type="button" className={common.buttonSecondary} disabled={busy} onClick={onClose}>{t("createPaperCancel")}</button>
        <button type="submit" className={common.button} disabled={busy || !subjectId || !paperSession || needsConfirm} data-testid="import-create-mixed-submit">
          {t("createAndLink")}
        </button>
      </div>
    </form>
  );
}
