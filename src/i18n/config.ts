/**
 * Shared locale source for the whole application.
 *
 * Future pages and components must read copy through next-intl
 * (`useTranslations` / `getTranslations`) using these locales and the
 * dictionaries in `/messages`. Do not add locale prefixes to URLs, do not
 * overwrite database content, and do not add languages here without matching
 * dictionaries. French and Italian strings are drafts pending language review.
 */
export const LOCALES = ["en", "fr", "it"] as const;

export type AppLocale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = "en";

export const LOCALE_COOKIE = "NEXT_LOCALE";

export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const TIME_ZONE = "Africa/Accra";

export const LOCALE_META: Record<
  AppLocale,
  { nativeName: string; shortLabel: string; bcp47: string }
> = {
  en: { nativeName: "English", shortLabel: "EN", bcp47: "en-GB" },
  fr: { nativeName: "Français", shortLabel: "FR", bcp47: "fr-FR" },
  it: { nativeName: "Italiano", shortLabel: "IT", bcp47: "it-IT" },
};

export function isAppLocale(value: string | null | undefined): value is AppLocale {
  return value === "en" || value === "fr" || value === "it";
}

export function parseLocale(value: string | null | undefined): AppLocale {
  return isAppLocale(value) ? value : DEFAULT_LOCALE;
}

export function localeCookieOptions() {
  return {
    path: "/",
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
  };
}
