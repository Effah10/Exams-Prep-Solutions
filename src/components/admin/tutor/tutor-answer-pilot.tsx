"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import content from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/tutor/tutor-answer.module.css";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { askTutorPilotAction } from "@/lib/admin/tutor-answer-actions";
import { COUNTRIES } from "@/lib/constants/countries";
import { displayCountryName } from "@/i18n/display";
import { TUTOR_CURRICULUM_OPTIONS, TUTOR_LANGUAGE_OPTIONS, TUTOR_LEVEL_OPTIONS } from "@/lib/tutor/knowledge/scope-options";
import type { TutorAnswerCitation, TutorAnswerErrorCode, TutorAnswerResult } from "@/lib/tutor/answer/types";

type SubjectOption = { id: string; name: string };

type Props = {
  subjects: SubjectOption[];
  configured: boolean;
  /** Visual fixture only. Ask does not call the server or the provider. */
  fixture?: boolean;
  initialResult?: TutorAnswerResult | null;
  initialError?: TutorAnswerErrorCode | null;
};

const UNCERTAIN = new Set<TutorAnswerErrorCode>(["timeout", "unknown_outcome", "unavailable", "in_progress", "busy"]);

function pageLabel(citation: TutorAnswerCitation, noPage: string, one: string, many: string) {
  if (citation.pageStart == null) return noPage;
  if (citation.pageEnd == null || citation.pageEnd === citation.pageStart) return one;
  return many;
}

