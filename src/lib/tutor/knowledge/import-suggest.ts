import { titleFromFilename } from "./desk-state.ts";
import type { TutorResourceKind } from "./limits.ts";

export type TutorImportSubjectHint =
  | { status: "mapped"; label: string; matchKeys: string[] }
  | { status: "unsupported"; label: string; reason: "outside_pilot" | "ambiguous" }
  | { status: "missing"; label: null };

export type TutorImportKindHint = {
  kind: TutorResourceKind | null;
  confidence: "high" | "low";
  note: string | null;
};

export type TutorImportSuggestion = {
  title: string;
  subject: TutorImportSubjectHint;
  countryCode: "GH" | "";
  curriculumCode: "wassce" | "";
  levelCode: "shs" | "shs1" | "shs2" | "shs3" | "";
  languageCode: "en" | "";
  resourceKind: TutorImportKindHint;
  /** True when a human must confirm before treating suggestions as final. */
  needsConfirmation: true;
};

const SUBJECT_PATTERNS: { label: string; matchKeys: string[]; patterns: RegExp[]; status: "mapped" | "unsupported"; reason?: "outside_pilot" }[] = [
  { label: "Core Mathematics", matchKeys: ["core mathematics", "mathematics", "maths"], patterns: [/\beps\s+core\s+mathematics\b/i, /\bcore\s+mathematics\b/i, /\blm[-_\s]?maths?\b/i, /(?<!additional\s)\bmathematics\b/i], status: "mapped" },
  { label: "Additional Mathematics", matchKeys: ["additional mathematics", "add maths", "add-maths"], patterns: [/\badd(?:itional)?[-_\s]?math(?:ematics|s)?\b/i, /\badditional\s+mathematics\b/i], status: "mapped" },
  { label: "English Language", matchKeys: ["english language", "english"], patterns: [/\benglish(?:[-_\s]?language)?\b/i], status: "mapped" },
  { label: "Integrated Science", matchKeys: ["integrated science"], patterns: [/\bintegrated[-_\s]?science\b/i], status: "mapped" },
  { label: "Social Studies", matchKeys: ["social studies"], patterns: [/\bsocial[-_\s]?studies\b/i], status: "mapped" },
  { label: "General Science", matchKeys: ["general science"], patterns: [/\bgeneral[-_\s]?science\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Biology", matchKeys: ["biology"], patterns: [/\bbiology\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Chemistry", matchKeys: ["chemistry"], patterns: [/\bchemistry\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Physics", matchKeys: ["physics"], patterns: [/\bphysics\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Economics", matchKeys: ["economics"], patterns: [/\beconomics\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Geography", matchKeys: ["geography"], patterns: [/\bgeography\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "History", matchKeys: ["history"], patterns: [/\bhistory\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Religious Studies", matchKeys: ["religious studies", "crs", "irs"], patterns: [/\breligious\s+studies\b/i, /\bcrs\b/i, /\birs\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Government", matchKeys: ["government"], patterns: [/\bgovernment\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Computing", matchKeys: ["computing"], patterns: [/\bcomputing\b/i], status: "unsupported", reason: "outside_pilot" },
  { label: "Art and Design", matchKeys: ["art and design"], patterns: [/\bart[-_\s]?and[-_\s]?design\b/i], status: "unsupported", reason: "outside_pilot" },
];

function haystack(filename: string, extractionSample = "") {
  // Underscores are word characters in JS regexes, so normalize separators before matching.
  return `${filename}\n${extractionSample}`.replace(/\u0000/g, " ").replace(/[_-]+/g, " ");
}

function suggestSubject(text: string): TutorImportSubjectHint {
  const hits = SUBJECT_PATTERNS.filter((entry) => entry.patterns.some((pattern) => pattern.test(text)));
  if (hits.length === 0) return { status: "missing", label: null };
  // Prefer Additional Mathematics over the broader Core Mathematics patterns when both match.
  const additional = hits.find((hit) => hit.label === "Additional Mathematics");
  if (additional) {
    return additional.status === "unsupported"
      ? { status: "unsupported", label: additional.label, reason: additional.reason ?? "outside_pilot" }
      : { status: "mapped", label: additional.label, matchKeys: additional.matchKeys };
  }
  if (hits.length > 1) {
    const labels = [...new Set(hits.map((hit) => hit.label))];
    if (labels.length > 1) return { status: "unsupported", label: labels.join(" / "), reason: "ambiguous" };
  }
  const [first] = hits;
  if (first.status === "unsupported") {
    return { status: "unsupported", label: first.label, reason: first.reason ?? "outside_pilot" };
  }
  return { status: "mapped", label: first.label, matchKeys: first.matchKeys };
}

function suggestKind(text: string): TutorImportKindHint {
  if (/\bmarking\s+scheme\b|\bmark\s+scheme\b|\brubric\b/i.test(text)) {
    return { kind: "marking_scheme", confidence: "high", note: "Filename or text suggests a marking scheme. Confirm before approving." };
  }
  if (/\banswer\s+key\b|\bsuggested\s+answers?\b|\bmarking\s+key\b/i.test(text)) {
    return { kind: "answer_key", confidence: "high", note: "Filename or text suggests an answer key, not a teaching explanation." };
  }
  if (/\bexercises?\b|\bpractice\s+questions?\b|\bworksheet\b/i.test(text)) {
    return { kind: "exercise", confidence: "low", note: "Filename or text may be exercises. Confirm the material type." };
  }
  if (/\bsyllabus\b|\bcurriculum\b|\blearning\s+indicator|\bcontent\s+standard/i.test(text)) {
    return { kind: "syllabus_objective", confidence: "high", note: "Filename or text suggests syllabus objectives." };
  }
  if (/\bteaching\s+pack\b|\bteaching\s+note|\bteacher\s+orientation|\bworked\s+example/i.test(text)) {
    return { kind: "teaching_explanation", confidence: "high", note: "Filename or text suggests a teaching explanation." };
  }
  if (/\blversion\b|\btversion\b|\btv\b|\blv\b/i.test(text)) {
    return { kind: "teaching_explanation", confidence: "low", note: "Learning-material naming often means teaching notes. Confirm before approving." };
  }
  return { kind: null, confidence: "low", note: "Material type could not be inferred. Choose one before approval." };
}

function suggestLevel(text: string): TutorImportSuggestion["levelCode"] {
  if (/\b(?:y(?:ear)?|form|shs)[-_\s]?1\b|\bSHS\s*1\b/i.test(text)) return "shs1";
  if (/\b(?:y(?:ear)?|form|shs)[-_\s]?2\b|\bSHS\s*2\b/i.test(text)) return "shs2";
  if (/\b(?:y(?:ear)?|form|shs)[-_\s]?3\b|\bSHS\s*3\b/i.test(text)) return "shs3";
  if (/\bshs\b|\bsecondary\b|\bwassce\b/i.test(text)) return "shs";
  return "";
}

/** Filename and optional extraction sample only. Never treat the result as authoritative without confirmation. */
export function suggestTutorImportMetadata(filename: string, extractionSample = ""): TutorImportSuggestion {
  const text = haystack(filename, extractionSample.slice(0, 4000));
  return {
    title: titleFromFilename(filename),
    subject: suggestSubject(text),
    countryCode: /\bghana\b|\bwassce\b|\bnacca\b|\beps\b/i.test(text) ? "GH" : "",
    curriculumCode: /\bwassce\b|\bnacca\b|\beps\b/i.test(text) ? "wassce" : "",
    levelCode: suggestLevel(text),
    languageCode: "en",
    resourceKind: suggestKind(text),
    needsConfirmation: true,
  };
}

/** Resolve a suggested subject label against the admin subject list. Unmapped labels stay empty. */
export function matchTutorImportSubjectId(
  hint: TutorImportSubjectHint,
  subjects: readonly { id: string; name: string }[],
): { subjectId: string; mapping: "matched" | "unsupported" | "missing" | "unmatched" } {
  if (hint.status === "missing") return { subjectId: "", mapping: "missing" };
  if (hint.status === "unsupported") return { subjectId: "", mapping: "unsupported" };
  const needle = hint.label.toLocaleLowerCase();
  const exact = subjects.find((subject) => subject.name.trim().toLocaleLowerCase() === needle);
  if (exact) return { subjectId: exact.id, mapping: "matched" };
  const byKey = subjects.find((subject) =>
    hint.matchKeys.some((key) => subject.name.trim().toLocaleLowerCase() === key || subject.name.trim().toLocaleLowerCase().includes(key)),
  );
  if (byKey) return { subjectId: byKey.id, mapping: "matched" };
  return { subjectId: "", mapping: "unmatched" };
}
