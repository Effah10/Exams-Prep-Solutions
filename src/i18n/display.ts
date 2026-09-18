import { DEFAULT_LOCALE, LOCALE_META, type AppLocale, parseLocale } from "@/i18n/config";

export function toBcp47(locale: string) {
  const parsed = parseLocale(locale);
  return LOCALE_META[parsed].bcp47;
}

export function displayCountryName(code: string, locale: string) {
  try {
    return new Intl.DisplayNames([toBcp47(locale)], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function formatNumber(value: number, locale: string) {
  return new Intl.NumberFormat(toBcp47(locale)).format(value);
}

export function formatDate(value: Date | string | number, locale: string) {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(toBcp47(locale), {
    dateStyle: "medium",
    timeZone: "Africa/Accra",
  }).format(date);
}

/** Amounts stay numeric; currency is always Ghana cedi (GHS). */
export function formatGhs(amount: number, locale: string) {
  return new Intl.NumberFormat(toBcp47(locale), {
    style: "currency",
    currency: "GHS",
    currencyDisplay: "code",
  }).format(amount);
}

export function localeFromString(value: string | null | undefined): AppLocale {
  return parseLocale(value ?? DEFAULT_LOCALE);
}
