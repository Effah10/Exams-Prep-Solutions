/** Named curricula and levels the product already uses. Nothing here is selected by default. */
export const TUTOR_CURRICULUM_OPTIONS = [
  { value: "wassce", labelKey: "curricula.wassce" },
  { value: "bece", labelKey: "curricula.bece" },
] as const;

export const TUTOR_LEVEL_OPTIONS = [
  { value: "shs", labelKey: "levels.shs" },
  { value: "jhs", labelKey: "levels.jhs" },
] as const;

export const TUTOR_LANGUAGE_OPTIONS = [
  { value: "en", labelKey: "languages.en" },
  { value: "fr", labelKey: "languages.fr" },
  { value: "it", labelKey: "languages.it" },
] as const;
