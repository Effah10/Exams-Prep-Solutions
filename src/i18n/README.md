# Interface language

Future pages and components must use this translation system.

- Read copy with `useTranslations` (client) or `getTranslations` (server) from `/messages/{en,fr,it}.json`.
- Keep current URLs. Locale is a validated `NEXT_LOCALE` cookie in `src/i18n/config.ts`, not a `[locale]` route segment and not an authentication-callback rewrite.
- Return stable error codes from server actions and translate the displayed message.
- Do not overwrite database content (approved questions, options, solutions, marking points, or CMS rows such as FAQs and announcements).
- Do not add languages without matching dictionaries and `npm run i18n:check`.

French and Italian interface strings are drafts for language review before public launch.
