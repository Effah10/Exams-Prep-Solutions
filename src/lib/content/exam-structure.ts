/**
 * Configurable examination hierarchy stored on exam_papers.structure (version 1).
 * Validation mirrors public.exam_structure_issues in migration 174.
 */

export const STRUCTURE_SECTION_KINDS = ["objective", "theory", "essay", "comprehension", "summary"] as const;
export type StructureSectionKind = (typeof STRUCTURE_SECTION_KINDS)[number];

export type StructureRule = { mode: "all" } | { mode: "choose"; pick: number };

export type StructureSection = {
  key: string;
  label: string;
  title?: string;
  instructions?: string;
  component?: string;
  from: number;
  to: number;
  kind: StructureSectionKind;
  rule: StructureRule;
  marks?: number;
  questionMarks?: number;
  durationMinutes?: number;
};

export type StructurePart = {
  key: string;
  label: string;
  title?: string;
  instructions?: string;
  component?: string;
  sections: StructureSection[];
};

export type StructurePublication = { scope: "complete" } | { scope: "component"; components: string[] };

export type ExamStructure = {
  version: 1;
  profile: string;
  label?: string;
  instructions?: string;
  totalQuestions?: number;
  totalMarks?: number;
  parts: StructurePart[];
  publication?: StructurePublication;
};

export type StructureComponent = {
  key: string;
  label: string;
  title?: string;
  from: number;
  to: number;
  kind: StructureSectionKind;
};

const KEY = /^[A-Za-z0-9_-]{1,20}$/;
const COMPONENT = /^[a-z0-9_]{1,40}$/;
const PROFILE = /^[a-z0-9_]{1,60}$/;

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= max ? value : undefined;
}

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function parseRule(value: unknown): StructureRule | null {
  if (value == null) return { mode: "all" };
  if (typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw.mode === undefined || raw.mode === "all") return { mode: "all" };
  if (raw.mode === "choose") {
    const pick = int(raw.pick);
    return pick != null && pick >= 1 ? { mode: "choose", pick } : null;
  }
  return null;
}

/** Lenient parse for display: returns null rather than throwing on unexpected shapes. */
export function parseExamStructure(value: unknown): ExamStructure | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || typeof raw.profile !== "string" || !Array.isArray(raw.parts)) return null;
  const parts: StructurePart[] = [];
  for (const partValue of raw.parts) {
    if (!partValue || typeof partValue !== "object") return null;
    const part = partValue as Record<string, unknown>;
    if (typeof part.key !== "string" || typeof part.label !== "string" || !Array.isArray(part.sections)) return null;
    const sections: StructureSection[] = [];
    for (const sectionValue of part.sections) {
      if (!sectionValue || typeof sectionValue !== "object") return null;
      const section = sectionValue as Record<string, unknown>;
      const from = int(section.from);
      const to = int(section.to);
      const rule = parseRule(section.rule);
      const kind = STRUCTURE_SECTION_KINDS.find((item) => item === section.kind) ?? "objective";
      if (typeof section.key !== "string" || typeof section.label !== "string" || from == null || to == null || !rule) {
        return null;
      }
      sections.push({
        key: section.key,
        label: section.label,
        title: text(section.title, 160),
        instructions: text(section.instructions, 4000),
        component: text(section.component, 40),
        from,
        to,
        kind,
        rule,
        marks: typeof section.marks === "number" ? section.marks : undefined,
        questionMarks: typeof section.questionMarks === "number" ? section.questionMarks : undefined,
        durationMinutes: int(section.durationMinutes) ?? undefined,
      });
    }
    parts.push({
      key: part.key,
      label: part.label,
      title: text(part.title, 160),
      instructions: text(part.instructions, 4000),
      component: text(part.component, 40),
      sections,
    });
  }
  const publication = raw.publication as Record<string, unknown> | undefined;
  return {
    version: 1,
    profile: raw.profile,
    label: text(raw.label, 120),
    instructions: text(raw.instructions, 4000),
    totalQuestions: int(raw.totalQuestions) ?? undefined,
    totalMarks: typeof raw.totalMarks === "number" ? raw.totalMarks : undefined,
    parts,
    publication:
      publication?.scope === "component" && Array.isArray(publication.components)
        ? { scope: "component", components: publication.components.filter((item): item is string => typeof item === "string") }
        : publication?.scope === "complete"
          ? { scope: "complete" }
          : undefined,
  };
}

