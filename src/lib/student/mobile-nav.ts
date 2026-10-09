export const MOBILE_NAV_CHOICES = ["home", "subjects", "exams", "mock", "help", "profile"] as const;

export type MobileNavChoice = (typeof MOBILE_NAV_CHOICES)[number];

export const DEFAULT_MOBILE_NAV: readonly [MobileNavChoice, MobileNavChoice, MobileNavChoice, MobileNavChoice] = [
  "home",
  "exams",
  "mock",
  "profile",
];

function isChoice(value: unknown): value is MobileNavChoice {
  return typeof value === "string" && (MOBILE_NAV_CHOICES as readonly string[]).includes(value);
}

/** Missing or invalid stored values become the default four destinations. */
export function parseMobileNav(value: unknown): [MobileNavChoice, MobileNavChoice, MobileNavChoice, MobileNavChoice] {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(isChoice)) {
    return [...DEFAULT_MOBILE_NAV];
  }
  if (new Set(value).size !== 4) {
    return [...DEFAULT_MOBILE_NAV];
  }
  return [value[0], value[1], value[2], value[3]];
}
