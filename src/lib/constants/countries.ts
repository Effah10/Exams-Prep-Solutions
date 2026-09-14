export const COUNTRIES = [
  { code: "GH", name: "Ghana" },
  { code: "NG", name: "Nigeria" },
  { code: "SL", name: "Sierra Leone" },
  { code: "LR", name: "Liberia" },
  { code: "GM", name: "The Gambia" },
] as const;

export type CountryCode = (typeof COUNTRIES)[number]["code"];

export const DEFAULT_COUNTRY_CODE: CountryCode = "GH";

export function isCountryCode(value: string): value is CountryCode {
  return COUNTRIES.some((country) => country.code === value);
}
