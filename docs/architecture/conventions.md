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
