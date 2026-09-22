import { searchCatalogue } from "../content/catalogue-search.ts";
import {
  sortCatalogueSubjects,
  type PublicCatalogueSubject,
} from "../content/ghana-wassce-catalogue.ts";

export type SubjectGroupFilter = "all" | "core" | "elective";

export type CatalogueCardModel = PublicCatalogueSubject & {
  label: string;
  focus: string;
};

export function parseSubjectGroup(value: string | null | undefined): SubjectGroupFilter {
  if (value === "core" || value === "elective") {
    return value;
  }
  return "all";
}

export function filterStudentCatalogue(
  subjects: CatalogueCardModel[],
  query: string,
  group: SubjectGroupFilter,
  locale = "en",
) {
  const grouped =
    group === "all"
      ? subjects
      : subjects.filter((subject) => (group === "core" ? subject.isCore : !subject.isCore));

  const { hits, suggestion } = searchCatalogue(grouped, query);
  const sorted = sortCatalogueSubjects(
    hits.map((hit) => hit.subject),
    locale,
  );

  return { subjects: sorted, suggestion };
}
