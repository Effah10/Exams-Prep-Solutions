"use client";

import { ArrowRight, BookOpen, Info, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";

import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { Select } from "@/components/ui/select";
import { studentRoutes } from "@/lib/constants/routes";
import { askStudentTutorAction, type StudentTutorActionResult } from "@/lib/student/tutor-actions";
import type { TutorAnswerResult } from "@/lib/tutor/answer/types";
import { formatCitationPagesLabel } from "@/lib/tutor/external/citation-format";
import type { TutorExternalCitation } from "@/lib/tutor/external/types";
import type { StudentTutorBlock } from "@/lib/tutor/student/access";
import styles from "./student-tutor.module.css";

export type StudentTutorSubject = { id: string; name: string; slug: string };

/** Sentinel for Stage C1 auto-detect. Not a database subject id. */
export const STUDENT_TUTOR_AUTO_SUBJECT = "auto";

export type StudentTutorScopeCodes = {
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
};

export type StudentTutorPreview = {
  delayMs?: number;
  outcome: "answer" | "missing" | "limit" | "failure" | "uncertain";
};

type Access =
  | { ok: true; scope: StudentTutorScopeCodes }
  | { ok: false; reason: StudentTutorBlock };

const ERRORS = [
  "pilot_off",
  "not_included",
  "inactive",
  "not_entitled",
  "scope_unconfigured",
  "country_unavailable",
  "forbidden",
  "not_configured",
  "invalid_scope",
  "empty_question",
  "question_too_long",
  "insufficient_evidence",
  "in_progress",
  "unknown_outcome",
  "busy",
  "conflict",
  "limit",
  "timeout",
  "rate_limited",
  "insufficient_balance",
  "authentication",
  "unavailable",
  "invalid_output",
  "provider_error",
] as const;

function knownError(code: string): (typeof ERRORS)[number] {
  return ERRORS.includes(code as (typeof ERRORS)[number]) ? (code as (typeof ERRORS)[number]) : "unavailable";
}

export function StudentTutorScreen({
  access,
  subjects,
  preview,
  initialQuestion = "",
}: {
  access: Access;
  subjects: StudentTutorSubject[];
  preview?: StudentTutorPreview;
  /** Optional prefill (for example deep-link / automation). */
  initialQuestion?: string;
}) {
  const t = useTranslations("student.tutor");
  const tNav = useTranslations("student.nav");
  const [subjectId, setSubjectId] = useState(STUDENT_TUTOR_AUTO_SUBJECT);
  const [question, setQuestion] = useState(initialQuestion);
  const [result, setResult] = useState<TutorAnswerResult | null>(null);
  const [error, setError] = useState<(typeof ERRORS)[number] | null>(null);
  const [pending, startTransition] = useTransition();
  const operation = useRef({ key: "", id: "" });

  const countries = {
    GH: t("countries.GH"),
    NG: t("countries.NG"),
    SL: t("countries.SL"),
    LR: t("countries.LR"),
    GM: t("countries.GM"),
  } as const;
  const curricula = { wassce: t("curricula.wassce"), bece: t("curricula.bece") } as const;
  const levels = { shs: t("levels.shs"), jhs: t("levels.jhs") } as const;
  const languages = { en: t("languages.en"), fr: t("languages.fr"), it: t("languages.it") } as const;
  const scopeLine = access.ok
    ? [
        countries[access.scope.countryCode as keyof typeof countries] ?? access.scope.countryCode,
        curricula[access.scope.curriculumCode as keyof typeof curricula] ?? access.scope.curriculumCode,
        levels[access.scope.levelCode as keyof typeof levels] ?? access.scope.levelCode,
        languages[access.scope.languageCode as keyof typeof languages] ?? access.scope.languageCode,
      ].join(" · ")
    : "";

  function operationId(nextSubject = subjectId, nextQuestion = question) {
    const key = `${nextSubject}\n${nextQuestion}`;
    if (operation.current.key !== key) operation.current = { key, id: crypto.randomUUID() };
    return operation.current.id;
  }

  function submitAsk(nextSubject: string, nextQuestion: string) {
    if (!access.ok || pending) return;
    const currentOperation = operationId(nextSubject, nextQuestion);
    setError(null);
    setResult(null);
    startTransition(async () => {
      const response = preview
        ? await previewResult(preview, nextQuestion, {
            answer: t("previewAnswer"),
            title: t("previewSource"),
            excerpt: t("previewExcerpt"),
          })
        : await askStudentTutorAction({
            subjectId: nextSubject,
            question: nextQuestion,
            operationId: currentOperation,
          });
      if (response.status === "error") {
        setError(knownError(response.code));
        return;
      }
      setResult(response.result);
      // Sync the control after a successful auto resolution so Change can return to Auto detect.
      // The answer card always reads subject from result.resolvedSubject, never from this dropdown.
      if (
        nextSubject === STUDENT_TUTOR_AUTO_SUBJECT &&
        response.result.resolvedSubject?.id &&
        response.result.insufficientReason !== "subject_ambiguous" &&
        response.result.insufficientReason !== "subject_mixed" &&
        response.result.insufficientReason !== "subject_unsupported"
      ) {
        setSubjectId(response.result.resolvedSubject.id);
      }
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitAsk(subjectId, question);
  }

  function onChangeSubject() {
    setSubjectId(STUDENT_TUTOR_AUTO_SUBJECT);
    setResult(null);
    setError(null);
  }

  function onPickCandidate(id: string) {
    // Pass the chosen id directly into submit (do not wait for React state).
    setSubjectId(id);
    submitAsk(id, question);
  }

  return (
    <div className={styles.page}>
      <StudentBreadcrumb items={[{ label: t("crumbRoot"), href: studentRoutes.dashboard }, { label: tNav("aiSupport") }]} />
      <header className={styles.hero}>
        <div className={styles.copy}>
          <h1 className={styles.heading}>
            <Sparkles className={styles.spark} aria-hidden="true" size={28} />
            {t("title")}
            <span className={styles.badge}>{t("badge")}</span>
          </h1>
          <p className={styles.lede}>{t("lede")}</p>
        </div>
        {access.ok ? <BookArt /> : null}
      </header>

      {access.ok ? (
        <form className={styles.card} method="post" onSubmit={onSubmit} aria-busy={pending}>
          <h2 className={styles.cardTitle}>{t("promptTitle")}</h2>
          <div className={styles.controls}>
            <label className="sr-only" htmlFor="student-tutor-subject">
              {t("subject")}
            </label>
            <div className={styles.subject}>
              <Select
                id="student-tutor-subject"
                value={subjectId}
                disabled={pending || subjects.length === 0}
                onChange={(event) => {
                  // Clearing the answer prevents the dropdown from relabelling a prior response.
                  setSubjectId(event.target.value);
                  setResult(null);
                  setError(null);
                }}
              >
                <option value={STUDENT_TUTOR_AUTO_SUBJECT}>{t("autoDetect")}</option>
                {subjects.length === 0 ? <option value="">{t("emptySubjects")}</option> : null}
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </Select>
            </div>
            <p className={styles.scope}>{scopeLine}</p>
          </div>
          <label className="sr-only" htmlFor="student-tutor-question">
            {t("question")}
          </label>
          <textarea
            id="student-tutor-question"
            className={styles.question}
            value={question}
            maxLength={500}
            placeholder={t("questionPlaceholder")}
            disabled={pending}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <div className={styles.actions}>
            <button className={styles.ask} type="submit" disabled={pending || subjects.length === 0 || question.trim().length === 0}>
              {pending ? t("asking") : t("ask")}
              <ArrowRight aria-hidden="true" size={18} />
            </button>
          </div>
        </form>
      ) : (
        <section className={styles.closed} role="status">
          <span className={styles.closedIcon} aria-hidden="true">
            <Sparkles size={20} />
          </span>
          <h2 className={styles.closedTitle}>
            {access.reason === "pilot_off" || access.reason === "not_included"
              ? t("soonTitle")
              : access.reason === "not_entitled"
                ? t("planTitle")
                : t("closedTitle")}
          </h2>
          <p className={styles.closedBody}>{t(`blocked.${access.reason}`)}</p>
          <div className={styles.closedActions}>
            {access.reason === "not_entitled" ? (
              <a className={styles.plans} href={studentRoutes.plans}>
                {t("plansLink")}
              </a>
            ) : null}
            <a className={styles.back} href={studentRoutes.dashboard}>
              {t("backToDashboard")}
            </a>
          </div>
        </section>
      )}

      <p className="sr-only" aria-live="polite">
        {pending ? t("asking") : ""}
      </p>
      {error ? (
        <p className={styles.alert} role="alert">
          {t(`errors.${error}`)}
        </p>
      ) : null}
      {result ? (
        <Answer result={result} onChangeSubject={onChangeSubject} onPickCandidate={onPickCandidate} pending={pending} />
      ) : null}
    </div>
  );
}

function AnswerOriginInfo({ message }: { message: string }) {
  const t = useTranslations("student.tutor");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div ref={wrapRef} className={styles.infoWrap}>
      <button
        type="button"
        className={styles.infoButton}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t("infoAria")}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onButtonKeyDown}
      >
        <Info aria-hidden="true" size={15} strokeWidth={2.25} />
      </button>
      {open ? (
        <p id={panelId} role="region" aria-label={t("infoAria")} className={styles.infoPanel}>
          {message}
        </p>
      ) : null}
    </div>
  );
}

