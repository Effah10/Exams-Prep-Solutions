# Foundation conventions

## Files and folders

- Use kebab-case for file names.
- Use PascalCase for component exports.
- Keep route groups for layouts only. They must not change public URLs.
- Create a folder when the current stage needs it. Do not add placeholder business logic.

## Components

- Server Components are the default.
- Add `"use client"` only for menus, error boundaries or other browser behaviour.
- Do not import `src/lib/env.server.ts`, `src/lib/supabase/admin.ts` or `src/lib/supabase/server.ts` from Client Components.

## Compact authentication screens

- Use the approved compact authentication proportions: 44/56 photographic split, a credentials column of about 460–480px, 16px input text and about 48px-tall controls.
- Reuse Tailwind CSS, Lucide React and the existing Button, Card, Input, Alert and Select primitives.
- Scope future styling to the page or an explicit component variant such as `student`, `admin` or `register`.
- Do not restyle completed public pages through global CSS overrides.
- Introduce a new UI dependency only for a concrete unmet need, not as a design-system expansion.

## Student portal mobile layout (phones / tablets under 1024px)

Follow these conventions for future student UI so Phase 1 bottom navigation stays usable:

- **Gutters and padding:** about 16px page gutters; 12–16px card padding. Prefer content-driven heights — do not invent fixed heights that clip text or enlarge empty fields.
- **Typography:** keep the portal sans-serif stack. Body copy readable; form inputs at **16px** (avoids iOS focus zoom).
- **Touch targets:** primary controls and bottom-nav items at least ~44px tall.
- **Shell:** bottom nav is primary (Home / Subjects / Help / Profile). Top bar shows page title plus compact theme, language, tutorial and account controls on phones; desktop keeps the same affordances at full size.
- **Cards:** avoid card-in-card nesting where a single surface works. Whole-row links instead of nested “View …” text when the row is already one link.
- **Flex traps:** never put `flex: 1` / `flex-grow` on a column-stacked search field or similar chrome — that vertically inflates the control.
- **Filters:** prefer horizontal scroll for chip rows on narrow screens rather than wrapping into tall blocks.
- **Chrome clearance:** main content padding must clear the bottom nav + safe area; tour sheets and sticky composers must sit above the nav (`--student-bottom-nav-height`).
- **Preserve desktop:** mobile rules stay in scoped CSS modules / media queries. Do not fork pages or duplicate interactive trees just for phones.

## Environment variables

- `NEXT_PUBLIC_*` values may be read in the browser.
- `SUPABASE_SERVICE_ROLE_KEY` is server-only and must never use a `NEXT_PUBLIC_` prefix.

## Roles

- Stored roles are `student` and `admin` only.
- Public access means unauthenticated access, not a database role.
- Registration metadata must never include or assign `role`.
- `/student` and `/admin` layouts must call server-side `requireStudent()` or `requireAdmin()`, except the unlisted public `/admin/login` page.
- Session refresh lives in `src/proxy.ts`. Role checks must still run in server layouts.

## Authentication

- See `docs/architecture/authentication.md` for Supabase settings and first-admin setup (`npm run admin:setup`).

## Migrations

- Name new files `timestamp_NNN_description.sql`.
- Keep already applied filenames unchanged.
- The numbered index is `docs/database/migrations.md`.
