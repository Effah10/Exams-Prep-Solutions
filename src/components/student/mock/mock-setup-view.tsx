"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { startMockAction } from "@/lib/student/mock/actions";
import { mockAttemptHref } from "@/lib/student/mock/links";
import {
  mockCountChoices,
  mockPoolsForSubject,
  parseMockDurationInput,
  recommendedMockMinutes,
  type MockCatalogue,
  type MockDifficulty,
  type MockFeedbackMode,
  type MockQuestionType,
  type MockSubject,
  type MockTimingMode,
} from "@/lib/student/mock/types";
import { studentRoutes } from "@/lib/constants/routes";
import styles from "./mock.module.css";

const DIFFICULTIES = ["mixed", "easy", "standard", "challenging"] as const;

export function MockSetupView({
  result,
}: {
  result: { status: "ok"; data: MockCatalogue } | { status: "unavailable" | "error" };
}) {
  const t = useTranslations("student.mock");
  const params = useSearchParams();
  if (result.status !== "ok") {
    return (
      <div className={styles.page}>
        <header className={styles.head}>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </header>
        <section className={styles.state} role={result.status === "error" ? "alert" : undefined}>
          <h2>{t(result.status === "error" ? "errorTitle" : "unavailableTitle")}</h2>
          <p>{t(result.status === "error" ? "errorBody" : "unavailableBody")}</p>
        </section>
      </div>
    );
  }
  return <MockSetupForm catalogue={result.data} initialSubject={params.get("subject") ?? ""} />;
}

function firstViableSubject(catalogue: MockCatalogue, slug: string, questionType: MockQuestionType): MockSubject | undefined {
  const bySlug = catalogue.subjects.find((s) => s.slug === slug);
  if (bySlug && mockPoolsForSubject(bySlug, questionType).mixed > 0) return bySlug;
  return catalogue.subjects.find((s) => mockPoolsForSubject(s, questionType).mixed > 0) ?? catalogue.subjects[0];
}

function firstAvailableDifficulty(pools: ReturnType<typeof mockPoolsForSubject>, current: MockDifficulty): MockDifficulty {
  if ((pools[current] ?? 0) > 0) return current;
  return DIFFICULTIES.find((key) => (pools[key] ?? 0) > 0) ?? "mixed";
}

