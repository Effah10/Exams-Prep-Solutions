import { isPracticeMaterial, type StudentExamPaper } from "./types.ts";

/** Identity fields used to match Objective + Theory into one Full exam. */
export type FullExamMatchKey = {
  subjectId: string;
  year: number | null;
  examBody: string | null;
  examination: string | null;
  session: string | null;
  countryCode: string | null;
  /** Paper number / variant when recorded (e.g. 1, 2). */
  paperNumber: string | null;
};

export type StudentExamPaperWithMatch = StudentExamPaper & {
  examBody?: string | null;
  examination?: string | null;
  session?: string | null;
  countryCode?: string | null;
};

export type StaffFullExamPair = {
  id: string;
  objectivePaperId: string;
  theoryPaperId: string;
};

export type CatalogueComponent = {
  paper: StudentExamPaperWithMatch;
  componentKey: string;
  componentLabel: string;
  componentOrder: number;
};

export type ConfirmedExamGroup = {
  id: string;
  profileKey: string;
  expectedComponents: string[];
  structureConfirmed: boolean;
  members: Array<{ paperId: string; componentKey: string; componentLabel: string; componentOrder: number }>;
};

export type CatalogueEntry =
  | { kind: "mixed"; paper: StudentExamPaperWithMatch }
  | {
      kind: "full_exam";
      key: string;
      subjectName: string;
      year: number;
      objective: StudentExamPaperWithMatch;
      theory: StudentExamPaperWithMatch;
      staffPaired: boolean;
    }
  | {
      kind: "component_exam";
      key: string;
      groupId: string;
      subjectName: string;
      year: number;
      complete: boolean;
      components: CatalogueComponent[];
    }
  | { kind: "single"; paper: StudentExamPaperWithMatch };

function norm(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed.toLowerCase() : null;
}

/**
 * Build the match fingerprint. Year + subject alone are never enough, and the
 * session must be recorded on both papers.
 * Paper numbers are excluded: Objective Paper 1 and Theory Paper 2 from the same
 * sitting must still pair. Use staff pairing when multiple variants remain ambiguous.
 */
export function fullExamMatchFingerprint(paper: StudentExamPaperWithMatch): string | null {
  if (paper.year == null || !paper.subjectId || paper.componentOnly) return null;
  const examBody = norm(paper.examBody);
  const examination = norm(paper.examination);
  const session = norm(paper.session);
  const country = norm(paper.countryCode);
  // An unconfirmed session is not evidence that two papers come from the same sitting.
  if (!session) return null;
  return [
    paper.subjectId,
    String(paper.year),
    examBody ?? "",
    examination ?? "",
    session,
    country ?? "",
    paper.sourceClassification ?? "",
    paper.candidateCategory ?? "",
    norm(paper.examVersion) ?? "",
  ].join("|");
}

/** Both values recorded and different. A field recorded on only one paper is not a conflict. */
function conflicts(a: string | number | null | undefined, b: string | number | null | undefined): boolean {
  const x = typeof a === "number" ? String(a) : norm(a);
  const y = typeof b === "number" ? String(b) : norm(b);
  return x !== null && y !== null && x !== y;
}

/**
 * Staff links are honoured only while both papers stay compatible: one sitting, candidate
 * category and version, no conflicting year, body, examination or country, the same
 * provenance, and neither paper published as a single component.
 * Mirrors public.exam_full_exam_pair_compatible.
 */
export function staffPairCompatible(objective: StudentExamPaperWithMatch, theory: StudentExamPaperWithMatch): boolean {
  return (
    objective.paperType === "objective" &&
    theory.paperType === "theory" &&
    objective.subjectId === theory.subjectId &&
    (objective.session ?? null) === (theory.session ?? null) &&
    (objective.candidateCategory ?? null) === (theory.candidateCategory ?? null) &&
    (norm(objective.examVersion) ?? "") === (norm(theory.examVersion) ?? "") &&
    !conflicts(objective.year, theory.year) &&
    !conflicts(objective.examBody, theory.examBody) &&
    !conflicts(objective.examination, theory.examination) &&
    !conflicts(objective.countryCode, theory.countryCode) &&
    isPracticeMaterial(objective.sourceClassification) === isPracticeMaterial(theory.sourceClassification) &&
    !conflicts(objective.sourceClassification, theory.sourceClassification) &&
    !objective.componentOnly &&
    !theory.componentOnly
  );
}

export function canAutoPair(a: StudentExamPaperWithMatch, b: StudentExamPaperWithMatch): boolean {
  if (a.staffPaired || b.staffPaired) return false;
  const fa = fullExamMatchFingerprint(a);
  const fb = fullExamMatchFingerprint(b);
  return Boolean(fa && fb && fa === fb);
}

/**
 * Group published papers for the student catalogue.
 * Prefers an existing mixed paper over auto/staff Full exam cards for the same sitting.
 * Ambiguous objective/theory groups without a unique match stay as separate singles
 * unless a staff pair lists them.
 */
export function confirmedGroupComplete(group: ConfirmedExamGroup, papers: Map<string, StudentExamPaperWithMatch>) {
  if (!group.structureConfirmed || group.expectedComponents.length === 0) return false;
  return group.expectedComponents.every((key) => {
    const member = group.members.find((item) => item.componentKey === key);
    const paper = member ? papers.get(member.paperId) : undefined;
    return Boolean(paper && paper.startable && paper.durationMinutes);
  });
}

