import {
  GHANA_WASSCE_CATALOGUE,
  mergeGhanaWassceCatalogue,
  sortCatalogueSubjects,
  type GhanaWassceCopyKey,
  type GhanaWassceIconKind,
  type PublicCatalogueSubject,
} from "@/lib/content/ghana-wassce-catalogue";

export type SubjectGroupFilter = "all" | "core" | "elective";

export type PublicSubjectCard = PublicCatalogueSubject;

export type { GhanaWassceCopyKey, GhanaWassceIconKind };

export function parseSubjectGroup(value: string | null | undefined): SubjectGroupFilter {
  if (value === "core" || value === "elective") {
    return value;
  }

  return "all";
}

export function catalogCopyKey(slug: string) {
  return GHANA_WASSCE_CATALOGUE.find((entry) => entry.slug === slug)?.copyKey ?? null;
}

export function buildPublicCatalogue(published: { id: string; slug: string }[]) {
  return mergeGhanaWassceCatalogue(published);
}

export { GHANA_WASSCE_CATALOGUE, sortCatalogueSubjects };
export { searchCatalogue, normalizeSearchText } from "@/lib/content/catalogue-search";
