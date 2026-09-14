# Exam Preparation Solutions Platform

WASSCE exam preparation platform for TabTech Systems.

This repository currently contains Stages 1 to 4: foundation, database, authentication and admin content management (subjects, topics and questions).

## Stack

- Next.js App Router
- TypeScript
- Tailwind CSS
- Supabase authentication and session handling
- Zod environment validation

## Local setup

1. Copy `.env.example` to `.env.local`.
2. Add the real Supabase values when they are available.
3. Apply any new files in `supabase/migrations/` in the Supabase SQL editor, in filename order. See `docs/database/migrations.md`.
4. Install dependencies with `npm install`.
5. Run `npm run dev`.

`SUPABASE_SERVICE_ROLE_KEY` is server-only. Do not expose it through a `NEXT_PUBLIC_` variable.

Database schema, RLS and entitlement rules are documented in `docs/database`. Authentication settings, localhost and production redirect URLs, default email templates and first-admin promotion are in `docs/architecture/authentication.md`.

## Scripts

- `npm run dev` — start the development server
- `npm run lint` — run ESLint
- `npm run test` — run focused authentication unit tests
- `npm run build` — create a production build