export function buildExamCatalogueEntries(
  papers: StudentExamPaperWithMatch[],
  staffPairs: StaffFullExamPair[] = [],
  examGroups: ConfirmedExamGroup[] = [],
): CatalogueEntry[] {
  const byId = new Map(papers.map((paper) => [paper.id, paper]));
  const used = new Set<string>();
  const entries: CatalogueEntry[] = [];

  // 1) Existing mixed papers first — they already represent the full sitting.
  const mixedFingerprints = new Set<string>();
  for (const paper of papers) {
    if (paper.paperType !== "mixed") continue;
    used.add(paper.id);
    entries.push({ kind: "mixed", paper });
    const fingerprint = fullExamMatchFingerprint(paper);
    if (fingerprint) mixedFingerprints.add(fingerprint);
  }

  // 1b) Administrator-confirmed multi-component examinations.
  for (const group of examGroups) {
    if (!group.structureConfirmed) continue;
    const components = group.members
      .slice()
      .sort((a, b) => a.componentOrder - b.componentOrder)
      .flatMap((member) => {
        const paper = byId.get(member.paperId);
        return paper ? [{ paper, componentKey: member.componentKey, componentLabel: member.componentLabel, componentOrder: member.componentOrder }] : [];
      });
    if (!components.length) continue;
    const complete = confirmedGroupComplete(group, byId);
    if (complete) {
      for (const component of components) used.add(component.paper.id);
      entries.push({
        kind: "component_exam",
        key: `group:${group.id}`,
        groupId: group.id,
        subjectName: components[0]!.paper.subjectName,
        year: components[0]!.paper.year ?? 0,
        complete: true,
        components,
      });
      continue;
    }
    // Incomplete groups stay as individual published papers, labelled with the confirmed component.
    for (const component of components) {
      if (used.has(component.paper.id)) continue;
      used.add(component.paper.id);
      entries.push({
        kind: "single",
        paper: { ...component.paper, title: component.componentLabel },
      });
    }
  }

  // 2) Explicit staff pairings.
  for (const pair of staffPairs) {
    const objective = byId.get(pair.objectivePaperId);
    const theory = byId.get(pair.theoryPaperId);
    if (!objective || !theory) continue;
    // A May/June Objective never joins a Nov/Dec Theory, even when staff linked them earlier.
    if (!staffPairCompatible(objective, theory)) continue;
    if (used.has(objective.id) || used.has(theory.id)) continue;
    used.add(objective.id);
    used.add(theory.id);
    entries.push({
      kind: "full_exam",
      key: `staff:${pair.id}`,
      subjectName: objective.subjectName,
      year: objective.year ?? theory.year ?? 0,
      objective,
      theory,
      staffPaired: true,
    });
  }

  // 3) Auto-pair unique objective+theory matches. Papers staff paired elsewhere never auto-pair.
  const staffListed = new Set(staffPairs.flatMap((pair) => [pair.objectivePaperId, pair.theoryPaperId]));
  const autoEligible = (p: StudentExamPaperWithMatch) => !used.has(p.id) && !p.staffPaired && !staffListed.has(p.id);
  const objectives = papers.filter((p) => p.paperType === "objective" && autoEligible(p));
  const theories = papers.filter((p) => p.paperType === "theory" && autoEligible(p));
  const theoriesByKey = new Map<string, StudentExamPaperWithMatch[]>();
  for (const theory of theories) {
    const key = fullExamMatchFingerprint(theory);
    if (!key) continue;
    const list = theoriesByKey.get(key) ?? [];
    list.push(theory);
    theoriesByKey.set(key, list);
  }

  for (const objective of objectives) {
    if (used.has(objective.id)) continue;
    const key = fullExamMatchFingerprint(objective);
    if (!key || mixedFingerprints.has(key)) continue;
    const matches = (theoriesByKey.get(key) ?? []).filter((theory) => !used.has(theory.id));
    if (matches.length !== 1) continue;
    // Also require this objective is the only unused objective for that key.
    const siblingObjectives = objectives.filter(
      (candidate) => !used.has(candidate.id) && fullExamMatchFingerprint(candidate) === key,
    );
    if (siblingObjectives.length !== 1) continue;
    const theory = matches[0]!;
    used.add(objective.id);
    used.add(theory.id);
    entries.push({
      kind: "full_exam",
      key: `auto:${key}`,
      subjectName: objective.subjectName,
      year: objective.year ?? theory.year ?? 0,
      objective,
      theory,
      staffPaired: false,
    });
  }

  // 4) Remaining singles (including ambiguous candidates).
  for (const paper of papers) {
    if (used.has(paper.id)) continue;
    entries.push({ kind: "single", paper });
  }

  return entries.sort((a, b) => {
    const yearA = a.kind === "full_exam" || a.kind === "component_exam" ? a.year : a.paper.year ?? 0;
    const yearB = b.kind === "full_exam" || b.kind === "component_exam" ? b.year : b.paper.year ?? 0;
    if (yearA !== yearB) return yearB - yearA;
    const nameA = a.kind === "full_exam" || a.kind === "component_exam" ? a.subjectName : a.paper.subjectName;
    const nameB = b.kind === "full_exam" || b.kind === "component_exam" ? b.subjectName : b.paper.subjectName;
    return nameA.localeCompare(nameB);
  });
}
