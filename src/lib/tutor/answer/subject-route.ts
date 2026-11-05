/**
 * Stage C1: bounded, deterministic subject routing for the GH allowlist AI Tutor pilot.
 * Uses subject/topic metadata (slug + markers). No paid classification call.
 * Missing teaching notes never influence subject assignment.
 */

import { tutorTokens } from "../knowledge/retrieve.ts";

/** Pilot routable slugs. IDs always come from live subject records. */
export const TUTOR_PILOT_SUBJECT_SLUGS = [
  "english-language",
  "mathematics",
  "integrated-science",
  "social-studies",
] as const;

export type TutorPilotSubjectSlug = (typeof TUTOR_PILOT_SUBJECT_SLUGS)[number];

export type TutorRoutableSubject = {
  id: string;
  slug: string;
  name: string;
};

export type TutorSubjectSelectionMode = "auto" | "manual";

export type TutorSubjectRouteKind =
  | "resolved"
  | "ambiguous"
  | "mixed"
  | "unsupported"
  | "unauthorized";

export type TutorSubjectRouteResult =
  | {
      kind: "resolved";
      subject: TutorRoutableSubject;
      confidence: "high" | "medium";
      scores: Record<string, number>;
    }
  | {
      kind: "ambiguous" | "mixed";
      candidates: TutorRoutableSubject[];
      scores: Record<string, number>;
    }
  | {
      kind: "unsupported";
      candidates: TutorRoutableSubject[];
      scores: Record<string, number>;
    }
  | {
      kind: "unauthorized";
      candidates: [];
      scores: Record<string, number>;
    };

type RouteProfile = {
  slug: TutorPilotSubjectSlug;
  /** Explicit subject naming (english, maths, …). Strong when present. */
  aliases: readonly string[];
  /** Topic markers that confidently point at this subject. */
  strong: readonly string[];
  /**
   * Shared or under-specified terms. Alone they never resolve a subject;
   * they only contribute when paired with stronger signals, or inflate ambiguity.
   */
  weak: readonly string[];
};

/**
 * Deterministic GH WASSCE topic signals. Prefer specific curriculum vocabulary
 * over a single generic keyword. Not derived from uploaded-note volume.
 */
export const TUTOR_SUBJECT_ROUTE_PROFILES: readonly RouteProfile[] = [
  {
    slug: "english-language",
    aliases: ["english language", "english", "anglais"],
    strong: [
      "concord",
      "comprehension",
      "essay",
      "grammar",
      "letter",
      "literature",
      "summary",
      "lexis",
      "structure",
      "punctuation",
      "pronoun",
      "pronouns",
      "antecedent",
      "antecedents",
      "preposition",
      "prepositions",
      "tense",
      "tenses",
      "clause",
      "clauses",
      "oracy",
      "register",
      "idiom",
      "idioms",
      "neither",
      "either",
      "subject-verb",
      "subject verb",
      "nearer subject",
    ],
    weak: ["language", "writing", "reading", "word", "sentence", "paragraph"],
  },
  {
    slug: "mathematics",
    aliases: ["mathematics", "maths", "math", "mathematiques", "mathématiques"],
    strong: [
      "algebra",
      "geometry",
      "calculus",
      "trigonometry",
      "trigonometric",
      "equation",
      "equations",
      "quadratic",
      "simultaneous",
      "fraction",
      "fractions",
      "probability",
      "statistics",
      "permutation",
      "combination",
      "logarithm",
      "logarithms",
      "matrix",
      "matrices",
      "vector",
      "vectors",
      "polygon",
      "circle theorem",
      "pythagoras",
      "differentiation",
      "integration",
      "inequality",
      "inequalities",
      "surd",
      "surds",
      "set theory",
      "venn",
    ],
    weak: ["number", "numbers", "calculate", "calculation", "value", "ratio", "percentage", "power", "powers", "solve"],
  },
  {
    slug: "integrated-science",
    aliases: ["integrated science", "science", "biology", "chemistry", "physics"],
    strong: [
      "photosynthesis",
      "respiration",
      "krebs",
      "molecule",
      "molecules",
      "atom",
      "atoms",
      "cell",
      "cells",
      "enzyme",
      "enzymes",
      "chloroplast",
      "osmosis",
      "diffusion",
      "electricity",
      "circuit",
      "circuits",
      "magnetism",
      "acid",
      "acids",
      "base",
      "bases",
      "alkali",
      "periodic table",
      "element",
      "elements",
      "compound",
      "compounds",
      "ecology",
      "ecosystem",
      "digestion",
      "excretion",
      "reproduction",
      "force",
      "forces",
      "velocity",
      "acceleration",
      "newton",
      "energy transfer",
      "heat transfer",
    ],
    weak: ["energy", "power", "matter", "experiment", "lab", "laboratory", "nature"],
  },
  {
    slug: "social-studies",
    aliases: ["social studies", "social studies", "civics", "citizenship"],
    strong: [
      "democracy",
      "constitution",
      "governance",
      "government",
      "citizenship",
      "citizen",
      "culture",
      "population",
      "environment",
      "environmental",
      "nationalism",
      "colonialism",
      "independence",
      "rights",
      "responsibilities",
      "family life",
      "marriage",
      "chieftaincy",
      "decentralisation",
      "decentralization",
      "local government",
      "human rights",
      "ghana",
      "nation building",
      "socialisation",
      "socialization",
    ],
    weak: ["society", "community", "development", "people", "nation", "country", "power", "powers", "authority", "influence"],
  },
];

