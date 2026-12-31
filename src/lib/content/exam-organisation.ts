/** Configurable sitting profiles. Component keys are stable; labels come from confirmed source text. */

export type OrganisationProfileKey =
  | "standard_objective_theory"
  | "english_language"
  | "core_mathematics"
  | "integrated_science"
  | "custom";

export type OrganisationComponent = {
  key: string;
  label: string;
  order: number;
  paperType: "objective" | "theory" | "practical" | "mixed";
};

export type OrganisationProfile = {
  key: OrganisationProfileKey;
  components: OrganisationComponent[];
};

export const ORGANISATION_PROFILES: Record<Exclude<OrganisationProfileKey, "custom">, OrganisationProfile> = {
  standard_objective_theory: {
    key: "standard_objective_theory",
    components: [
      { key: "objective", label: "Objective", order: 1, paperType: "objective" },
      { key: "theory", label: "Theory", order: 2, paperType: "theory" },
    ],
  },
  english_language: {
    key: "english_language",
    components: [
      { key: "p1_part_a", label: "Objective", order: 1, paperType: "objective" },
      { key: "p1_part_b", label: "Part B literature objective", order: 2, paperType: "objective" },
      { key: "p1_complete", label: "Paper 1 objective", order: 1, paperType: "objective" },
      { key: "p2_complete", label: "Paper 2 theory", order: 3, paperType: "theory" },
    ],
  },
  core_mathematics: {
    key: "core_mathematics",
    components: [
      { key: "objective", label: "Objective", order: 1, paperType: "objective" },
      { key: "theory", label: "Theory", order: 2, paperType: "theory" },
    ],
  },
  integrated_science: {
    key: "integrated_science",
    components: [
      { key: "objective", label: "Objective", order: 1, paperType: "objective" },
      { key: "theory", label: "Theory", order: 2, paperType: "theory" },
      { key: "practical", label: "Practical", order: 3, paperType: "practical" },
    ],
  },
};

