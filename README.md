# Exam Preparation Solutions Platform

WASSCE exam preparation platform for TabTech Systems.

This repository currently contains the Stage 1 application foundation and the Stage 2 database schema.

## Stack

- Next.js App Router
- TypeScript
- Tailwind CSS
- Supabase clients prepared, not connected
- Zod environment validation

## Local setup

1. Copy `.env.example` to `.env.local`.
2. Add the real Supabase values when they are available.
3. Install dependencies with `npm install`.
4. Run `npm run dev`.

`SUPABASE_SERVICE_ROLE_KEY` is server-only. Do not expose it through a `NEXT_PUBLIC_` variable.

Database schema, RLS and entitlement rules are documented in `docs/database`.

## Scripts

- `npm run dev` — start the development server
- `npm run lint` — run ESLint
- `npm run build` — create a production build
