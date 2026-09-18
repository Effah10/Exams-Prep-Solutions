export const GHANA_WASSCE_ICON_KINDS = [
  "language",
  "mathematics",
  "science",
  "humanities",
  "agriculture",
  "business",
  "technical",
  "arts",
  "home",
  "religion",
  "ict",
  "geography",
  "music",
] as const;

export type GhanaWassceIconKind = (typeof GHANA_WASSCE_ICON_KINDS)[number];

export type GhanaWassceCatalogueEntry = {
  slug: string;
  canonicalName: string;
  isCore: boolean;
  copyKey: string;
  icon: GhanaWassceIconKind;
};

/**
 * Public descriptive catalogue for Ghana WASSCE (school).
 * This is not a question bank and is independent of uploaded practice content.
 * Core Mathematics keeps the existing learning slug `mathematics`.
 */
export const GHANA_WASSCE_CATALOGUE = [
  { slug: "english-language", canonicalName: "English Language", isCore: true, copyKey: "englishLanguage", icon: "language" },
  { slug: "mathematics", canonicalName: "Mathematics (Core)", isCore: true, copyKey: "mathematics", icon: "mathematics" },
  { slug: "integrated-science", canonicalName: "Integrated Science", isCore: true, copyKey: "integratedScience", icon: "science" },
  { slug: "social-studies", canonicalName: "Social Studies", isCore: true, copyKey: "socialStudies", icon: "humanities" },
  { slug: "general-agriculture", canonicalName: "General Agriculture", isCore: false, copyKey: "generalAgriculture", icon: "agriculture" },
  { slug: "animal-husbandry", canonicalName: "Animal Husbandry", isCore: false, copyKey: "animalHusbandry", icon: "agriculture" },
  { slug: "crop-husbandry-and-horticulture", canonicalName: "Crop Husbandry and Horticulture", isCore: false, copyKey: "cropHusbandryAndHorticulture", icon: "agriculture" },
  { slug: "fisheries", canonicalName: "Fisheries", isCore: false, copyKey: "fisheries", icon: "agriculture" },
  { slug: "forestry", canonicalName: "Forestry", isCore: false, copyKey: "forestry", icon: "agriculture" },
  { slug: "biology", canonicalName: "Biology", isCore: false, copyKey: "biology", icon: "science" },
  { slug: "chemistry", canonicalName: "Chemistry", isCore: false, copyKey: "chemistry", icon: "science" },
  { slug: "physics", canonicalName: "Physics", isCore: false, copyKey: "physics", icon: "science" },
  { slug: "mathematics-elective", canonicalName: "Mathematics (Elective)", isCore: false, copyKey: "mathematicsElective", icon: "mathematics" },
  { slug: "geography", canonicalName: "Geography", isCore: false, copyKey: "geography", icon: "geography" },
  { slug: "french", canonicalName: "French", isCore: false, copyKey: "french", icon: "language" },
  { slug: "music", canonicalName: "Music", isCore: false, copyKey: "music", icon: "music" },
  { slug: "ict-elective", canonicalName: "ICT (Elective)", isCore: false, copyKey: "ictElective", icon: "ict" },
  { slug: "business-management", canonicalName: "Business Management", isCore: false, copyKey: "businessManagement", icon: "business" },
  { slug: "financial-accounting", canonicalName: "Financial Accounting", isCore: false, copyKey: "financialAccounting", icon: "business" },
  { slug: "principles-of-cost-accounting", canonicalName: "Principles of Cost Accounting", isCore: false, copyKey: "principlesOfCostAccounting", icon: "business" },
  { slug: "economics", canonicalName: "Economics", isCore: false, copyKey: "economics", icon: "business" },
  { slug: "typewriting", canonicalName: "Typewriting", isCore: false, copyKey: "typewriting", icon: "business" },
  { slug: "clerical-office-duties", canonicalName: "Clerical Office Duties", isCore: false, copyKey: "clericalOfficeDuties", icon: "business" },
  { slug: "literature-in-english", canonicalName: "Literature in English", isCore: false, copyKey: "literatureInEnglish", icon: "language" },
  { slug: "technical-drawing", canonicalName: "Technical Drawing", isCore: false, copyKey: "technicalDrawing", icon: "technical" },
  { slug: "applied-electricity", canonicalName: "Applied Electricity", isCore: false, copyKey: "appliedElectricity", icon: "technical" },
  { slug: "auto-mechanics", canonicalName: "Auto Mechanics", isCore: false, copyKey: "autoMechanics", icon: "technical" },
  { slug: "building-construction", canonicalName: "Building Construction", isCore: false, copyKey: "buildingConstruction", icon: "technical" },
  { slug: "electronics", canonicalName: "Electronics", isCore: false, copyKey: "electronics", icon: "technical" },
  { slug: "metalwork", canonicalName: "Metalwork", isCore: false, copyKey: "metalwork", icon: "technical" },
  { slug: "woodwork", canonicalName: "Woodwork", isCore: false, copyKey: "woodwork", icon: "technical" },
  { slug: "management-in-living", canonicalName: "Management in Living", isCore: false, copyKey: "managementInLiving", icon: "home" },
  { slug: "clothing-and-textiles", canonicalName: "Clothing and Textiles", isCore: false, copyKey: "clothingAndTextiles", icon: "home" },
  { slug: "foods-and-nutrition", canonicalName: "Foods and Nutrition", isCore: false, copyKey: "foodsAndNutrition", icon: "home" },
  { slug: "general-knowledge-in-art", canonicalName: "General Knowledge in Art", isCore: false, copyKey: "generalKnowledgeInArt", icon: "arts" },
  { slug: "textiles", canonicalName: "Textiles", isCore: false, copyKey: "textiles", icon: "arts" },
  { slug: "graphic-design", canonicalName: "Graphic Design", isCore: false, copyKey: "graphicDesign", icon: "arts" },
  { slug: "picture-making", canonicalName: "Picture Making", isCore: false, copyKey: "pictureMaking", icon: "arts" },
  { slug: "basketry", canonicalName: "Basketry", isCore: false, copyKey: "basketry", icon: "arts" },
  { slug: "ceramics", canonicalName: "Ceramics", isCore: false, copyKey: "ceramics", icon: "arts" },
  { slug: "jewellery", canonicalName: "Jewellery", isCore: false, copyKey: "jewellery", icon: "arts" },
  { slug: "leatherwork", canonicalName: "Leatherwork", isCore: false, copyKey: "leatherwork", icon: "arts" },
  { slug: "sculpture", canonicalName: "Sculpture", isCore: false, copyKey: "sculpture", icon: "arts" },
  { slug: "christian-religious-studies", canonicalName: "Christian Religious Studies", isCore: false, copyKey: "christianReligiousStudies", icon: "religion" },
  { slug: "arabic", canonicalName: "Arabic", isCore: false, copyKey: "arabic", icon: "language" },
  { slug: "government", canonicalName: "Government", isCore: false, copyKey: "government", icon: "humanities" },
  { slug: "history", canonicalName: "History", isCore: false, copyKey: "history", icon: "humanities" },
  { slug: "islamic-religious-studies", canonicalName: "Islamic Religious Studies", isCore: false, copyKey: "islamicReligiousStudies", icon: "religion" },
  { slug: "west-africa-traditional-religion", canonicalName: "West Africa Traditional Religion", isCore: false, copyKey: "westAfricaTraditionalReligion", icon: "religion" },
  { slug: "dagaare", canonicalName: "Dagaare", isCore: false, copyKey: "dagaare", icon: "language" },
  { slug: "dagbani", canonicalName: "Dagbani", isCore: false, copyKey: "dagbani", icon: "language" },
  { slug: "dangme", canonicalName: "Dangme", isCore: false, copyKey: "dangme", icon: "language" },
  { slug: "ewe", canonicalName: "Ewe", isCore: false, copyKey: "ewe", icon: "language" },
  { slug: "ga", canonicalName: "Ga", isCore: false, copyKey: "ga", icon: "language" },
  { slug: "gonja", canonicalName: "Gonja", isCore: false, copyKey: "gonja", icon: "language" },
  { slug: "kasem", canonicalName: "Kasem", isCore: false, copyKey: "kasem", icon: "language" },
  { slug: "nzema", canonicalName: "Nzema", isCore: false, copyKey: "nzema", icon: "language" },
  { slug: "twi-akuapem", canonicalName: "Twi (Akuapem)", isCore: false, copyKey: "twiAkuapem", icon: "language" },
  { slug: "twi-asante", canonicalName: "Twi (Asante)", isCore: false, copyKey: "twiAsante", icon: "language" },
] as const satisfies readonly GhanaWassceCatalogueEntry[];

