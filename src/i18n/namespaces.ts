/**
 * Message catalogs are sent in full. `NextIntlClientProvider` lives in the
 * root layout and keeps the first page's messages during client navigations
 * (for example `/contact` → `/login`). Filtering by pathname would drop
 * `auth.login` on the login form after a public page.
 */
export function pickMessages(messages: Record<string, unknown>): Record<string, unknown> {
  return messages;
}