function MockSetupForm({ catalogue, initialSubject }: { catalogue: MockCatalogue; initialSubject: string }) {
  const t = useTranslations("student.mock");
  const router = useRouter();
  const [questionType, setQuestionType] = useState<MockQuestionType>("objective");
  const first = firstViableSubject(catalogue, initialSubject, questionType);
  const [subjectId, setSubjectId] = useState(first?.id ?? "");
  const [difficulty, setDifficulty] = useState<MockDifficulty>("mixed");
  const [count, setCount] = useState(10);
  const [feedback, setFeedback] = useState<MockFeedbackMode>("instant");
  const [timingMode, setTimingMode] = useState<MockTimingMode>("recommended");
  const [customDurationRaw, setCustomDurationRaw] = useState("30");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const subject = catalogue.subjects.find((s) => s.id === subjectId);
  const pools = subject ? mockPoolsForSubject(subject, questionType) : null;
  const effectiveDifficulty = pools ? firstAvailableDifficulty(pools, difficulty) : difficulty;
  const averageMarks = pools?.averageMarks ?? null;
  const available = pools?.[effectiveDifficulty] ?? 0;
  const countOptions = mockCountChoices(available, catalogue.maximumQuestionCount);
  const selectedCount = countOptions.includes(count) ? count : (countOptions.at(-1) ?? 0);

  const recommendedMinutes = recommendedMockMinutes({
    questionType,
    questionCount: selectedCount,
    averageMarks,
    minutesPerQuestion: catalogue.objectiveMinutesPerQuestion,
    minutesPerMark: catalogue.theoryMinutesPerMark,
    min: catalogue.minimumDurationMinutes,
    max: catalogue.maximumDurationMinutes,
  });

  const customParsed =
    timingMode === "custom"
      ? parseMockDurationInput(customDurationRaw, catalogue.minimumDurationMinutes, catalogue.maximumDurationMinutes)
      : { ok: true as const, minutes: recommendedMinutes };

  const effectiveFeedback: MockFeedbackMode = questionType === "theory" ? "end" : feedback;

  const setSubject = (id: string) => {
    setSubjectId(id);
    setDifficulty("mixed");
    setCount(10);
    const next = catalogue.subjects.find((s) => s.id === id);
    window.history.pushState(null, "", next ? `${studentRoutes.mock}?subject=${encodeURIComponent(next.slug)}` : studentRoutes.mock);
  };

  const onQuestionType = (next: MockQuestionType) => {
    setQuestionType(next);
    const viable = firstViableSubject(catalogue, subject?.slug ?? initialSubject, next);
    if (viable) setSubjectId(viable.id);
    setDifficulty("mixed");
    setCount(10);
    if (next === "theory") setFeedback("end");
  };

  const summaryTiming =
    timingMode === "untimed"
      ? t("summaryUntimed")
      : timingMode === "custom" && customParsed.ok
        ? t("summaryMinutes", { minutes: customParsed.minutes })
        : t("summaryMinutes", { minutes: recommendedMinutes });

  const summaryFeedback =
    effectiveFeedback === "instant" ? t("summaryFeedbackInstant") : t("summaryFeedbackEnd");

  const summary =
    selectedCount > 0
      ? t("setupSummary", {
          count: selectedCount,
          timing: summaryTiming,
          feedback: summaryFeedback,
        })
      : "";

  const startDisabled =
    selectedCount < 1 ||
    (timingMode === "custom" && !customParsed.ok) ||
    !subject ||
    (pools?.[effectiveDifficulty] ?? 0) === 0;

  const start = () =>
    startTransition(async () => {
      setError("");
      if (!subject || selectedCount < 1) {
        setError(t("errors.pool"));
        return;
      }
      if (timingMode === "custom" && !customParsed.ok) return;
      const durationMinutes = timingMode === "custom" && customParsed.ok ? customParsed.minutes : null;
      const result = await startMockAction({
        subjectId,
        questionCount: selectedCount,
        difficulty: effectiveDifficulty,
        feedbackMode: effectiveFeedback,
        questionType,
        timingMode,
        durationMinutes,
        clientRequestId: crypto.randomUUID(),
      });
      if (result.status === "ok") router.push(result.href);
      else if (result.status === "insufficient")
        setError(t("errors.insufficient", { count: result.availableCount }));
      else setError(t("errors.start"));
    });

  if (!catalogue.entitled) {
    return (
      <div className={styles.page}>
        <header className={styles.head}>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </header>
        <section className={styles.state}>
          <h2>{t("accessTitle")}</h2>
          <p>{t("accessBody")}</p>
          <Button href={studentRoutes.plans}>{t("viewPlans")}</Button>
        </section>
      </div>
    );
  }

  if (!first) {
    return (
      <div className={styles.page}>
        <header className={styles.head}>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </header>
        <section className={styles.state}>
          <h2>{t("emptyTitle")}</h2>
          <p>{t("emptyBody")}</p>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>{t("title")}</h1>
        <p>{t("description")}</p>
      </header>
      {subject?.resumeAttemptId ? (
        <section className={`${styles.panel} ${styles.resume}`}>
          <div>
            <h2>{t("resumeTitle")}</h2>
            <p className={styles.help}>{t("resumeBody", { subject: subject.name })}</p>
          </div>
          <Button href={mockAttemptHref(subject.resumeAttemptId)}>{t("resume")}</Button>
        </section>
      ) : null}
      <section className={styles.panel}>
        <div className={styles.form}>
          <div className={styles.grid}>
            <label className={styles.field}>
              <span>{t("subject")}</span>
              <Select value={subjectId} onChange={(e) => setSubject(e.target.value)}>
                {catalogue.subjects.map((s) => {
                  const typePools = mockPoolsForSubject(s, questionType);
                  return (
                    <option key={s.id} value={s.id} disabled={typePools.mixed === 0}>
                      {s.name}
                    </option>
                  );
                })}
              </Select>
            </label>
            <label className={styles.field}>
              <span>{t("questionType")}</span>
              <Select value={questionType} onChange={(e) => onQuestionType(e.target.value as MockQuestionType)}>
                <option value="objective">{t("questionTypeOptions.objective")}</option>
                <option value="theory">{t("questionTypeOptions.theory")}</option>
              </Select>
            </label>
            <label className={styles.field}>
              <span>{t("difficulty")}</span>
              <Select
                value={effectiveDifficulty}
                onChange={(e) => {
                  setDifficulty(e.target.value as MockDifficulty);
                  setCount(10);
                }}
              >
                {DIFFICULTIES.map((key) => {
                  const poolCount = subject ? mockPoolsForSubject(subject, questionType)[key] : 0;
                  const disabled = poolCount === 0;
                  const label = disabled
                    ? `${t(`difficultyOptions.${key}`)} — ${t("notAvailableYet")}`
                    : t(`difficultyOptions.${key}`);
                  return (
                    <option key={key} value={key} disabled={disabled}>
                      {label}
                    </option>
                  );
                })}
              </Select>
            </label>
            <label className={styles.field}>
              <span>{t("questionCount")}</span>
              <Select value={String(selectedCount)} onChange={(e) => setCount(Number(e.target.value))}>
                {countOptions.length ? (
                  countOptions.map((n) => (
                    <option key={n} value={n}>
                      {t("questionCountOption", { count: n })}
                    </option>
                  ))
                ) : (
                  <option value="0">{t("noneAvailable")}</option>
                )}
              </Select>
            </label>
            {questionType === "objective" ? (
              <label className={styles.field}>
                <span>{t("feedback")}</span>
                <Select value={feedback} onChange={(e) => setFeedback(e.target.value as MockFeedbackMode)}>
                  <option value="instant">{t("feedbackOptions.afterEach")}</option>
                  <option value="end">{t("feedbackOptions.afterSubmission")}</option>
                </Select>
                <small>{t(feedback === "instant" ? "instantHelp" : "endHelp")}</small>
              </label>
            ) : (
              <div className={styles.field}>
                <span>{t("feedback")}</span>
                <p className={styles.help}>{t("feedbackOptions.afterSubmission")}</p>
                <small>{t("endHelp")}</small>
              </div>
            )}
            <label className={styles.field}>
              <span>{t("timing")}</span>
              <Select value={timingMode} onChange={(e) => setTimingMode(e.target.value as MockTimingMode)}>
                <option value="recommended">{t("timingOptions.recommended")}</option>
                <option value="custom">{t("timingOptions.custom")}</option>
                <option value="untimed">{t("timingOptions.untimed")}</option>
              </Select>
            </label>
            {timingMode === "recommended" ? (
              <div className={styles.field}>
                <span>{t("recommendedDuration")}</span>
                <p className={styles.summary}>{t("recommendedDurationValue", { minutes: recommendedMinutes })}</p>
                <small>{t("recommendedDurationHelp")}</small>
              </div>
            ) : null}
            {timingMode === "custom" ? (
              <label className={styles.field}>
                <span>{t("duration")}</span>
                <input
                  className={styles.duration}
                  type="number"
                  inputMode="numeric"
                  min={catalogue.minimumDurationMinutes}
                  max={catalogue.maximumDurationMinutes}
                  value={customDurationRaw}
                  onChange={(e) => setCustomDurationRaw(e.target.value)}
                />
                <small>{t("durationHelp", { min: catalogue.minimumDurationMinutes, max: catalogue.maximumDurationMinutes })}</small>
                {!customParsed.ok && customDurationRaw.trim() !== "" ? (
                  <p className={styles.error} role="alert">
                    {t("durationError", {
                      min: catalogue.minimumDurationMinutes,
                      max: catalogue.maximumDurationMinutes,
                    })}
                  </p>
                ) : null}
              </label>
            ) : null}
          </div>
          {summary ? <p className={styles.summary}>{summary}</p> : null}
          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}
          <div className={styles.actions}>
            <Button onClick={start} pending={pending} pendingLabel={t("starting")} disabled={startDisabled}>
              {t("start")}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