/** Same codes as public.exam_structure_issues. */
export function examStructureIssues(structure: ExamStructure): string[] {
  const issues = new Set<string>();
  if (structure.version !== 1) issues.add("structure_version_unsupported");
  if (!PROFILE.test(structure.profile)) issues.add("structure_profile_invalid");
  if ((structure.label?.length ?? 0) > 120 || (structure.instructions?.length ?? 0) > 4000) {
    issues.add("structure_text_too_long");
  }
  if (structure.totalQuestions != null && (structure.totalQuestions < 1 || structure.totalQuestions > 500)) {
    issues.add("structure_total_invalid");
  }
  if (structure.parts.length < 1 || structure.parts.length > 10) issues.add("structure_parts_invalid");
  const keys = new Set<string>();
  const components = new Set<string>();
  const ranges: Array<[number, number]> = [];
  const addComponent = (component: string | undefined) => {
    if (!component) return;
    if (!COMPONENT.test(component) || components.has(component)) issues.add("structure_component_invalid");
    components.add(component);
  };
  for (const part of structure.parts) {
    if (!KEY.test(part.key) || !part.label || part.label.length > 80) issues.add("structure_part_invalid");
    if (keys.has(`part:${part.key}`)) issues.add("structure_key_duplicate");
    keys.add(`part:${part.key}`);
    addComponent(part.component);
    if (part.sections.length < 1 || part.sections.length > 20) issues.add("structure_sections_invalid");
    for (const section of part.sections) {
      if (!KEY.test(section.key) || !section.label || section.label.length > 80) issues.add("structure_section_invalid");
      if (keys.has(`section:${section.key}`)) issues.add("structure_key_duplicate");
      keys.add(`section:${section.key}`);
      if (section.from < 1 || section.to > 500 || section.to < section.from) {
        issues.add("structure_range_invalid");
        continue;
      }
      if (ranges.some(([from, to]) => section.from <= to && from <= section.to)) issues.add("structure_range_overlap");
      ranges.push([section.from, section.to]);
      if (section.rule.mode === "choose" && (section.rule.pick < 1 || section.rule.pick > section.to - section.from + 1)) {
        issues.add("structure_rule_invalid");
      }
      if (section.marks != null && (section.marks < 0 || section.marks > 1000)) issues.add("structure_marks_invalid");
      if (section.questionMarks != null && (section.questionMarks < 0 || section.questionMarks > 1000)) {
        issues.add("structure_marks_invalid");
      }
      if (section.durationMinutes != null && (section.durationMinutes < 1 || section.durationMinutes > 1440)) {
        issues.add("structure_duration_invalid");
      }
      addComponent(section.component);
    }
  }
  if (structure.publication?.scope === "component") {
    if (!structure.publication.components.length || structure.publication.components.some((item) => !components.has(item))) {
      issues.add("structure_publication_invalid");
    }
  }
  return [...issues].sort();
}

export type StructurePosition = { part: StructurePart; section: StructureSection; firstInSection: boolean; firstInPart: boolean };

export function structurePosition(structure: ExamStructure | null, sourceNumber: number | null | undefined): StructurePosition | null {
  if (!structure || sourceNumber == null) return null;
  for (const part of structure.parts) {
    for (const [index, section] of part.sections.entries()) {
      if (sourceNumber >= section.from && sourceNumber <= section.to) {
        return {
          part,
          section,
          firstInSection: sourceNumber === section.from,
          firstInPart: index === 0 && sourceNumber === section.from,
        };
      }
    }
  }
  return null;
}

/** Upload components: a part with a component key covers all its sections; otherwise each section. */
export function structureComponents(structure: ExamStructure | null): StructureComponent[] {
  if (!structure) return [];
  const out: StructureComponent[] = [];
  for (const part of structure.parts) {
    if (part.component) {
      const from = Math.min(...part.sections.map((section) => section.from));
      const to = Math.max(...part.sections.map((section) => section.to));
      out.push({ key: part.component, label: part.label, title: part.title, from, to, kind: part.sections[0]?.kind ?? "objective" });
      continue;
    }
    for (const section of part.sections) {
      if (!section.component) continue;
      out.push({ key: section.component, label: section.label, title: section.title, from: section.from, to: section.to, kind: section.kind });
    }
  }
  return out;
}