const INSUFFICIENT_REASONS = [
  "no_approved_match",
  "syllabus_only",
  "model_insufficient",
  "exam_policy_unavailable",
  "out_of_subject",
  "insufficient_passage_support",
  "exam_period_unclear",
  "external_search_unavailable",
  "external_budget_exhausted",
  "external_no_official_evidence",
  "external_wrong_period",
  "external_conflict",
  "subject_ambiguous",
  "subject_mixed",
  "subject_unsupported",
] as const;

function insufficientTitleKey(
  reason: string | null,
): "noMatchTitle" | "policyUnavailableTitle" | "periodUnclearTitle" | "officialCheckTitle" | "subjectClarifyTitle" {
  if (reason === "exam_period_unclear") return "periodUnclearTitle";
  if (reason === "subject_ambiguous" || reason === "subject_mixed" || reason === "subject_unsupported") {
    return "subjectClarifyTitle";
  }
  if (
    reason === "exam_policy_unavailable" ||
    reason === "external_search_unavailable" ||
    reason === "external_budget_exhausted" ||
    reason === "external_no_official_evidence" ||
    reason === "external_wrong_period" ||
    reason === "external_conflict"
  ) {
    return reason === "exam_policy_unavailable" || reason === "external_search_unavailable" || reason === "external_budget_exhausted"
      ? "officialCheckTitle"
      : "policyUnavailableTitle";
  }
  return "noMatchTitle";
}

