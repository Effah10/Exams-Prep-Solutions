import { titleFromFilename } from "./desk-state.ts";
import type { TutorResourceKind } from "./limits.ts";

export type TutorImportSubjectHint =
  | { status: "mapped"; label: string; matchKeys: string[] }
  | { status: "unsupported"; label: string; reason: "outside_pilot" | "ambiguous" | "conflict" }
  | { status: "missing"; label: null };

export type TutorImportKindHint = {
  kind: TutorResourceKind | null;
  confidence: "high" | "low";
  note: string | null;
};

export type TutorImportProvenanceHint = {
  label: string;
  note: string | null;
  confidence: "high" | "low" | "none";
};

export type TutorImportSuggestion = {
  title: string;
  subject: TutorImportSubjectHint;
  countryCode: "GH" | "";
  curriculumCode: "wassce" | "";
  /**
   * Retrieval-compatible level. Year 1/2/3 detections stay as `shs` here and surface
   * through `yearHint` so matching is not narrowed to shs1/shs2/shs3.
   */
  levelCode: "shs" | "jhs" | "shs1" | "shs2" | "shs3" | "";
  yearHint: "1" | "2" | "3" | null;
  languageCode: "en" | "";
  resourceKind: TutorImportKindHint;
  provenance: TutorImportProvenanceHint;
  /** True when subject, kind or provenance still needs a human look. */
  needsAttention: boolean;
};

/**
 * Admin classification patterns. Labels resolve against the subjects table, not the
 * student tutor pilot allowlist. Recognized catalogue subjects are "mapped"; only
 * names that are not system subjects stay unsupported.
 */
const SUBJECT_PATTERNS: { label: string; matchKeys: string[]; patterns: RegExp[]; status: "mapped" | "unsupported"; reason?: "outside_pilot" }[] = [
  { label: "Core Mathematics", matchKeys: ["core mathematics", "mathematics (core)", "mathematics", "maths"], patterns: [/\beps\s+core\s+mathematics\b/i, /\bcore\s+mathematics\b/i, /\blm[-_\s]?maths?\b/i, /(?<!additional\s)\bmathematics\b/i], status: "mapped" },
  { label: "Additional Mathematics", matchKeys: ["additional mathematics", "mathematics (elective)", "elective mathematics", "add maths", "add-maths"], patterns: [/\badd(?:itional)?[-_\s]?math(?:ematics|s)?\b/i, /\badditional\s+mathematics\b/i, /\belective\s+mathematics\b/i], status: "mapped" },
  { label: "English Language", matchKeys: ["english language", "english"], patterns: [/\benglish(?:[-_\s]?language)?\b/i], status: "mapped" },
  { label: "Integrated Science", matchKeys: ["integrated science"], patterns: [/\bintegrated[-_\s]?science\b/i], status: "mapped" },
  { label: "Social Studies", matchKeys: ["social studies"], patterns: [/\bsocial[-_\s]?studies\b/i], status: "mapped" },
  { label: "Biology", matchKeys: ["biology"], patterns: [/\bbiology\b/i], status: "mapped" },
  { label: "Chemistry", matchKeys: ["chemistry"], patterns: [/\bchemistry\b/i], status: "mapped" },
  { label: "Physics", matchKeys: ["physics"], patterns: [/\bphysics\b/i], status: "mapped" },
  { label: "Economics", matchKeys: ["economics"], patterns: [/\beconomics\b/i], status: "mapped" },
  { label: "Geography", matchKeys: ["geography"], patterns: [/\bgeography\b/i], status: "mapped" },
  { label: "History", matchKeys: ["history"], patterns: [/\bhistory\b/i], status: "mapped" },
  { label: "Christian Religious Studies", matchKeys: ["christian religious studies", "religious studies", "crs"], patterns: [/\bchristian\s+religious\s+studies\b/i, /\bcrs\b/i], status: "mapped" },
  { label: "Islamic Religious Studies", matchKeys: ["islamic religious studies", "irs"], patterns: [/\bislamic\s+religious\s+studies\b/i, /\birs\b/i], status: "mapped" },
  { label: "Government", matchKeys: ["government"], patterns: [/\bgovernment\b/i], status: "mapped" },
  { label: "ICT (Elective)", matchKeys: ["ict (elective)", "ict", "computing"], patterns: [/\bict(?:[-_\s]?elective)?\b/i, /\bcomputing\b/i], status: "mapped" },
  { label: "General Knowledge in Art", matchKeys: ["general knowledge in art", "art and design", "gka"], patterns: [/\bgeneral\s+knowledge\s+in\s+art\b/i, /\bgka\b/i, /\bart[-_\s]?and[-_\s]?design\b/i], status: "mapped" },
  { label: "General Science", matchKeys: ["general science"], patterns: [/\bgeneral[-_\s]?science\b/i], status: "unsupported", reason: "outside_pilot" },
];

