# Project progress notes

Last updated: 2026-09-22

## Database / migrations

- **Migrations 009–012 were manually applied** on the remote project (content summaries, hardening, grant repair, objective practice).
- **Migration history reconciliation remains outstanding** — confirm `supabase_migrations.schema_migrations` versions match the applied objects before further remote applies. Do not hand-insert history rows.
- **Objective practice (011) passed isolated database tests** (`scripts/local-011-verify/run.mjs`, 27/27). Live Supabase was not used for that harness.

## Content / live practice

- The client has **not supplied questions yet**. Content entry and **live practice verification are deferred** until those documents arrive.
- **Live practice verification remains pending** published content **and** an authorised test entitlement (trial/active subscription row).
- **Keep synthetic questions confined to development fixtures** (`/dev/student-practice`, fixture banks). Do **not** publish placeholder questions or bypass subscription / entitlement checks.

## Student product status (selected)

| Area | Status |
| --- | --- |
| Shared Ghana catalogue / subjects | Delivered |
| Untimed objective practice (UI + RPCs) | Delivered; live verify deferred |
| Student Profile & Settings | In progress / this stage |
| Theory practice, mocks, payments, AI | Out of scope for current stage |

## Must not change

- RLS, role/`is_active` protections, and entitlement gates stay in force.
- Changing `profiles.country_code` must not filter the shared Ghana-based catalogue.