export function profileForSubject(subjectName: string | null | undefined, slug?: string | null): OrganisationProfileKey {
  const identity = slug || (subjectName ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (identity === "english-language" || identity === "english language") return "english_language";
  if (["mathematics", "mathematics (core)", "core mathematics", "core maths"].includes(identity)) return "core_mathematics";
  if (identity === "integrated-science" || identity === "integrated science") return "integrated_science";
  return "standard_objective_theory";
}

export function expectedComponentsForProfile(profile: OrganisationProfileKey, includePractical = false): string[] {
  if (profile === "custom") return [];
  const components = ORGANISATION_PROFILES[profile].components;
  if (profile === "integrated_science" && !includePractical) {
    return components.filter((item) => item.key !== "practical").map((item) => item.key);
  }
  if (profile === "english_language") {
    return components.filter((item) => item.key !== "p1_complete").map((item) => item.key);
  }
  return components.map((item) => item.key);
}

export function selectableComponentsForProfile(profile: OrganisationProfileKey): string[] {
  if (profile === "custom") return [];
  return ORGANISATION_PROFILES[profile].components.map((item) => item.key);
}

/** Completeness keys follow the confirmed English shape: split Paper 1, or one combined Paper 1 plus theory. */
export function expectedComponentsFromConfirmed(profile: OrganisationProfileKey, confirmedKeys: string[]): string[] {
  const unique = [...new Set(confirmedKeys.filter(Boolean))];
  if (profile === "english_language" && unique.includes("p1_complete")) return ["p1_complete", "p2_complete"];
  if (profile === "english_language") return expectedComponentsForProfile(profile);
  if (profile === "integrated_science") return expectedComponentsForProfile(profile, unique.includes("practical"));
  if (profile !== "custom" && unique.length) return expectedComponentsForProfile(profile);
  return unique;
}

export function componentLabelForProfile(profile: OrganisationProfileKey, key: string): string {
  if (profile === "custom") return key;
  return ORGANISATION_PROFILES[profile].components.find((item) => item.key === key)?.label ?? key;
}

export function organisationRowIdentity(paper: {
  subjectName: string;
  year: number | null;
  session: string | null;
  countryCode?: string | null;
  examBody?: string | null;
  examination?: string | null;
  sourceClassification?: string | null;
  candidateCategory?: string | null;
  examVersion?: string | null;
}): string | null {
  if (!paper.subjectName || paper.year == null || !paper.session) return null;
  return [
    paper.subjectName.trim().toLowerCase(),
    String(paper.year),
    paper.session,
    paper.countryCode ?? "",
    (paper.examBody ?? "").trim().toLowerCase(),
    (paper.examination ?? "").trim().toLowerCase(),
    paper.sourceClassification ?? "",
    paper.candidateCategory ?? "",
    (paper.examVersion ?? "").trim().toLowerCase(),
  ].join("|");
}

export type ComponentSuggestion = {
  componentKey: string | null;
  componentLabel: string | null;
  confident: boolean;
  evidence: string | null;
};

export type AssociationPaper = {
  standaloneComponent?: string | null;
  id: string;
  subjectName: string;
  year: number | null;
  session: string | null;
  countryCode?: string | null;
  examBody?: string | null;
  examination?: string | null;
  sourceClassification?: string | null;
  candidateCategory?: string | null;
  examVersion?: string | null;
  paperType: string | null;
  paperNumber?: string | null;
  title?: string | null;
  name?: string;
  status?: string;
  questionCount?: number | null;
  expectedQuestionCount?: number | null;
  answerCount?: number | null;
  durationMinutes?: number | null;
  structureProfile?: string | null;
  structureLabel?: string | null;
  structureComponents?: string[] | null;
};

export type AssociationIssue = {
  code:
    | "need_papers"
    | "need_component"
    | "identity_incomplete"
    | "identity_conflict"
    | "profile_mismatch"
    | "english_shape"
    | "duplicate_component"
    | "component_type"
    | "duration_missing"
    | "already_linked"
    | "existing_group";
  paperId?: string;
  detail?: string;
};

export type AssociationPreview = {
  profile: OrganisationProfileKey;
  expectedComponents: string[];
  members: Array<{
    paperId: string;
    componentKey: string;
    componentLabel: string;
    componentOrder: number;
  }>;
  issues: AssociationIssue[];
  missing: string[];
  totalDurationMinutes: number | null;
  ready: boolean;
};

const ENGLISH_SPLIT = ["p1_part_a", "p1_part_b", "p2_complete"] as const;
const ENGLISH_COMBINED = ["p1_complete", "p2_complete"] as const;

export function canonicalComponentOrder(
  profile: OrganisationProfileKey,
  componentKey: string,
  expectedComponents: string[],
): number {
  if (profile === "english_language") {
    if (expectedComponents.includes("p1_complete") && !expectedComponents.includes("p1_part_a")) {
      if (componentKey === "p1_complete") return 1;
      if (componentKey === "p2_complete") return 2;
    }
    if (componentKey === "p1_part_a") return 1;
    if (componentKey === "p1_part_b") return 2;
    if (componentKey === "p2_complete") return 3;
  }
  const index = expectedComponents.indexOf(componentKey);
  return index >= 0 ? index + 1 : 0;
}

export function selectableComponentsForConfirmedShape(profile: OrganisationProfileKey, confirmedKeys: string[]): string[] {
  return expectedComponentsFromConfirmed(profile, confirmedKeys);
}

function structureLooksCombinedPaper1(paper: AssociationPaper): boolean {
  const components = paper.structureComponents ?? [];
  return components.includes("p1_part_a") && components.includes("p1_part_b");
}

function headingLooksLiterature(text: string): boolean {
  if (/\bpaper\s*1\b/i.test(text) && /\bpart\s*a\b/i.test(text) && /\bpart\s*b\b|\bliterature\b/i.test(text)) return false;
  return /\bpart\s*b\b[^\n]{0,40}\bliterature\b|\bliterature objective\b/i.test(text);
}

function headingLooksCombinedPaper1(text: string): boolean {
  return /\bpaper\s*1\b/i.test(text) && /\bpart\s*a\b/i.test(text) && /\bpart\s*b\b|\bliterature\b/i.test(text);
}

/** Suggests a component from verified document headings. Counts alone never decide the identity. */
export function suggestComponentFromSource(input: {
  subjectName: string | null | undefined;
  paperType: string | null | undefined;
  headingText: string;
  questionNumbers: number[];
  structureProfile?: string | null;
  structureLabel?: string | null;
  structureComponents?: string[] | null;
  siblingHasLiterature?: boolean;
}): ComponentSuggestion {
  const head = `${input.headingText}\n${input.structureLabel ?? ""}`.slice(0, 4000);
  const profile = profileForSubject(input.subjectName);
  if (profile === "english_language") {
    const combinedEvidence = structureLooksCombinedPaper1({
      id: "",
      subjectName: input.subjectName ?? "",
      year: null,
      session: null,
      paperType: input.paperType ?? null,
      structureComponents: input.structureComponents,
    }) || headingLooksCombinedPaper1(head);
    if (combinedEvidence && input.paperType !== "theory" && !input.siblingHasLiterature && !headingLooksLiterature(head)) {
      return {
        componentKey: "p1_complete",
        componentLabel: "Paper 1 objective",
        confident: headingLooksCombinedPaper1(head),
        evidence: headingLooksCombinedPaper1(head)
          ? "Combined Paper 1 heading covering literature"
          : "Stored structure covers Part A and Part B; verify this is one combined Paper 1",
      };
    }
    if (headingLooksLiterature(head) || ((input.structureComponents ?? []).includes("p1_part_b") && !(input.structureComponents ?? []).includes("p1_part_a"))) {
      return { componentKey: "p1_part_b", componentLabel: "Part B literature objective", confident: headingLooksLiterature(head), evidence: "Part B literature heading" };
    }
    if (/\bpaper\s*2\b[^\n]{0,30}\btheory\b|\bsection\s*a\b[^\n]{0,40}\bessay\b/i.test(head) || input.paperType === "theory" || input.structureProfile === "english_language_paper2") {
      return { componentKey: "p2_complete", componentLabel: "Paper 2 theory", confident: /\bpaper\s*2\b|\bsection\s*a\b/i.test(head) || input.structureProfile === "english_language_paper2", evidence: "Theory paper heading" };
    }
    if (/\bobjective\b/i.test(head) || input.paperType === "objective") {
      const startsAtOne = input.questionNumbers.includes(1);
      return {
        componentKey: "p1_part_a",
        componentLabel: "Objective",
        confident: /\bpart\s+a\b/i.test(head) && !combinedEvidence,
        evidence: input.siblingHasLiterature
          ? "Objective paper in a sitting that also has a literature component"
          : startsAtOne ? "Objective heading with numbering from 1" : "Objective paper",
      };
    }
  }
  if (input.paperType === "objective") {
    return { componentKey: "objective", componentLabel: "Objective", confident: true, evidence: "Objective paper" };
  }
  if (input.paperType === "theory") {
    return { componentKey: "theory", componentLabel: "Theory", confident: true, evidence: "Theory paper" };
  }
  if (/\bpractical\b/i.test(head)) {
    return { componentKey: "practical", componentLabel: "Practical", confident: true, evidence: "Practical heading" };
  }
  return { componentKey: null, componentLabel: null, confident: false, evidence: null };
}

export type GroupIdentity = {
  subjectId: string;
  year: number | null;
  session: string | null;
  countryCode: string | null;
  examBody: string | null;
  examination: string | null;
  sourceClassification: string | null;
  candidateCategory: string | null;
  examVersion: string | null;
};

export function organisationIdentityKey(paper: GroupIdentity): string | null {
  if (!paper.subjectId || paper.year == null || !paper.session) return null;
  return [
    paper.subjectId,
    String(paper.year),
    paper.session,
    paper.countryCode ?? "",
    (paper.examBody ?? "").trim().toLowerCase(),
    (paper.examination ?? "").trim().toLowerCase(),
    paper.sourceClassification ?? "",
    paper.candidateCategory ?? "",
    (paper.examVersion ?? "").trim().toLowerCase(),
  ].join("|");
}

export type AdminGroupPaper = GroupIdentity & {
  id: string;
  subjectName: string;
  paperType: string | null;
  status: string;
  paperNumber: string | null;
};

export type AdminExamGroup = {
  key: string;
  confirmedGroupId: string | null;
  subjectName: string;
  year: number | null;
  session: string | null;
  structureConfirmed: boolean;
  expectedCount: number | null;
  papers: AdminGroupPaper[];
};

export function groupAdminPapers(
  papers: AdminGroupPaper[],
  confirmed: Array<{ id: string; paperIds: string[]; expectedComponents: string[]; structureConfirmed: boolean }> = [],
): AdminExamGroup[] {
  const confirmedByPaper = new Map<string, (typeof confirmed)[number]>();
  for (const group of confirmed) {
    for (const paperId of group.paperIds) confirmedByPaper.set(paperId, group);
  }
  const buckets = new Map<string, AdminExamGroup>();
  const order: string[] = [];
  for (const paper of papers) {
    const confirmedGroup = confirmedByPaper.get(paper.id);
    const identity = organisationIdentityKey(paper);
    const key = confirmedGroup ? `confirmed:${confirmedGroup.id}` : identity ? `identity:${identity}` : `paper:${paper.id}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        confirmedGroupId: confirmedGroup?.id ?? null,
        subjectName: paper.subjectName,
        year: paper.year,
        session: paper.session,
        structureConfirmed: Boolean(confirmedGroup?.structureConfirmed),
        expectedCount: confirmedGroup?.structureConfirmed ? confirmedGroup.expectedComponents.length : null,
        papers: [],
      };
      buckets.set(key, bucket);
      order.push(key);
    }
    bucket.papers.push(paper);
  }
  return order.map((key) => buckets.get(key)!);
}

export function adminGroupStatus(group: AdminExamGroup): "complete" | "incomplete" | "unconfirmed" {
  if (!group.structureConfirmed || group.expectedCount == null) return "unconfirmed";
  const published = group.papers.filter((paper) => paper.status === "published").length;
  return published >= group.expectedCount && group.papers.length >= group.expectedCount ? "complete" : "incomplete";
}

export function paperHeadingText(paper: AssociationPaper): string {
  return `${paper.name ?? ""} ${paper.title ?? ""} ${paper.structureLabel ?? ""} ${paper.paperNumber ? `Paper ${paper.paperNumber}` : ""}`.trim();
}

export function suggestSittingComponents(papers: AssociationPaper[]): Record<string, ComponentSuggestion> {
  const literatureIds = new Set(
    papers
      .filter((paper) => {
        const suggestion = suggestComponentFromSource({
          subjectName: paper.subjectName,
          paperType: paper.paperType,
          headingText: paperHeadingText(paper),
          questionNumbers: [],
          structureProfile: paper.structureProfile,
          structureLabel: paper.structureLabel,
          structureComponents: paper.structureComponents,
        });
        return suggestion.componentKey === "p1_part_b";
      })
      .map((paper) => paper.id),
  );
  const siblingHasLiterature = literatureIds.size > 0;
  const suggestions: Record<string, ComponentSuggestion> = {};
  for (const paper of papers) {
    suggestions[paper.id] = suggestComponentFromSource({
      subjectName: paper.subjectName,
      paperType: paper.paperType,
      headingText: paperHeadingText(paper),
      questionNumbers: [],
      structureProfile: paper.structureProfile,
      structureLabel: paper.structureLabel,
      structureComponents: paper.structureComponents,
      siblingHasLiterature: siblingHasLiterature && !literatureIds.has(paper.id),
    });
  }
  return suggestions;
}

function identityConflict(papers: AssociationPaper[]): string | null {
  const first = papers[0];
  if (!first) return null;
  for (const paper of papers.slice(1)) {
    if (
      paper.subjectName.trim().toLowerCase() !== first.subjectName.trim().toLowerCase()
      || paper.year !== first.year
      || paper.session !== first.session
      || (paper.countryCode ?? null) !== (first.countryCode ?? null)
      || (paper.examBody ?? "").trim().toLowerCase() !== (first.examBody ?? "").trim().toLowerCase()
      || (paper.examination ?? "").trim().toLowerCase() !== (first.examination ?? "").trim().toLowerCase()
      || (paper.sourceClassification ?? null) !== (first.sourceClassification ?? null)
      || (paper.candidateCategory ?? null) !== (first.candidateCategory ?? null)
      || String(paper.examVersion ?? "") !== String(first.examVersion ?? "")
    ) {
      return paper.id;
    }
  }
  return null;
}

function componentTypeOk(componentKey: string, paperType: string | null): boolean {
  if (["objective", "p1_part_a", "p1_part_b", "p1_complete"].includes(componentKey)) return paperType === "objective";
  if (["theory", "p2_complete"].includes(componentKey)) return paperType === "theory";
  if (componentKey === "practical") return paperType === "practical";
  return paperType === "objective" || paperType === "theory" || paperType === "mixed" || paperType === "practical";
}

export function customIdentity(paper: AssociationPaper) {
  const label = paper.standaloneComponent?.startsWith("custom:") ? paper.standaloneComponent.slice(7) : null;
  return label ? { key: "custom_" + paper.id.replaceAll("-", ""), label } : null;
}

export function validateExamAssociation(input: {
  profileKey?: OrganisationProfileKey;
  papers: AssociationPaper[];
  components: Record<string, string>;
  linkedPaperIds?: string[];
  existingGroupId?: string | null;
}): AssociationPreview {
  const papers = input.papers;
  const issues: AssociationIssue[] = [];
  const profile = input.profileKey ?? profileForSubject(papers[0]?.subjectName);
  if (papers.length < 2) issues.push({ code: "need_papers" });
  if (papers.some((paper) => !organisationRowIdentity(paper))) issues.push({ code: "identity_incomplete" });
  const conflictId = identityConflict(papers);
  if (conflictId) issues.push({ code: "identity_conflict", paperId: conflictId });
  if (papers.some((paper) => profileForSubject(paper.subjectName) !== profile && profile !== "custom")) {
    issues.push({ code: "profile_mismatch" });
  }
  if (profile === "custom") {
    const names = papers.map(paper => customIdentity(paper)?.label.toLowerCase());
    if (papers.some(paper => !customIdentity(paper) || input.components[paper.id] !== customIdentity(paper)?.key)) {
      issues.push({ code: "need_component" });
    }
    if (new Set(names).size !== names.length) issues.push({ code: "duplicate_component" });
  }
  const confirmedKeys = papers.map((paper) => input.components[paper.id]).filter(Boolean);
  if (papers.some((paper) => !input.components[paper.id])) issues.push({ code: "need_component" });
  if (new Set(confirmedKeys).size !== confirmedKeys.length) issues.push({ code: "duplicate_component" });
  if (profile === "english_language") {
    const hasCombined = confirmedKeys.includes("p1_complete");
    const hasSplit = confirmedKeys.includes("p1_part_a") || confirmedKeys.includes("p1_part_b");
    if (hasCombined && hasSplit) issues.push({ code: "english_shape", detail: "combined_and_split" });
  }
  const expected = expectedComponentsFromConfirmed(profile, confirmedKeys);
  if (profile !== "custom" && confirmedKeys.length && expected.some((key) => !["p1_part_a", "p1_part_b", "p1_complete", "p2_complete", "objective", "theory", "practical"].includes(key))) {
    issues.push({ code: "english_shape" });
  }
  for (const paper of papers) {
    const key = input.components[paper.id];
    if (!key) continue;
    if (!componentTypeOk(key, paper.paperType)) issues.push({ code: "component_type", paperId: paper.id, detail: key });
    if (input.linkedPaperIds?.includes(paper.id)) issues.push({ code: "already_linked", paperId: paper.id });
  }
  if (input.existingGroupId) issues.push({ code: "existing_group", detail: input.existingGroupId });
  const members = papers
    .filter((paper) => input.components[paper.id])
    .map((paper) => {
      const componentKey = input.components[paper.id]!;
      return {
        paperId: paper.id,
        componentKey,
        componentLabel: customIdentity(paper)?.label ?? componentLabelForProfile(profile, componentKey),
        componentOrder: canonicalComponentOrder(profile, componentKey, expected),
      };
    })
    .sort((a, b) => a.componentOrder - b.componentOrder);
  if (members.some((member) => member.componentOrder < 1 || (expected.length > 0 && !expected.includes(member.componentKey) && profile !== "custom"))) {
    issues.push({ code: "english_shape" });
  }
  const durations = papers.map((paper) => paper.durationMinutes).filter((value): value is number => typeof value === "number");
  const warnings = papers.filter((paper) => paper.durationMinutes == null).map((paper) => ({ code: "duration_missing" as const, paperId: paper.id }));
  return {
    profile,
    expectedComponents: expected,
    members,
    issues: [...issues, ...warnings],
    missing: expected.filter((key) => !confirmedKeys.includes(key)),
    totalDurationMinutes: durations.length === papers.length && papers.length ? durations.reduce((sum, value) => sum + value, 0) : null,
    ready: issues.length === 0 && members.length === papers.length && papers.length >= 2,
  };
}

export function mapExamGroupError(message: string | null | undefined): AssociationIssue["code"] | "permission" | "in_use" | "saveFailed" {
  const text = message ?? "";
  if (text.includes("ADMIN_PERMISSION") || text.includes("42501")) return "permission";
  if (text.includes("IDENTITY_INCOMPLETE")) return "identity_incomplete";
  if (text.includes("IDENTITY_CONFLICT")) return "identity_conflict";
  if (text.includes("EXAM_GROUP_IDENTITY_EXISTS") || text.includes("EXAM_GROUP_AMBIGUOUS")) return "existing_group";
  if (text.includes("EXAM_GROUP_PROFILE_CONFLICT")) return "profile_mismatch";
  if (text.includes("DUPLICATE")) return "duplicate_component";
  if (text.includes("COMPONENT_TYPE")) return "component_type";
  if (text.includes("ALREADY_LINKED")) return "already_linked";
  if (text.includes("IN_USE") || text.includes("PAPER_REFERENCED")) return "in_use";
  if (text.includes("EXAM_GROUP_INVALID") || text.includes("EXAM_GROUP_NOT_FOUND")) return "english_shape";
  return "saveFailed";
}

export function suggestCompatibleSittings(papers: AssociationPaper[]): Array<{
  key: string;
  papers: AssociationPaper[];
  suggestions: Record<string, ComponentSuggestion>;
  uncertain: boolean;
}> {
  const buckets = new Map<string, AssociationPaper[]>();
  for (const paper of papers) {
    const key = organisationRowIdentity(paper);
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(paper);
    buckets.set(key, list);
  }
  return [...buckets.entries()]
    .filter(([, group]) => group.length >= 2)
    .map(([key, group]) => {
      const suggestions = suggestSittingComponents(group);
      return {
        key,
        papers: group,
        suggestions,
        uncertain: group.some((paper) => !suggestions[paper.id]?.confident || !suggestions[paper.id]?.componentKey),
      };
    });
}

export { ENGLISH_SPLIT, ENGLISH_COMBINED };
