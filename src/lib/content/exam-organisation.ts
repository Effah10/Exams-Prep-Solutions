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

export function profileForSubject(subjectName: string | null | undefined): OrganisationProfileKey {
  const name = (subjectName ?? "").trim().toLowerCase();
  if (name.includes("english")) return "english_language";
  if (name.includes("mathematics") || name === "maths" || name.includes("core math")) return "core_mathematics";
  if (name.includes("integrated science")) return "integrated_science";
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

/** Suggests a component from verified document headings. Counts alone never decide the identity. */
export function suggestComponentFromSource(input: {
  subjectName: string | null | undefined;
  paperType: string | null | undefined;
  headingText: string;
  questionNumbers: number[];
  structureProfile?: string | null;
  structureLabel?: string | null;
}): ComponentSuggestion {
  const head = `${input.headingText}\n${input.structureLabel ?? ""}`.slice(0, 4000);
  const profile = profileForSubject(input.subjectName);
  if (profile === "english_language") {
    const combinedPaper1 = input.structureProfile === "english_language_paper1"
      || (/\bpaper\s*1\b/i.test(head) && /\bpart\s*b\b|\bliterature\b/i.test(head));
    if (combinedPaper1 && input.paperType !== "theory") {
      return { componentKey: "p1_complete", componentLabel: "Paper 1 objective", confident: true, evidence: "Combined Paper 1 objective structure" };
    }
    if (/\bpart\s*b\b[^\n]{0,40}\bliterature\b|\bliterature objective\b/i.test(head)) {
      return { componentKey: "p1_part_b", componentLabel: "Part B literature objective", confident: true, evidence: "Part B literature heading" };
    }
    if (/\bpaper\s*2\b[^\n]{0,30}\btheory\b|\bsection\s*a\b[^\n]{0,40}\bessay\b/i.test(head) || input.paperType === "theory" || input.structureProfile === "english_language_paper2") {
      return { componentKey: "p2_complete", componentLabel: "Paper 2 theory", confident: /\bpaper\s*2\b|\bsection\s*a\b/i.test(head) || input.structureProfile === "english_language_paper2", evidence: "Theory paper heading" };
    }
    if (/\bobjective\b/i.test(head) || input.paperType === "objective") {
      const startsAtOne = input.questionNumbers.includes(1);
      return {
        componentKey: "p1_part_a",
        componentLabel: "Objective",
        confident: startsAtOne && /\bobjective\b/i.test(head),
        evidence: startsAtOne ? "Objective heading with numbering from 1" : "Objective paper",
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
