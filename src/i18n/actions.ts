"use server";

import { cookies } from "next/headers";

import { LOCALE_COOKIE, localeCookieOptions, parseLocale } from "@/i18n/config";

export async function setLocaleAction(locale: string) {
  const value = parseLocale(locale);
  const store = await cookies();
  store.set(LOCALE_COOKIE, value, localeCookieOptions());
  return { locale: value };
}
