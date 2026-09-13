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

## Environment variables

- `NEXT_PUBLIC_*` values may be read in the browser.
- `SUPABASE_SERVICE_ROLE_KEY` is server-only and must never use a `NEXT_PUBLIC_` prefix.

## Roles

- Stored roles are `student` and `admin` only.
- Public access means unauthenticated access, not a database role.