export function structureQuestionTotal(structure: ExamStructure | null): number | null {
  if (!structure) return null;
  if (structure.totalQuestions) return structure.totalQuestions;
  let total = 0;
  for (const part of structure.parts) for (const section of part.sections) total += section.to - section.from + 1;
  return total || null;
}

export function isComponentPublication(structure: ExamStructure | null): boolean {
  return structure?.publication?.scope === "component";
}

// ---------------------------------------------------------------------------
// Subject profiles. Every number is a default the administrator can change.
// ---------------------------------------------------------------------------

export type EnglishPaper1Options = {
  partATo?: number;
  partBFrom?: number;
  partBTo?: number;
  sectionSize?: number;
};

export function englishPaper1Structure(options: EnglishPaper1Options = {}): ExamStructure {
  const sectionSize = options.sectionSize ?? 10;
  const partATo = options.partATo ?? 50;
  const partBFrom = options.partBFrom ?? partATo + 1;
  const partBTo = options.partBTo ?? partBFrom + 29;
  const titles = ["Antonyms", "Sentence completion", "Synonyms", "Interpretation", "Passage completion"];
  const sections: StructureSection[] = titles.map((title, index) => {
    const from = 1 + index * sectionSize;
    return {
      key: `A${index + 1}`,
      label: `Section ${index + 1}`,
      title,
      from,
      to: index === titles.length - 1 ? partATo : Math.min(partATo, from + sectionSize - 1),
      kind: "objective",
      rule: { mode: "all" },
    };
  });
  return {
    version: 1,
    profile: "english_language_paper1",
    label: "Paper 1: Objective",
    totalQuestions: partBTo,
    parts: [
      { key: "A", label: "Part A", title: "Lexis and Structure", component: "p1_part_a", sections },
      {
        key: "B",
        label: "Part B",
        title: "Literature",
        component: "p1_part_b",
        sections: [{ key: "B1", label: "Literature", title: "Prose, Drama and Poetry", from: partBFrom, to: partBTo, kind: "objective", rule: { mode: "all" } }],
      },
    ],
  };
}

export type EnglishPaper2Options = { essays?: number; essayPick?: number };

export function englishPaper2Structure(options: EnglishPaper2Options = {}): ExamStructure {
  const essays = options.essays ?? 5;
  const pick = options.essayPick ?? 1;
  return {
    version: 1,
    profile: "english_language_paper2",
    label: "Paper 2: Theory",
    totalQuestions: essays + 2,
    totalMarks: 100,
    parts: [
      {
        key: "P2",
        label: "Paper 2",
        sections: [
          {
            key: "A",
            label: "Section A",
            title: "Essay Writing",
            component: "p2_section_a",
            from: 1,
            to: essays,
            kind: "essay",
            rule: { mode: "choose", pick },
            marks: 50,
            questionMarks: 50,
          },
          {
            key: "B",
            label: "Section B",
            title: "Comprehension",
            component: "p2_section_b",
            from: essays + 1,
            to: essays + 1,
            kind: "comprehension",
            rule: { mode: "all" },
            marks: 20,
            questionMarks: 20,
          },
          {
            key: "C",
            label: "Section C",
            title: "Summary",
            component: "p2_section_c",
            from: essays + 2,
            to: essays + 2,
            kind: "summary",
            rule: { mode: "all" },
            marks: 30,
            questionMarks: 30,
          },
        ],
      },
    ],
  };
}

export function mathsPaper1Structure(count = 50): ExamStructure {
  return {
    version: 1,
    profile: "core_mathematics_paper1",
    label: "Paper 1: Objective",
    totalQuestions: count,
    parts: [{ key: "P1", label: "Paper 1", sections: [{ key: "OBJ", label: "Objective", from: 1, to: count, kind: "objective", rule: { mode: "all" } }] }],
  };
}

export type MathsPaper2Options = { sectionA?: number; sectionB?: number; sectionBPick?: number };