function normalizeEvidence(text: string) {
  return text.replace(/\u0000/g, " ").replace(/[_-]+/g, " ");
}

function collectSubjectHits(text: string) {
  return SUBJECT_PATTERNS.filter((entry) => entry.patterns.some((pattern) => pattern.test(text)));
}

function resolveSubjectHits(hits: ReturnType<typeof collectSubjectHits>): TutorImportSubjectHint {
  if (hits.length === 0) return { status: "missing", label: null };
  // Prefer Additional Mathematics over the broader Core Mathematics patterns when both match.
  const additional = hits.find((hit) => hit.label === "Additional Mathematics");
  if (additional) {
    return additional.status === "unsupported"
      ? { status: "unsupported", label: additional.label, reason: additional.reason ?? "outside_pilot" }
      : { status: "mapped", label: additional.label, matchKeys: additional.matchKeys };
  }
  const labels = [...new Set(hits.map((hit) => hit.label))];
  if (labels.length > 1) {
    return { status: "unsupported", label: labels.join(" / "), reason: "conflict" };
  }
  const [first] = hits;
  if (first.status === "unsupported") {
    return { status: "unsupported", label: first.label, reason: first.reason ?? "outside_pilot" };
  }
  return { status: "mapped", label: first.label, matchKeys: first.matchKeys };
}

/**
 * Filename and cover/heading evidence beat incidental body mentions.
 * Body text is only consulted when the filename and cover do not name a subject.
 */
