/**
 * Student subject launch: which catalogue subjects are open for practice/mock/past papers.
 * Independent of admin `subjects.is_active` — admins keep imports for every subject.
 * Enable another subject later by adding its catalogue slug here only.
 */

export const STUDENT_LAUNCHED_SUBJECT_SLUGS = [
  "english-language",
  "mathematics",
  "integrated-science",
  "social-studies",
] as const;

export type StudentLaunchedSubjectSlug = (typeof STUDENT_LAUNCHED_SUBJECT_SLUGS)[number];

export type SubjectLaunchAccess =
  /** Not in the launch list — collapsed Coming soon, non-clickable. */
  | "coming_soon"
  /** Launched but no student-accessible published paper yet. */
  | "papers_coming_soon"
  /** Launched and at least one student-accessible published paper exists. */
  | "ready";

export function isSubjectLaunched(slug: string): boolean {
  return (STUDENT_LAUNCHED_SUBJECT_SLUGS as readonly string[]).includes(slug);
}

/**
 * Launch availability for a subject.
 * `hasAccessiblePublishedPaper` comes from the student paper catalogue (not admin active).
 */
export function subjectLaunchAccess(
  slug: string,
  hasAccessiblePublishedPaper: boolean,
): SubjectLaunchAccess {
  if (!isSubjectLaunched(slug)) return "coming_soon";
  if (!hasAccessiblePublishedPaper) return "papers_coming_soon";
  return "ready";
}

/** True when the student may start practice / mock / a new past-paper attempt. */
export function canStartSubjectLearning(
  slug: string,
  hasAccessiblePublishedPaper: boolean,
): boolean {
  return subjectLaunchAccess(slug, hasAccessiblePublishedPaper) === "ready";
}

/** Partition catalogue rows: launched subjects in launch order, then Coming soon. */
export function partitionSubjectsForLaunch<T extends { slug: string }>(subjects: T[]): {
  launched: T[];
  comingSoon: T[];
} {
  const bySlug = new Map(subjects.map((subject) => [subject.slug, subject]));
  const launched: T[] = [];
  for (const slug of STUDENT_LAUNCHED_SUBJECT_SLUGS) {
    const row = bySlug.get(slug);
    if (row) launched.push(row);
  }
  const comingSoon = subjects.filter((subject) => !isSubjectLaunched(subject.slug));
  return { launched, comingSoon };
}

/** Practice / mock selectors: launched subjects only (empty pools stay selectable). */
export function filterLaunchedSubjects<T extends { slug: string }>(subjects: T[]): T[] {
  const order = new Map<string, number>(STUDENT_LAUNCHED_SUBJECT_SLUGS.map((slug, index) => [slug, index]));
  return subjects
    .filter((subject) => isSubjectLaunched(subject.slug))
    .sort((a, b) => (order.get(a.slug) ?? 99) - (order.get(b.slug) ?? 99));
}

/** Build a set of subject slugs that have at least one student-listed published paper. */
export function subjectSlugsWithAccessiblePapers(
  papers: Array<{ subjectSlug?: string | null; subjectId?: string | null }>,
): Set<string> {
  const slugs = new Set<string>();
  for (const paper of papers) {
    if (paper.subjectSlug) slugs.add(paper.subjectSlug);
  }
  return slugs;
}