/** Outside the four-subject pilot: never force into a core subject. */
const UNSUPPORTED_SUBJECT_MARKERS = [
  "french",
  "francais",
  "français",
  "accounting",
  "bookkeeping",
  "economics",
  "geography",
  "history",
  "ict",
  "computing",
  "programming",
  "agriculture",
  "agricultural",
  "elective maths",
  "elective mathematics",
  "business management",
  "cost accounting",
] as const;

const AUTO_SUBJECT_SENTINEL = "auto";

export function isTutorAutoSubjectSelection(subjectId: string | null | undefined): boolean {
  if (subjectId == null) return true;
  const trimmed = subjectId.trim();
  return trimmed.length === 0 || trimmed.toLocaleLowerCase("en") === AUTO_SUBJECT_SENTINEL;
}

export function filterTutorRoutableSubjects(subjects: readonly TutorRoutableSubject[]): TutorRoutableSubject[] {
  const bySlug = new Map(TUTOR_PILOT_SUBJECT_SLUGS.map((slug) => [slug, true] as const));
  return subjects.filter((subject) => bySlug.has(subject.slug as TutorPilotSubjectSlug) && subject.id.trim().length > 0);
}

function normalize(text: string) {
  return text.toLocaleLowerCase("en");
}

function markerHit(haystack: string, tokens: Set<string>, marker: string): boolean {
  const needle = normalize(marker);
  if (needle.includes(" ")) return haystack.includes(needle);
  return tokens.has(needle) || haystack.includes(needle);
}

function countHits(haystack: string, tokens: Set<string>, markers: readonly string[]): number {
  let hits = 0;
  for (const marker of markers) {
    if (markerHit(haystack, tokens, marker)) hits += 1;
  }
  return hits;
}

function scoreSubject(question: string, profile: RouteProfile): { strong: number; weak: number; alias: number; total: number } {
  const haystack = normalize(question);
  const tokens = new Set(tutorTokens(question));
  const alias = countHits(haystack, tokens, profile.aliases);
  const strong = countHits(haystack, tokens, profile.strong);
  const weak = countHits(haystack, tokens, profile.weak);
  // Aliases and strong topic markers dominate. Weak markers never decide alone.
  const total = alias * 4 + strong * 3 + Math.min(weak, 1);
  return { strong, weak, alias, total };
}