function paragraphs(answer: string) {
  return answer
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function bannerClass(code: TutorAnswerErrorCode) {
  if (code === "limit") return content.bannerWarn;
  if (code === "unknown_outcome" || code === "timeout") return content.bannerInfo;
  if (
    code === "provider_error" ||
    code === "rate_limited" ||
    code === "insufficient_balance" ||
    code === "authentication" ||
    code === "unavailable" ||
    code === "invalid_output"
  ) {
    return content.bannerError;
  }
  return content.bannerWarn;
}

export function TutorAnswerPilot({ subjects, configured, fixture = false, initialResult = null, initialError = null }: Props) {
  const t = useTranslations("admin.tutorAnswer");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  const [fixturePending, setFixturePending] = useState(false);
  const [countryCode, setCountryCode] = useState("GH");
  const [curriculumCode, setCurriculumCode] = useState("wassce");
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? "");
  const [levelCode, setLevelCode] = useState("shs");
  const [languageCode, setLanguageCode] = useState("en");
  const [question, setQuestion] = useState(fixture && initialResult ? "How do plants make food using light?" : "");
  const [error, setError] = useState<TutorAnswerErrorCode | null>(initialError);
  const [result, setResult] = useState<TutorAnswerResult | null>(initialResult);
  const [operationId, setOperationId] = useState<string | null>(null);
  const generation = useRef(0);
  const busy = pending || fixturePending;

  function clearStale() {
    generation.current += 1;
    setFixturePending(false);
    setOperationId(null);
    setResult(null);
    setError(null);
  }

  const subjectOptions: AdminSelectOption[] = subjects.map((subject) => ({ value: subject.id, label: subject.name }));
  const countryOptions: AdminSelectOption[] = COUNTRIES.map((country) => ({
    value: country.code,
    label: displayCountryName(country.code, locale),
  }));
  const curriculumOptions: AdminSelectOption[] = TUTOR_CURRICULUM_OPTIONS.map((item) => ({
    value: item.value,
    label: t(item.labelKey),
  }));
  const levelOptions: AdminSelectOption[] = TUTOR_LEVEL_OPTIONS.map((item) => ({
    value: item.value,
    label: t(item.labelKey),
  }));
  const languageOptions: AdminSelectOption[] = TUTOR_LANGUAGE_OPTIONS.map((item) => ({
    value: item.value,
    label: t(item.labelKey),
  }));

  function ask() {
    if (busy) return;
    const ticket = generation.current;
    const id = operationId ?? crypto.randomUUID();
    setOperationId(id);
    setError(null);
    setResult(null);
    if (fixture) {
      setFixturePending(true);
      window.setTimeout(() => {
        setFixturePending(false);
        if (ticket !== generation.current) return;
        setResult(initialResult);
        setError(initialError);
      }, 700);
      return;
    }
    startTransition(async () => {
      const response = await askTutorPilotAction({
        countryCode,
        curriculumCode,
        subjectId,
        levelCode,
        languageCode,
        question,
        operationId: id,
      });
      if (ticket !== generation.current) return;
      if (response.status === "error") {
        setError(response.code);
        setOperationId(UNCERTAIN.has(response.code) ? (response.operationId ?? id) : null);
        return;
      }
      setOperationId(null);
      setResult(response.result);
    });
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lede}>{t("lede")}</p>
      </header>

      {!configured && !fixture ? (
        <p className={`${content.banner} ${content.bannerWarn}`} role="status">
          {t("errors.not_configured")}
        </p>
      ) : null}

      <section className={styles.panel} aria-labelledby="tutor-answer-scope">
        <h2 id="tutor-answer-scope" className={styles.label}>
          {t("scope")}
        </h2>
        <div className={styles.scopeGrid}>
          <div className={styles.field}>
            <span className={styles.label} id="tutor-answer-subject-label">
              {t("subject")}
            </span>
            <AdminSelect
              id="tutor-answer-subject"
              labelId="tutor-answer-subject-label"
              value={subjectId}
              options={subjectOptions}
              onChange={(value) => {
                setSubjectId(value);
                clearStale();
              }}
              disabled={busy || subjectOptions.length === 0}
              allValue={null}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.label} id="tutor-answer-curriculum-label">
              {t("curriculum")}
            </span>
            <AdminSelect
              id="tutor-answer-curriculum"
              labelId="tutor-answer-curriculum-label"
              value={curriculumCode}
              options={curriculumOptions}
              onChange={(value) => {
                setCurriculumCode(value);
                clearStale();
              }}
              disabled={busy}
              allValue={null}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.label} id="tutor-answer-country-label">
              {t("country")}
            </span>
            <AdminSelect
              id="tutor-answer-country"
              labelId="tutor-answer-country-label"
              value={countryCode}
              options={countryOptions}
              onChange={(value) => {
                setCountryCode(value);
                clearStale();
              }}
              disabled={busy}
              allValue={null}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.label} id="tutor-answer-level-label">
              {t("level")}
            </span>
            <AdminSelect
              id="tutor-answer-level"
              labelId="tutor-answer-level-label"
              value={levelCode}
              options={levelOptions}
              onChange={(value) => {
                setLevelCode(value);
                clearStale();
              }}
              disabled={busy}
              allValue={null}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.label} id="tutor-answer-language-label">
              {t("language")}
            </span>
            <AdminSelect
              id="tutor-answer-language"
              labelId="tutor-answer-language-label"
              value={languageCode}
              options={languageOptions}
              onChange={(value) => {
                setLanguageCode(value);
                clearStale();
              }}
              disabled={busy}
              allValue={null}
            />
          </div>
        </div>
        <div className={styles.question}>
          <label className={styles.label} htmlFor="tutor-answer-question">
            {t("question")}
          </label>
          <Textarea
            id="tutor-answer-question"
            value={question}
            onChange={(event) => {
              setQuestion(event.target.value);
              clearStale();
            }}
            disabled={busy}
            rows={4}
            maxLength={500}
          />
        </div>
        <div className={styles.actions}>
          <Button
            variant="brand"
            pending={busy}
            pendingLabel={t("asking")}
            disabled={busy || (!fixture && !configured) || !subjectId || !question.trim()}
            onClick={ask}
          >
            {t("ask")}
          </Button>
          {busy ? (
            <p className={styles.status} role="status">
              {t("asking")}
            </p>
          ) : null}
        </div>
        {error ? (
          <p className={`${content.banner} ${bannerClass(error)}`} role="alert">
            {t(`errors.${error}`)}
          </p>
        ) : null}
      </section>

      {result ? (
        <section className={styles.answerCard} aria-live="polite">
          <h2 className={styles.cardTitle}>{t("answerTitle")}</h2>
          {result.status === "answered" && result.answer ? (
            <div className={styles.answer}>
              {paragraphs(result.answer).map((paragraph, index) => (
                <p key={`${index}-${paragraph.slice(0, 24)}`} className={styles.paragraph}>
                  {paragraph}
                </p>
              ))}
              {result.supplementaryAnswer ? (
                <div>
                  <p className={styles.paragraph}>{result.supplementaryAnswer}</p>
                  <p className={styles.notice}>{t("supplementaryNotice")}</p>
                </div>
              ) : null}
            </div>
          ) : (
            <p className={styles.paragraph} role="status">
              {result.insufficientReason === "syllabus_only" ||
              result.insufficientReason === "model_insufficient" ||
              result.insufficientReason === "exam_policy_unavailable" ||
              result.insufficientReason === "out_of_subject" ||
              result.insufficientReason === "insufficient_passage_support"
                ? t(`insufficient.${result.insufficientReason}`)
                : t("insufficient.no_approved_match")}
            </p>
          )}
          {result.status === "answered" ? (
            <p className={styles.notice}>
              {result.answerMode === "supplementary_explanation" ? t("supplementaryNotice") : t("notVerified")}
            </p>
          ) : null}
          {result.citations.length > 0 ? (
            <div>
              <h3 className={styles.cardTitle}>{t("sources")}</h3>
              <ul className={styles.sources}>
                {result.citations.map((citation) => (
                  <li key={citation.sectionId} className={styles.source}>
                    <p className={styles.sourceTitle}>{citation.documentTitle}</p>
                    <p className={styles.sourceMeta}>
                      {citation.sectionLabel}
                      {" · "}
                      {pageLabel(
                        citation,
                        t("noPage"),
                        t("page", { page: citation.pageStart ?? 0 }),
                        t("pages", { start: citation.pageStart ?? 0, end: citation.pageEnd ?? 0 }),
                      )}
                    </p>
                    <details className={styles.passage}>
                      <summary>{t("showPassage")}</summary>
                      <p className={styles.excerpt}>{citation.excerpt}</p>
                    </details>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