export function mathsPaper2Structure(options: MathsPaper2Options = {}): ExamStructure {
  const a = options.sectionA ?? 5;
  const b = options.sectionB ?? 8;
  const pick = options.sectionBPick ?? 5;
  return {
    version: 1,
    profile: "core_mathematics_paper2",
    label: "Paper 2: Theory",
    totalQuestions: a + b,
    parts: [
      {
        key: "P2",
        label: "Paper 2",
        sections: [
          { key: "A", label: "Section A", title: "Answer all questions", from: 1, to: a, kind: "theory", rule: { mode: "all" } },
          {
            key: "B",
            label: "Section B",
            title: `Answer ${pick} questions`,
            from: a + 1,
            to: a + b,
            kind: "theory",
            rule: { mode: "choose", pick },
          },
        ],
      },
    ],
  };
}

export const STRUCTURE_PROFILES = [
  "english_language_paper1",
  "english_language_paper2",
  "core_mathematics_paper1",
  "core_mathematics_paper2",
] as const;
export type StructureProfileKey = (typeof STRUCTURE_PROFILES)[number];

export function defaultStructureForProfile(profile: StructureProfileKey): ExamStructure {
  switch (profile) {
    case "english_language_paper1":
      return englishPaper1Structure();
    case "english_language_paper2":
      return englishPaper2Structure();
    case "core_mathematics_paper1":
      return mathsPaper1Structure();
    case "core_mathematics_paper2":
      return mathsPaper2Structure();
  }
}

// ---------------------------------------------------------------------------
// English components
// ---------------------------------------------------------------------------

export const ENGLISH_COMPONENTS = [
  "p1_part_a",
  "p1_part_b",
  "p1_complete",
  "p2_section_a",
  "p2_section_b",
  "p2_section_c",
  "p2_complete",
] as const;
export type EnglishComponent = (typeof ENGLISH_COMPONENTS)[number];

export function parseEnglishComponent(value: unknown): EnglishComponent | null {
  return ENGLISH_COMPONENTS.find((item) => item === value) ?? null;
}

export function englishComponentPaper(component: EnglishComponent): 1 | 2 {
  return component.startsWith("p1_") ? 1 : 2;
}

/** Source-number range a component may contain on its paper. Complete uploads cover the paper. */
export function englishComponentRange(component: EnglishComponent, structure: ExamStructure | null): [number, number] | null {
  if (component === "p1_complete" || component === "p2_complete") {
    const total = structureQuestionTotal(structure);
    return total ? [1, total] : null;
  }
  const match = structureComponents(structure).find((item) => item.key === component);
  return match ? [match.from, match.to] : null;
}

export type ComponentDetection = { component: EnglishComponent | null; confident: boolean; evidence: string | null };

const DETECTORS: Array<{ component: EnglishComponent; pattern: RegExp }> = [
  { component: "p1_part_b", pattern: /\bpart\s*b\b[^\n]{0,40}\bliterature\b|\bliterature[- ]in[- ]english\b|\bliterature objective\b/i },
  { component: "p1_part_a", pattern: /\bpart\s*a\b[^\n]{0,40}\blexis\b|\blexis and structure\b/i },
  { component: "p2_section_a", pattern: /\bsection\s*a\b[^\n]{0,40}\bessay\b|\bessay writing\b/i },
  { component: "p2_section_b", pattern: /\bsection\s*b\b[^\n]{0,40}\bcomprehension\b/i },
  { component: "p2_section_c", pattern: /\bsection\s*c\b[^\n]{0,40}\bsummary\b/i },
];

/** Detects the component from document headings. Several matches mean a complete paper. */
export function detectEnglishComponent(documentText: string): ComponentDetection {
  const head = documentText.slice(0, 20000);
  const hits = DETECTORS.filter((item) => item.pattern.test(head));
  const paper1 = hits.filter((item) => item.component.startsWith("p1_"));
  const paper2 = hits.filter((item) => item.component.startsWith("p2_"));
  if (paper1.length >= 2 && !paper2.length) return { component: "p1_complete", confident: true, evidence: "Part A and Part B headings" };
  if (paper2.length >= 2 && !paper1.length) return { component: "p2_complete", confident: true, evidence: "Several Paper 2 section headings" };
  if (hits.length === 1) {
    const evidence = head.match(hits[0].pattern)?.[0] ?? null;
    return { component: hits[0].component, confident: true, evidence };
  }
  return { component: null, confident: false, evidence: null };
}