export type GhanaWassceCopyKey = (typeof GHANA_WASSCE_CATALOGUE)[number]["copyKey"];
export type GhanaWassceSlug = (typeof GHANA_WASSCE_CATALOGUE)[number]["slug"];

export type PublishedLearningSubject = {
  id: string;
  slug: string;
};

export type PublicCatalogueSubject = {
  id: string;
  slug: GhanaWassceSlug | string;
  name: string;
  isCore: boolean;
  copyKey: GhanaWassceCopyKey;
  icon: GhanaWassceIconKind;
  hasLearningSubject: boolean;
};

export function mergeGhanaWassceCatalogue(published: PublishedLearningSubject[]): PublicCatalogueSubject[] {
  const bySlug = new Map(published.map((row) => [row.slug, row]));

  return GHANA_WASSCE_CATALOGUE.map((entry) => {
    const learning = bySlug.get(entry.slug);

    return {
      id: learning?.id ?? `catalogue:${entry.slug}`,
      slug: entry.slug,
      name: entry.canonicalName,
      isCore: entry.isCore,
      copyKey: entry.copyKey,
      icon: entry.icon,
      hasLearningSubject: Boolean(learning),
    };
  });
}

export function sortCatalogueSubjects<T extends { isCore: boolean; label: string; slug: string }>(
  subjects: T[],
  locale = "en",
): T[] {
  const cores = GHANA_WASSCE_CATALOGUE.filter((entry) => entry.isCore).map((entry) => entry.slug);
  const coreRank = new Map<string, number>(cores.map((slug, index) => [slug, index]));

  return [...subjects].sort((left, right) => {
    if (left.isCore !== right.isCore) {
      return left.isCore ? -1 : 1;
    }

    if (left.isCore && right.isCore) {
      return (coreRank.get(left.slug) ?? 0) - (coreRank.get(right.slug) ?? 0);
    }

    return left.label.localeCompare(right.label, locale, { sensitivity: "base" });
  });
}
