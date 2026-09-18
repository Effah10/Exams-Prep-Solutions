import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { DEFAULT_LOCALE, LOCALE_COOKIE, TIME_ZONE, parseLocale } from "@/i18n/config";
import { pickMessages } from "@/i18n/namespaces";

async function loadMessages(locale: string) {
  try {
    return (await import(`../../messages/${locale}.json`)).default as Record<string, unknown>;
  } catch {
    return (await import(`../../messages/${DEFAULT_LOCALE}.json`)).default as Record<
      string,
      unknown
    >;
  }
}

export default getRequestConfig(async () => {
  const store = await cookies();
  const locale = parseLocale(store.get(LOCALE_COOKIE)?.value);
  const messages = pickMessages(await loadMessages(locale));

  return {
    locale,
    messages,
    timeZone: TIME_ZONE,
  };
});