function hasUnsupportedSubjectSignal(question: string): boolean {
  const haystack = normalize(question);
  const tokens = new Set(tutorTokens(question));
  return UNSUPPORTED_SUBJECT_MARKERS.some((marker) => markerHit(haystack, tokens, marker));
}

/**
 * Detect common school mathematics notation / equation requests.
 * Does not treat bare "solve" alone as Maths (e.g. "solve this conflict").
 */
export function hasMathematicsNotation(question: string): boolean {
  const text = normalize(question).replace(/\s+/g, " ");
  const hasEquals = /=/.test(text);
  const hasArithmeticOp = /[+\-×÷*/^]/.test(text);
  const hasDigitOpDigit = /\d\s*[+\-×÷*/^]\s*\d/.test(text);
  const hasAlgebraTerm = /\d\s*[a-z]\b|\b[a-z]\s*[+\-*/^=]|\b[a-z]\s*\^\s*\d|\([^)]*[a-z][^)]*\)/.test(text);
  const hasMathVerb = /\b(solve|evaluate|simplify|expand|factoris(?:e|ed|ing)?|factoriz(?:e|ed|ing)?|calculate|compute)\b/.test(
    text,
  );

  // Explicit equations such as "2x + 5 = 13" or "x = 4".
  if (hasEquals && (hasAlgebraTerm || hasDigitOpDigit)) return true;
  // "Solve for x" / "solve for y".
  if (/\bsolve\s+for\s+[a-z]\b/.test(text)) return true;
  // Verb + arithmetic or algebra without requiring the word "equation".
  if (hasMathVerb && (hasAlgebraTerm || hasDigitOpDigit) && (hasEquals || hasArithmeticOp)) return true;
  return false;
}

function subjectsWithStrongOrAlias(
  scored: { subject: TutorRoutableSubject; strong: number; alias: number; total: number }[],
): typeof scored {
  return scored.filter((row) => row.strong > 0 || row.alias > 0);
}

/**
 * Resolve a student question to one permitted subject, or ask for clarification.
 * Does not inspect teaching corpora or note counts.
 */