export type DeclaredProvenance = "practice_adaptation" | "independent_practice" | null;

/** Reads a provenance declaration from the document heading, never from guesses about content. */
export function detectDeclaredProvenance(documentText: string): DeclaredProvenance {
  const head = documentText.slice(0, 3000);
  if (/\bindependent practice\b/i.test(head)) return "independent_practice";
  if (/\bpractice (adaptation|set|paper)\b/i.test(head)) return "practice_adaptation";
  return null;
}

export type ComponentUploadCheck =
  | { ok: true; detection: ComponentDetection; provenance: DeclaredProvenance }
  | {
      ok: false;
      error: "componentRange" | "componentMismatch" | "componentProvenance" | "componentEmpty";
      detection: ComponentDetection;
      provenance: DeclaredProvenance;
      outOfRange?: number[];
    };

/**
 * Validates an English component upload against the selected paper before anything is staged.
 * A confident heading mismatch can be overridden by the administrator; range and provenance
 * conflicts cannot, because they would merge material from different sources into one paper.
 */
export function checkEnglishComponentUpload(input: {
  component: EnglishComponent;
  structure: ExamStructure | null;
  sourceNumbers: Array<number | null | undefined>;
  documentText: string;
  paperSource: string | null | undefined;
  confirmedMismatch: boolean;
}): ComponentUploadCheck {
  const detection = detectEnglishComponent(input.documentText);
  const provenance = detectDeclaredProvenance(input.documentText);
  const base = { detection, provenance };
  const numbers = input.sourceNumbers.filter((value): value is number => typeof value === "number");
  if (!numbers.length) return { ok: false, error: "componentEmpty", ...base };
  if (provenance && input.paperSource === "official_past_paper") {
    return { ok: false, error: "componentProvenance", ...base };
  }
  const range = englishComponentRange(input.component, input.structure);
  if (range) {
    const outOfRange = [...new Set(numbers.filter((value) => value < range[0] || value > range[1]))].sort((a, b) => a - b);
    if (outOfRange.length) return { ok: false, error: "componentRange", ...base, outOfRange };
  }
  if (
    detection.confident &&
    detection.component &&
    detection.component !== input.component &&
    englishComponentPaper(detection.component) === englishComponentPaper(input.component) &&
    !input.confirmedMismatch
  ) {
    return { ok: false, error: "componentMismatch", ...base };
  }
  if (
    detection.confident &&
    detection.component &&
    englishComponentPaper(detection.component) !== englishComponentPaper(input.component)
  ) {
    return { ok: false, error: "componentMismatch", ...base };
  }
  return { ok: true, ...base };
}

// ---------------------------------------------------------------------------
// One editor for the sections of any subject
// ---------------------------------------------------------------------------

export type SectionRow = {
  /** Key of the stored section, or empty for a new one. */
  key: string;
  label: string;
  instructions: string;
  from: number;
  to: number;
  /** null: every question is answered. */
  pick: number | null;
  questionMarks: number | null;
};

type SelectionConfig = {
  count?: number | null;
  requiredQuestionIds?: string[];
  additionalCount?: number | null;
  groups?: { label?: string; pick: number; questionIds: string[] }[];
} | null;