export function suggestSubjectFromEvidence(filename: string, extractionSample = ""): TutorImportSubjectHint {
  const fileText = normalizeEvidence(filename);
  const fromFile = resolveSubjectHits(collectSubjectHits(fileText));
  if (fromFile.status !== "missing") return fromFile;

  // Cover / early headings only — not the full body, which often cross-references other subjects.
  const cover = normalizeEvidence(extractionSample.slice(0, 1200));
  const fromCover = resolveSubjectHits(collectSubjectHits(cover));
  if (fromCover.status !== "missing") return fromCover;

  return { status: "missing", label: null };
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

function suggestLevel(text: string): { levelCode: TutorImportSuggestion["levelCode"]; yearHint: TutorImportSuggestion["yearHint"] } {
  if (/\b(?:y(?:ear)?|form|shs)[-_\s]?1\b|\bSHS\s*1\b/i.test(text)) return { levelCode: "shs", yearHint: "1" };
  if (/\b(?:y(?:ear)?|form|shs)[-_\s]?2\b|\bSHS\s*2\b/i.test(text)) return { levelCode: "shs", yearHint: "2" };
  if (/\b(?:y(?:ear)?|form|shs)[-_\s]?3\b|\bSHS\s*3\b/i.test(text)) return { levelCode: "shs", yearHint: "3" };
  if (/\bjhs\b|\bjunior\s+high\b|\bbece\b/i.test(text)) return { levelCode: "jhs", yearHint: null };
  if (/\bshs\b|\bsecondary\b|\bwassce\b/i.test(text)) return { levelCode: "shs", yearHint: null };
  return { levelCode: "", yearHint: null };
}

/**
 * Publisher suggestions from document evidence only.
 * WASSCE exam scope alone must not imply WAEC authored the file.
 */
export function suggestTutorImportProvenance(text: string): TutorImportProvenanceHint {
  if (/\beps\b|\bexam\s+prep\s+solutions\b/i.test(text)) {
    const note = /\bteaching\s+pack\b|\bdraft\b|\bai[-_\s]?assisted\b/i.test(text)
      ? "EPS authored pack. Retain any AI-assisted draft or teacher-review note before approval."
      : null;
    return { label: "EPS", note, confidence: "high" };
  }
  if (/\bnacca\b/i.test(text)) return { label: "NaCCA", note: null, confidence: "high" };
  if (/\bministry\s+of\s+education\b|\bmoe\b/i.test(text)) {
    return { label: "Ministry of Education", note: null, confidence: "high" };
  }
  // Require an explicit WAEC publisher cue, not merely the WASSCE exam name.
  if (/\bwaec\b|\bwest\s+african\s+examinations?\s+council\b/i.test(text)) {
    return { label: "WAEC", note: null, confidence: "high" };
  }
  return { label: "", note: null, confidence: "none" };
}

/** Filename and optional extraction sample only. Scope defaults are applied by the bulk import UI. */
export function suggestTutorImportMetadata(filename: string, extractionSample = ""): TutorImportSuggestion {
  const evidence = normalizeEvidence(`${filename}\n${extractionSample.slice(0, 1200)}`);
  const subject = suggestSubjectFromEvidence(filename, extractionSample);
  const resourceKind = suggestKind(evidence);
  const level = suggestLevel(evidence);
  const provenance = suggestTutorImportProvenance(evidence);
  const needsAttention = subject.status !== "mapped"
    || resourceKind.kind === null
    || resourceKind.confidence === "low"
    || provenance.confidence === "none";
  return {
    title: titleFromFilename(filename),
    subject,
    countryCode: /\bghana\b|\bwassce\b|\bnacca\b|\beps\b/i.test(evidence) ? "GH" : "",
    curriculumCode: /\bwassce\b|\bnacca\b|\beps\b/i.test(evidence) ? "wassce" : "",
    levelCode: level.levelCode,
    yearHint: level.yearHint,
    languageCode: "en",
    resourceKind,
    provenance,
    needsAttention,
  };
}

export type TutorImportSubjectMapping =
  | "matched"
  | "unsupported"
  | "missing"
  | "unmatched"
  | "conflict"
  | "not_tutor_enabled";

function foldSubjectName(value: string) {
  return value.trim().toLocaleLowerCase();
}

function mentionsMaths(value: string) {
  return /\bmath(?:ematics|s)?\b/.test(value);
}

function isAdditionalMaths(value: string) {
  return /\badditional\b/.test(value) || /\belective\b/.test(value) || /\badd[\s-]?math/.test(value);
}

/** Core Mathematics and Additional Mathematics must not satisfy each other's keys. */
function subjectNameMatchesKey(name: string, key: string) {
  if (name === key) return true;
  if ((mentionsMaths(name) || mentionsMaths(key)) && isAdditionalMaths(name) !== isAdditionalMaths(key)) return false;
  return name.includes(key);
}

function matchKeysForRecognizedLabel(label: string) {
  const needle = foldSubjectName(label);
  return SUBJECT_PATTERNS.find((entry) => foldSubjectName(entry.label) === needle)?.matchKeys ?? [];
}

function findCatalogueSubject(
  label: string,
  matchKeys: readonly string[],
  subjects: readonly { id: string; name: string }[],
) {
  const needle = foldSubjectName(label);
  const exact = subjects.find((subject) => foldSubjectName(subject.name) === needle);
  if (exact) return exact;
  const keys = [needle, ...matchKeys.map(foldSubjectName)].filter((key, index, all) => key && all.indexOf(key) === index);
  return subjects.find((subject) => keys.some((key) => subjectNameMatchesKey(foldSubjectName(subject.name), key))) ?? null;
}

/**
 * Resolve a suggested subject label against the admin subject catalogue.
 * Never invents a UUID. Recognized electives match when the catalogue has them.
 * A recognized label that is absent stays unmatched. Multi-label hits stay conflicts.
 * Student tutor pilot routing is unchanged and does not read this result.
 */
export function matchTutorImportSubjectId(
  hint: TutorImportSubjectHint,
  subjects: readonly { id: string; name: string }[],
): { subjectId: string; mapping: TutorImportSubjectMapping } {
  if (hint.status === "missing") return { subjectId: "", mapping: "missing" };
  if (hint.status === "unsupported" && (hint.reason === "conflict" || hint.reason === "ambiguous")) {
    return { subjectId: "", mapping: "conflict" };
  }
  const matchKeys = hint.status === "mapped" ? hint.matchKeys : matchKeysForRecognizedLabel(hint.label);
  const found = findCatalogueSubject(hint.label, matchKeys, subjects);
  if (found) return { subjectId: found.id, mapping: "matched" };
  return { subjectId: "", mapping: "unmatched" };
}
