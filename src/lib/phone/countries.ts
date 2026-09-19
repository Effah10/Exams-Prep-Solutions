import { getCountries, getCountryCallingCode } from "libphonenumber-js";

import {
  PRIORITY_CALLING_COUNTRIES,
  type CallingCountry,
} from "./parse.ts";

export type CallingCountryOption = {
  iso: CallingCountry;
  callingCode: string;
};

const PRIORITY_INDEX = new Map<string, number>(
  PRIORITY_CALLING_COUNTRIES.map((code, index) => [code, index]),
);

export function listCallingCountries(): CallingCountryOption[] {
  return getCountries().map((iso) => ({
    iso,
    callingCode: String(getCountryCallingCode(iso)),
  }));
}

export function sortCallingCountries<T extends { iso: string; name: string }>(items: T[]) {
  return [...items].sort((left, right) => {
    const leftPriority = PRIORITY_INDEX.get(left.iso) ?? Number.POSITIVE_INFINITY;
    const rightPriority = PRIORITY_INDEX.get(right.iso) ?? Number.POSITIVE_INFINITY;
    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }

    return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
  });
}

export function matchesCallingCountry(
  query: string,
  option: { iso: string; name: string; callingCode: string },
) {
  const needle = normalizeSearch(query);
  if (!needle) {
    return true;
  }

  const iso = option.iso.toLowerCase();
  const code = option.callingCode;
  const plusCode = `+${code}`;
  const name = normalizeSearch(option.name);
  const codeNeedle = needle.replace(/^\+/, "");

  if (iso.startsWith(needle) || iso === needle) {
    return true;
  }

  if (/^[+]?\d+$/.test(needle) && (code.startsWith(codeNeedle) || plusCode.startsWith(needle))) {
    return true;
  }

  if (needle.length <= 2) {
    return name.startsWith(needle);
  }

  return name.includes(needle);
}

function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9+]/g, "");
}
