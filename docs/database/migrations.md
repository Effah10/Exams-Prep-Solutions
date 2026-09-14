# Migrations

Files live in `supabase/migrations/`. Apply them in filename order.

Future files use `timestamp_NNN_description.sql`, where `NNN` is the next three-digit sequence (007 onward).

| # | File | Purpose |
|---|---|---|
| 001 | `20260913120000_enums_and_helpers.sql` | Enums and helper functions |
| 002 | `20260913120100_foundation_tables.sql` | Tables, constraints, indexes and triggers |
| 003 | `20260913120200_rls_and_grants.sql` | Row-level security, grants and policies |
| 004 | `20260913120300_seed_reference_data.sql` | Phase One subjects, plans and public settings |
| 005 | `20260914180000_005_protect_profile_privileges.sql` | Block client changes to `profiles.role` and `is_active` |
| 006 | `20260914180100_006_admin_save_question.sql` | Atomic admin save for a question and its options or marking points |

001–004 are already applied. Apply 005 and 006 in the Supabase SQL editor before using Stage 4 question save.