/** Rows to edit: the stored sections, or the existing answer rule written as sections. */
export function sectionRows(input: {
  structure: ExamStructure | null;
  rule: string | null;
  config: SelectionConfig;
  members: { questionId: string; number: number | null }[];
  expectedCount: number | null;
}): SectionRow[] {
  if (input.structure) {
    return input.structure.parts.flatMap((part) => part.sections.map((section) => ({
      key: section.key,
      label: section.label,
      instructions: section.instructions ?? "",
      from: section.from,
      to: section.to,
      pick: section.rule.mode === "choose" ? section.rule.pick : null,
      questionMarks: section.questionMarks ?? null,
    })));
  }
  const numbers = input.members.flatMap((member) => (member.number ? [{ id: member.questionId, number: member.number }] : [])).sort((a, b) => a.number - b.number);
  const last = Math.max(input.expectedCount ?? 0, numbers.at(-1)?.number ?? 0);
  if (!last) return [];
  const row = (index: number, from: number, to: number, pick: number | null): SectionRow =>
    ({ key: "", label: `Section ${String.fromCharCode(65 + index)}`, instructions: "", from, to, pick, questionMarks: null });
  if (input.rule === "answer_any") return [row(0, 1, last, input.config?.count ?? null)];
  if (input.rule === "required_plus_any") {
    const required = new Set(input.config?.requiredQuestionIds ?? []);
    const runs: { from: number; to: number; required: boolean }[] = [];
    for (const { id, number } of numbers) {
      const current = runs.at(-1);
      if (current && current.required === required.has(id)) current.to = number;
      else runs.push({ from: number, to: number, required: required.has(id) });
    }
    // The choice covers one run in every known paper. Anything else needs an administrator.
    if (runs.filter((run) => !run.required).length === 1) {
      return runs.map((run, index) => row(index, run.from, run.to, run.required ? null : input.config?.additionalCount ?? null));
    }
  }
  return [row(0, 1, last, null)];
}

/** Keeps everything the editor does not show, such as parts, titles and components. */
export function structureFromRows(rows: SectionRow[], existing: ExamStructure | null, kind: "objective" | "theory"): ExamStructure | null {
  if (!rows.length) return null;
  const used = new Set<string>();
  const nextKey = () => {
    for (let index = 1; ; index += 1) {
      const key = `S${index}`;
      if (!used.has(key) && !rows.some((row) => row.key === key)) {
        used.add(key);
        return key;
      }
    }
  };
  const stored = new Map((existing?.parts ?? []).flatMap((part) => part.sections.map((section) => [section.key, { part, section }] as const)));
  const parts: StructurePart[] = (existing?.parts ?? [{ key: "P", label: kind === "theory" ? "Theory" : "Objective", sections: [] }]).map((part) => ({ ...part, sections: [] }));
  let target = parts[0];
  for (const row of rows) {
    const from = stored.get(row.key);
    if (from) target = parts.find((part) => part.key === from.part.key)!;
    const { marks: oldTotal, ...base } = from?.section ?? { kind } as StructureSection;
    target.sections.push({
      ...base,
      key: from ? row.key : nextKey(),
      label: row.label.trim(),
      instructions: row.instructions.trim() || undefined,
      from: row.from,
      to: row.to,
      rule: row.pick ? { mode: "choose", pick: row.pick } : { mode: "all" },
      questionMarks: row.questionMarks ?? undefined,
      // A printed section total stays only while nothing it depends on has changed.
      ...(oldTotal != null && from!.section.from === row.from && from!.section.to === row.to && (from!.section.questionMarks ?? null) === row.questionMarks &&
        (from!.section.rule.mode === "choose" ? from!.section.rule.pick : null) === row.pick ? { marks: oldTotal } : {}),
    });
  }
  const total = Math.max(...rows.map((row) => row.to));
  const { totalMarks, ...rest } = existing ?? { version: 1 as const, profile: "custom", parts: [] };
  const keepsMarks = existing && JSON.stringify(sectionRows({ structure: existing, rule: null, config: null, members: [], expectedCount: null }).map(({ from, to, pick, questionMarks }) => [from, to, pick, questionMarks]))
    === JSON.stringify(rows.map(({ from, to, pick, questionMarks }) => [from, to, pick, questionMarks]));
  return { ...rest, totalQuestions: total, ...(keepsMarks && totalMarks != null ? { totalMarks } : {}), parts: parts.filter((part) => part.sections.length) };
}

/** How many questions a student answers, and whether a question belongs to no section. */
export function sectionTotals(rows: SectionRow[], numbers: number[]) {
  const inside = (number: number) => rows.some((row) => number >= row.from && number <= row.to);
  return {
    answer: rows.reduce((sum, row) => sum + (row.pick ?? Math.max(0, row.to - row.from + 1)), 0),
    total: rows.reduce((sum, row) => sum + Math.max(0, row.to - row.from + 1), 0),
    outside: numbers.filter((number) => !inside(number)),
  };
}
