/**
 * Examination period / candidate-category parsing for policy questions.
 * Undated or "current" without a concrete year cannot establish current rules.
 */

import type { TutorExamScope } from "./types.ts";

export function parseExamScopeFromQuestion(input: {
  question: string;
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
}): TutorExamScope & { unclearReason: "exam_period_unclear" | null } {
  const text = input.question.trim();
  const lower = text.toLocaleLowerCase("en");

  let qualification = input.curriculumCode.trim().toLowerCase() || "wassce";
  if (/\bbece\b/i.test(text)) qualification = "bece";
  else if (/\bwassce\b/i.test(text)) qualification = "wassce";
  else if (/\bgbce\b/i.test(text)) qualification = "gbce";
  else if (/\babce\b/i.test(text)) qualification = "abce";

  let candidateCategory: TutorExamScope["candidateCategory"] = null;
  if (/\b(private candidates?|pc)\b/i.test(text)) candidateCategory = "private";
  else if (/\b(school candidates?|sc)\b/i.test(text)) candidateCategory = "school";

  const years = [...text.matchAll(/\b(20[2-3]\d)\b/g)].map((match) => Number(match[1]));
  const examinationPeriod = years.length > 0 ? years[years.length - 1]! : null;

  const asksCurrent =
    /\bcurrent\b/i.test(lower) ||
    /\bthis year\b/i.test(lower) ||
    /\blatest\b/i.test(lower) ||
    /\bnow\b/i.test(lower);

  const unclearReason =
    examinationPeriod == null || (asksCurrent && years.length === 0) ? ("exam_period_unclear" as const) : null;

  return {
    countryCode: input.countryCode.trim().toUpperCase(),
    curriculumCode: input.curriculumCode.trim().toLowerCase(),
    qualification,
    examinationPeriod,
    candidateCategory,
    subjectId: input.subjectId,
    unclearReason,
  };
}

/**
 * Keep examination-period checks on article/body wording.
 * Drop common chrome where calendar years are publication or copyright dates only.
 */
export function articleBodyForPeriodCheck(text: string): string {
  return text
    .replace(/\bcopyright\b[^0-9]{0,24}20[2-3]\d\b/gi, " ")
    .replace(/(?:©|&copy;)\s*20[2-3]\d\b/gi, " ")
    .replace(/\b(?:posted|published|updated|last\s+modified|retrieved)\s*(?:on|:)?\s*[a-z]{3,9}\s+\d{1,2},?\s*20[2-3]\d\b/gi, " ")
    .replace(/\b20[2-3]\d\s*[-–]\s*20[2-3]\d\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Page text must affirm the requested sitting year — not a bare publication/footer year. */
export function pageSupportsExaminationPeriod(text: string, period: number): boolean {
  const hay = articleBodyForPeriodCheck(text).toLocaleLowerCase("en");
  const year = String(period);
  const patterns = [
    new RegExp(`\\bwassce\\s+${year}\\b`),
    new RegExp(`\\bbece\\s+${year}\\b`),
    new RegExp(`\\b${year}\\s+(wassce|bece|examination|exams?|sitting|school candidates|private candidates)\\b`),
    new RegExp(`\\b(examination|exams?|sitting|regulations?|registration)\\s+(for\\s+)?${year}\\b`),
    new RegExp(`\\bfor\\s+(?:the\\s+)?${year}\\s+(wassce|bece|examination|exams?|sitting|school candidates|private candidates)\\b`),
    new RegExp(`\\b(?:school|private)\\s+candidates?,?\\s*[-–,]?\\s*${year}\\b`),
    new RegExp(`\\b${year}\\s*[-–]\\s*(?:first|second)\\s+series\\b`),
    new RegExp(`\\b${year}\\s+pc\\b`),
    new RegExp(`\\b${year}\\s+sc\\b`),
  ];
  if (!patterns.some((pattern) => pattern.test(hay))) return false;
  // Explicit "not for YEAR" / "YEAR only" mismatches are handled by callers using wrong_period content.
  if (new RegExp(`\\bnot\\s+for\\s+${year}\\b`).test(hay) && !new RegExp(`\\b${year}\\s+school candidates\\b`).test(hay)) {
    return false;
  }
  return true;
}

export function pageHasBlockingNegation(text: string): boolean {
  return /\b(not\s+applicable|no longer|withdrawn|do not|does not|cancelled|superseded)\b/i.test(text);
}

export function buildEducationalSearchQuery(scope: TutorExamScope, question: string): string {
  const parts = [
    scope.countryCode,
    scope.qualification.toUpperCase(),
    scope.examinationPeriod ? String(scope.examinationPeriod) : "",
    scope.candidateCategory === "private" ? "private candidates" : scope.candidateCategory === "school" ? "school candidates" : "",
    question.replace(/\s+/g, " ").trim().slice(0, 90),
  ].filter(Boolean);
  return parts.join(" ").slice(0, 128);
}
