import {
  mergeGhanaWassceCatalogue,
  type PublicCatalogueSubject,
} from "../content/ghana-wassce-catalogue.ts";

export type PublicSubjectCard = PublicCatalogueSubject;

/** Shared Ghana WASSCE catalogue source for all supported WAEC candidate countries. */
export type StudentCatalogueSource = "ghana-wassce";

/**
 * Product decision: one Ghana-based learning bank for GH, NG, SL, LR and GM.
 * `countryCode` is the student's profile country only — not a content filter.
 */
export function buildSharedStudentCatalogue(
  countryCode: string,
  publishedIds: Array<{ id: string; slug: string }>,
): {
  countryCode: string;
  catalogueSource: StudentCatalogueSource;
  subjects: PublicSubjectCard[];
  supportsCoreElectiveFilter: true;
} {
  return {
    countryCode,
    catalogueSource: "ghana-wassce",
    subjects: mergeGhanaWassceCatalogue(publishedIds),
    supportsCoreElectiveFilter: true,
  };
}

/** Dashboard preview: core subjects first (same set for every candidate country). */
export function sharedCatalogueDashboardPreview(
  subjects: PublicSubjectCard[],
  limit = 4,
): PublicSubjectCard[] {
  return subjects.filter((subject) => subject.isCore).slice(0, limit);
}