export function routeTutorSubject(input: {
  question: string;
  permitted: readonly TutorRoutableSubject[];
}): TutorSubjectRouteResult {
  const question = input.question.trim();
  const permitted = filterTutorRoutableSubjects(input.permitted);
  const emptyScores: Record<string, number> = {};
  if (!question || permitted.length === 0) {
    return { kind: "unsupported", candidates: [], scores: emptyScores };
  }

  const bySlug = new Map(permitted.map((subject) => [subject.slug, subject]));
  const scored = TUTOR_SUBJECT_ROUTE_PROFILES.flatMap((profile) => {
    const subject = bySlug.get(profile.slug);
    if (!subject) return [];
    const marks = scoreSubject(question, profile);
    return [{ subject, ...marks }];
  }).sort((left, right) => right.total - left.total || left.subject.slug.localeCompare(right.subject.slug));

  const scores = Object.fromEntries(scored.map((row) => [row.subject.slug, row.total]));
  const focused = subjectsWithStrongOrAlias(scored);
  const top = scored[0];
  const second = scored[1];
  const mathsSubject = bySlug.get("mathematics");
  const mathNotation = hasMathematicsNotation(question);

  // Notation such as "2x + 5 = 13" is a Maths signal even without curriculum keywords.
  if (mathNotation && mathsSubject && focused.every((row) => row.subject.slug === "mathematics" || row.strong === 0)) {
    const rivalFocus = focused.filter((row) => row.subject.slug !== "mathematics" && (row.strong > 0 || row.alias > 0));
    if (rivalFocus.length === 0) {
      return {
        kind: "resolved",
        subject: mathsSubject,
        confidence: "high",
        scores: { ...scores, mathematics: Math.max(scores.mathematics ?? 0, 3) },
      };
    }
  }

  if (hasUnsupportedSubjectSignal(question) && focused.length === 0 && !mathNotation) {
    return { kind: "unsupported", candidates: [], scores };
  }

  // Distinct strong/alias hits in two or more subjects → clarify rather than guess.
  if (focused.length >= 2) {
    const distinct = focused.filter((row) => row.strong > 0 || row.alias > 0);
    if (distinct.length >= 2) {
      const lead = distinct[0]!;
      const rival = distinct[1]!;
      // Both subjects carry real topic signals → ask which part first.
      if (lead.strong > 0 && rival.strong > 0) {
        return {
          kind: "mixed",
          candidates: distinct.slice(0, 3).map((row) => row.subject),
          scores,
        };
      }
      // Alias-only collisions (e.g. named subjects without topic detail) stay ambiguous.
      return {
        kind: "ambiguous",
        candidates: distinct.slice(0, 3).map((row) => row.subject),
        scores,
      };
    }
  }

  if (!top || top.total <= 0 || (top.strong === 0 && top.alias === 0)) {
    if (mathNotation && mathsSubject) {
      return {
        kind: "resolved",
        subject: mathsSubject,
        confidence: "high",
        scores: { ...scores, mathematics: Math.max(scores.mathematics ?? 0, 3) },
      };
    }
    // Weak-only collisions (e.g. "Explain power") stay ambiguous among subjects that share the weak term.
    const weakContenders = scored.filter((row) => row.weak > 0);
    if (weakContenders.length >= 2) {
      return {
        kind: "ambiguous",
        candidates: weakContenders.slice(0, 3).map((row) => row.subject),
        scores,
      };
    }
    if (hasUnsupportedSubjectSignal(question)) {
      return { kind: "unsupported", candidates: [], scores };
    }
    // No topic signal and no unsupported-subject marker → uncertain, not unsupported.
    return {
      kind: "ambiguous",
      candidates: permitted.slice(0, 4),
      scores,
    };
  }

  if (second && second.total > 0 && top.total - second.total < 2 && (second.strong > 0 || second.alias > 0 || second.weak > 0)) {
    const candidates = scored
      .filter((row) => row.total > 0 && (row.strong > 0 || row.alias > 0 || row.weak > 0))
      .slice(0, 3)
      .map((row) => row.subject);
    if (candidates.length >= 2) {
      return { kind: "ambiguous", candidates, scores };
    }
  }

  return {
    kind: "resolved",
    subject: top.subject,
    confidence: top.alias > 0 || top.strong >= 2 ? "high" : "medium",
    scores,
  };
}

/** Validate a manually chosen subject against the student's permitted active set. */
export function authorizeTutorSubjectSelection(input: {
  subjectId: string;
  permitted: readonly TutorRoutableSubject[];
}): TutorSubjectRouteResult {
  const permitted = filterTutorRoutableSubjects(input.permitted);
  const match = permitted.find((subject) => subject.id === input.subjectId);
  if (!match) {
    return { kind: "unauthorized", candidates: [], scores: {} };
  }
  return {
    kind: "resolved",
    subject: match,
    confidence: "high",
    scores: { [match.slug]: 1 },
  };
}

export function resolveTutorSubjectSelection(input: {
  question: string;
  subjectId: string | null | undefined;
  permitted: readonly TutorRoutableSubject[];
}): TutorSubjectRouteResult {
  if (isTutorAutoSubjectSelection(input.subjectId)) {
    return routeTutorSubject({ question: input.question, permitted: input.permitted });
  }
  return authorizeTutorSubjectSelection({
    subjectId: String(input.subjectId).trim(),
    permitted: input.permitted,
  });
}

export function clarificationReasonForRoute(
  kind: Extract<TutorSubjectRouteKind, "ambiguous" | "mixed" | "unsupported">,
): "subject_ambiguous" | "subject_mixed" | "subject_unsupported" {
  if (kind === "ambiguous") return "subject_ambiguous";
  if (kind === "mixed") return "subject_mixed";
  return "subject_unsupported";
}