function Answer({
  result,
  onChangeSubject,
  onPickCandidate,
  pending,
}: {
  result: TutorAnswerResult;
  onChangeSubject: () => void;
  onPickCandidate: (subjectId: string) => void;
  pending: boolean;
}) {
  const t = useTranslations("student.tutor");
  const reason = result.insufficientReason;
  const reasonText =
    reason && (INSUFFICIENT_REASONS as readonly string[]).includes(reason)
      ? t(`insufficient.${reason as (typeof INSUFFICIENT_REASONS)[number]}`)
      : null;
  const infoMessage =
    result.answerMode === "source_supported"
      ? t("infoSourceSupported")
      : result.answerMode === "verified_external"
        ? t("infoVerifiedExternal")
        : t("infoSupplementary");
  const candidates = result.subjectCandidates ?? [];
  const needsSubjectPick =
    reason === "subject_ambiguous" || reason === "subject_mixed" || reason === "subject_unsupported";

  if (!result.answer) {
    return (
      <section className={styles.noticeCard} role="status">
        <h2 className={styles.closedTitle}>{t(insufficientTitleKey(reason))}</h2>
        <p className={styles.closedBody}>{reasonText ?? t("insufficient.no_approved_match")}</p>
        {needsSubjectPick && candidates.length > 0 ? (
          <div className={styles.subjectChoices} role="group" aria-label={t("subjectChoicesLabel")}>
            {candidates.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                className={styles.subjectChoice}
                disabled={pending}
                onClick={() => onPickCandidate(candidate.id)}
              >
                {candidate.name}
              </button>
            ))}
          </div>
        ) : null}
      </section>
    );
  }
  return (
    <section className={styles.answer} aria-busy="false" aria-labelledby="student-tutor-answer-title">
      <div className={styles.answerHead}>
        <Sparkles className={styles.spark} aria-hidden="true" size={18} />
        <h2 id="student-tutor-answer-title" className={styles.answerTitle}>
          {t("answerTitle")}
        </h2>
        <span className={styles.generated}>{t("aiBadge")}</span>
        <AnswerOriginInfo key={result.answerMode} message={infoMessage} />
      </div>
      {result.resolvedSubject ? (
        <p className={styles.resolvedSubject}>
          <span>
            {t("resolvedSubject", { subject: result.resolvedSubject.name })}
          </span>
          <button type="button" className={styles.changeSubject} onClick={onChangeSubject} disabled={pending}>
            {t("changeSubject")}
          </button>
        </p>
      ) : null}
      {result.answer ? <p className={styles.body}>{result.answer}</p> : null}
      {result.supplementaryAnswer ? (
        <div className={styles.noticeCard}>
          <p className={styles.status}>{t("supplementarySection")}</p>
          <p className={styles.body}>{result.supplementaryAnswer}</p>
        </div>
      ) : null}
      {result.contentConflictSuspected ? <p className={styles.status}>{t("conflictReview")}</p> : null}
      {reasonText ? <p className={styles.status}>{reasonText}</p> : null}
      {result.citations.length > 0 ? (
        <div className={styles.sources}>
          <h3 className={styles.sourcesTitle}>
            <BookOpen aria-hidden="true" size={16} />
            {t("sources")}
          </h3>
          {result.citations.map((citation) => (
            <details key={citation.sectionId} className={styles.passage}>
              <summary>
                <span className={styles.sourceCopy}>
                  <span className={styles.sourceName}>{citation.documentTitle}</span>
                  <span className={styles.sourceMeta}>
                    {t(`kinds.${citation.resourceKind}`)}
                    {" · "}
                    {citation.pageStart && citation.pageEnd
                      ? citation.pageStart === citation.pageEnd
                        ? t("page", { page: citation.pageStart })
                        : t("pages", { start: citation.pageStart, end: citation.pageEnd })
                      : t("noPage")}
                  </span>
                </span>
                <span className={styles.view}>{t("viewPassage")}</span>
              </summary>
              <p className={styles.excerpt}>{citation.excerpt}</p>
            </details>
          ))}
        </div>
      ) : null}
      {result.externalCitations.length > 0 ? (
        <div className={styles.sources}>
          <h3 className={styles.sourcesTitle}>
            <BookOpen aria-hidden="true" size={16} />
            {t("officialSources")}
          </h3>
          {result.externalCitations.map((citation) => (
            <ExternalCitationCard key={citation.url} citation={citation} viewLabel={t("viewPassage")} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ExternalCitationCard({ citation, viewLabel }: { citation: TutorExternalCitation; viewLabel: string }) {
  const pagesLabel = formatCitationPagesLabel(citation.pages);
  const preview = (citation.preview || citation.excerpt || "").trim();
  const passages =
    citation.passages && citation.passages.length > 0
      ? citation.passages
      : [{ page: citation.pages?.[0] ?? null, text: citation.excerpt }];
  const showSeparated = passages.length > 1 || (passages[0]?.page != null && Boolean(citation.scopeLabel));

  return (
    <details className={styles.passage}>
      <summary>
        <span className={styles.sourceCopy}>
          <a
            className={styles.sourceName}
            href={citation.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
          >
            {citation.title}
          </a>
          <span className={styles.sourceMeta}>
            {citation.host}
            {pagesLabel ? ` · ${pagesLabel}` : ""}
          </span>
          {citation.scopeLabel ? <span className={styles.sourceScope}>{citation.scopeLabel}</span> : null}
          {preview ? <span className={styles.sourcePreview}>{preview}</span> : null}
        </span>
        <span className={styles.view}>{viewLabel}</span>
      </summary>
      {showSeparated ? (
        <div className={styles.excerptStack}>
          {citation.scopeLabel ? <p className={styles.sourceScope}>{citation.scopeLabel}</p> : null}
          {passages.map((passage, index) => (
            <div key={`${citation.url}-${passage.page ?? "x"}-${index}`} className={styles.excerptBlock}>
              {passage.page != null ? <p className={styles.sourceMeta}>{formatCitationPagesLabel([passage.page])}</p> : null}
              <p className={styles.excerpt}>{passage.text}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className={styles.excerpt}>{preview || citation.excerpt}</p>
      )}
      <p className={styles.sourceMeta}>
        <a href={citation.url} target="_blank" rel="noopener noreferrer">
          {citation.url}
        </a>
      </p>
    </details>
  );
}

function BookArt() {
  return (
    <svg className={styles.art} viewBox="0 0 180 120" aria-hidden="true">
      <path d="M18 78c22-18 38-18 62-4 20-16 46-16 78 2" fill="none" stroke="#219653" strokeWidth="3" />
      <path d="M28 86c18-8 34-8 52 2v22c-18-10-34-10-52-2V86z" fill="#e8f6ef" stroke="#219653" />
      <path d="M80 88c18-10 36-10 58-2v22c-22-8-40-8-58 2V88z" fill="#fff8e8" stroke="#e0b322" />
      <path d="M40 96h28M40 102h22M92 98h32M92 104h24" stroke="#5b6b82" strokeWidth="2" />
      <path d="M132 34c8 10 8 18 0 28 10-2 18-8 22-18-8 0-16-2-22-10z" fill="#219653" />
      <path d="M146 24c6 8 6 14 0 22 8-1 14-6 16-13-6 0-12-2-16-9z" fill="#3dba72" />
    </svg>
  );
}

async function previewResult(
  preview: StudentTutorPreview,
  question: string,
  copy: { answer: string; title: string; excerpt: string },
): Promise<StudentTutorActionResult> {
  await new Promise((resolve) => setTimeout(resolve, preview.delayMs ?? 700));
  if (question.trim().length === 0) return { status: "error", code: "empty_question", operationId: null };
  if (preview.outcome === "missing") {
    return {
      status: "ok",
      operationId: "preview",
      result: {
        status: "insufficient_evidence",
        answerMode: "insufficient_evidence",
        answer: null,
        answerVerified: false,
        citations: [],
        externalCitations: [],
        syllabusContext: [],
        supplementaryAnswer: null,
        insufficientReason: "no_approved_match",
        contentConflictSuspected: false,
        providerCalled: false,
        limitations: [],
      },
    };
  }
  if (preview.outcome === "limit") return { status: "error", code: "limit", operationId: "preview" };
  if (preview.outcome === "failure") return { status: "error", code: "provider_error", operationId: "preview" };
  if (preview.outcome === "uncertain") return { status: "error", code: "unknown_outcome", operationId: "preview" };
  return {
    status: "ok",
    operationId: "preview",
    result: {
      status: "answered",
      answerMode: "source_supported",
      answer: copy.answer,
      answerVerified: false,
      citations: [
        {
          versionId: "preview-version",
          sectionId: "preview-section",
          documentTitle: copy.title,
          provenanceLabel: "Layout fixture",
          resourceKind: "teaching_explanation",
          sectionLabel: "Preview",
          pageStart: 2,
          pageEnd: 3,
          countryCode: "GH",
          curriculumCode: "wassce",
          subjectId: "22222222-2222-4222-8222-222222222222",
          levelCode: "shs",
          languageCode: "en",
          versionNumber: 1,
          excerpt: copy.excerpt,
        },
      ],
      externalCitations: [],
      syllabusContext: [],
      supplementaryAnswer: null,
      insufficientReason: null,
      contentConflictSuspected: false,
      providerCalled: false,
      limitations: [],
    },
  };
}
