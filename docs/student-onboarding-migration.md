# Student dashboard onboarding migration

## What it adds

Migration `supabase/migrations/20260921140000_008_student_onboarding.sql` creates
`public.student_onboarding` with per-user dashboard tour fields:

- `dashboard_tour_version`
- `invitation_seen_at`
- `tour_started_at`
- `tour_completed_at`
- `tour_dismissed_at`

RLS allows authenticated users to select/insert/update **only their own row**.
Profile privilege protections (`role` / `is_active`) are unchanged.

## Apply locally / hosted Supabase

From the repo root (with the Supabase CLI linked to your project):

```bash
npx supabase db push
```

Or apply the SQL file in the Supabase SQL editor if you manage migrations manually.

## After applying

1. Sign in as a student who has never seen the tour.
2. Open `/student/dashboard` — the welcome invitation should appear once.
3. Skip or finish the tour, refresh — it must not reopen automatically.
4. Use the top-bar “Getting started” control to replay from the beginning.
5. Sign in as a second student in the same browser — state must stay independent
   (database row + `localStorage` key `eps-onboarding:{userId}:dashboard-tour`).

## If the migration is not applied yet

The dashboard still loads. Tour progress falls back to account-scoped
`localStorage`. Server upserts fail quietly until the table exists.

## Fixture verification (no live database)

Development fixture: `/dev/student-dashboard`

- `?tour=welcome` — welcome invitation
- `?tour=1` — starts the spotlight tour
- Screenshots under `docs/screenshots/`:
  - `tour-welcome-invitation.png`
  - `tour-step-study-action.png`
  - `tour-step-subjects-desktop.png`
  - `tour-mobile-sheet.png`

## Live database verification

Requires the migration above, then a real student session on `/student/dashboard`
(invitation once, dismiss/complete persistence, manual replay, cross-account independence).
