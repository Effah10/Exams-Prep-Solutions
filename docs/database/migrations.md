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
| 007 | `20260918180000_007_contact_enquiries.sql` | Public contact enquiries, RLS and durable rate-limit RPC |
| 008 | `20260921140000_008_student_onboarding.sql` | Student onboarding / tour progress |
| 009 | `20260921150000_009_student_content_summaries.sql` | Published content summary RPCs (manual apply) |
| 010 | `20260921160000_010_harden_student_content_summaries.sql` | Harden summary RPCs (manual apply pending) |
| 011 | `20260921170000_011_student_objective_practice.sql` | Untimed objective practice attempt RPCs |
| 012 | `20260922170000_012_repair_student_content_summary_grants.sql` | Repair EXECUTE grants if 010 grant was corrupted |
| 013 | `20260922180000_013_student_avatars.sql` | `profiles.avatar_path` + owner trigger + private `student-avatars` Storage bucket (local / review only) |
| 014 | `20260924140000_014_student_support_tickets.sql` | Student ticket create/reply RPCs only; UID rate limits; idempotency; RLS hide internals (local / review only) |

Local SQL verification for 011 (embedded Postgres, not remote):  
`node scripts/local-011-verify/run.mjs` — see `docs/local-supabase-verification.md`.

Before remote 011: run `docs/remote-009-010-inspection.sql` (read-only). Apply 012 only when grants need repair. Do not mark migrations applied without verification. See `docs/student-objective-practice.md`.

Migration 013 is prepared locally for review. Do not apply it remotely until reviewed. It adds avatar storage policies, an ownership trigger on `avatar_path`, and allowlists `avatar_path` on student profile updates. Auth/login queries do not select `avatar_path`, so pre-013 remotes keep working with initials.

Migration 014 is prepared locally for review. Do not apply it remotely until explicitly requested. Students create/reply only via security-definer RPCs; authenticated INSERT on `support_tickets` is revoked; reply INSERT is admin-only; rate limits key off `auth.uid()` with fixed allowances; all policies on both tables are dropped and recreated so internal notes stay hidden. Historical ticket subject/description text is left unchanged; new length rules are enforced only inside the write RPCs. `pgcrypto` is installed into schema `extensions` and called as `extensions.digest` / `extensions.gen_random_bytes`.

**014 remote prerequisites (when approved):**
1. Deploy app code that calls `student_create_support_ticket` / `student_reply_to_support_ticket` with `client_submission_id` **before or with** the migration (current `ticket-actions.ts` already does).
2. Ensure the `extensions` schema can host `pgcrypto` (migration creates schema + extension).
3. Preflight inside 014 backfills unique `reference` / `client_submission_id` only — it does **not** rewrite subjects, descriptions, or reply bodies.
4. Confirm migration history reconciliation for 009–013 first; do not hand-insert `schema_migrations` rows.
5. After apply: spot-check as active student (RPC create/reply), inactive student (denied), admin (internal note insert + select), and confirm students cannot `INSERT` tickets/replies directly.

Isolated DB verify (embedded Postgres, not remote):

```powershell
cd scripts\local-014-support-verify
npm install
node run.mjs
```

Last local run: **52/52 PASS**.

Isolated grants/Storage check for 013 (embedded Postgres, not remote):

```powershell
cd scripts\local-013-grants-verify
npm install
node run.mjs
```

Confirms: pre-013 column UPDATE grants are preserved after `REVOKE UPDATE ON TABLE` + re-grant; `avatar_path` is additive; Storage policies for `student-avatars` are own-folder only.

001–004 are already applied. Apply 005, 006 and 007 in the Supabase SQL Editor before using Stage 4 question save and the public Contact us form.

Until an admin support screen exists, the owner can read new enquiries in the SQL Editor after 007 is applied:

```sql
select
  reference,
  created_at,
  locale,
  topic,
  full_name,
  email,
  message,
  transaction_reference,
  page_or_question_ref,
  user_id
from public.contact_enquiries
order by created_at desc;
```

Do not query this table from the browser with the anon key. Do not grant `anon` or `authenticated` insert, update or delete.
