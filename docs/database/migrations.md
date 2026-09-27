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
| 014 | `20260924140000_014_student_support_tickets.sql` | Student ticket create/reply RPCs only; UID rate limits; idempotency; RLS hide internals (**manually applied** remotely) |
| 015 | `20260925120000_015_admin_support_inbox.sql` | Admin update/reply RPCs, inbox indexes, revoke direct staff writes (**manually applied** remotely) |
| 016 | `20260925140000_016_student_ticket_reads.sql` | Per-reply student read receipts + unread aggregates (local / review only) |
| 017 | `20260925180000_017_student_subject_pins.sql` | Student pinned catalogue subjects (max 6); own-row RLS; pin/unpin RPCs (local / review only) |

Local SQL verification for 011 (embedded Postgres, not remote):  
`node scripts/local-011-verify/run.mjs` — see `docs/local-supabase-verification.md`.

Before remote 011: run `docs/remote-009-010-inspection.sql` (read-only). Apply 012 only when grants need repair. Do not mark migrations applied without verification. See `docs/student-objective-practice.md`.

Remote state (2026-09-27 read-only inventory): the 013, 016 and 017 schema is present on the live project, applied manually outside the CLI. Their history rows are unconfirmed; see `docs/verification/018-remote-preflight.sql` (Q1, Q2). The "local / review only" notes below describe how each file was prepared.

Migration 013 is prepared locally for review. Do not apply it remotely until reviewed. It adds avatar storage policies, an ownership trigger on `avatar_path`, and allowlists `avatar_path` on student profile updates. Auth/login queries do not select `avatar_path`, so pre-013 remotes keep working with initials.

Migration 014 was **manually applied** on the remote project. Students create/reply only via security-definer RPCs; authenticated INSERT on `support_tickets` is revoked; student reply INSERT is RPC-only after 015; rate limits key off `auth.uid()` with fixed allowances; internal notes stay hidden from students. Historical ticket subject/description text is left unchanged; new length rules are enforced only inside the write RPCs. `pgcrypto` is installed into schema `extensions`.

Isolated DB verify for 014 (embedded Postgres, not remote):

```powershell
cd scripts\local-014-support-verify
npm install
node run.mjs
```

Last local run: **52/52 PASS**.

Migration 015 was **manually applied** on the remote project. It adds authoritative admin RPCs (`admin_update_support_ticket`, `admin_reply_to_support_ticket`), inbox indexes, and revokes direct authenticated UPDATE/INSERT on tickets/replies so staff writes cannot bypass reopen and internal-note rules. Student RPCs and rate limits are unchanged. User-confirmed: public admin replies are visible to students; internal notes remain private.

Isolated DB verify for 015:

```powershell
cd scripts\local-015-admin-support-verify
npm install
node run.mjs
```

Last local run: **40/40 PASS** (student↔admin workflow, post-lock identical-reply races, stale distinct edits, inactive admin / student / anon denial, exactly one audit per successful write with no retry duplicates, internal-note isolation, closed reopen, direct-write denial).

Migration 016 is prepared locally for review. **Do not apply it remotely until explicitly requested.** It adds `support_ticket_reply_reads` (per displayed public staff reply ID), plus `student_unread_support_ticket_count`, `student_support_ticket_activity` (max 50 ticket IDs), and `student_mark_support_ticket_read(ticket_id, reply_ids[])`. Unread means tickets with at least one public staff reply ID not yet recorded — never internal notes, student replies, or `support_tickets.updated_at`. Timestamp watermarks are intentionally not used.

Isolated DB verify for 016:

```powershell
cd scripts\local-016-ticket-reads-verify
npm install
node run.mjs
```

Last local run: **40/40 PASS**.

Migration 017 is prepared locally for review. **Do not apply it remotely until explicitly requested.** It adds `student_subject_pins` (text[] of Ghana WASSCE catalogue slugs, max 6) with own-row select RLS and security-definer `student_list_pinned_subjects` / `student_pin_subject` / `student_unpin_subject` RPCs. Direct authenticated writes are revoked. Invalid slugs and a seventh pin are rejected.

Isolated DB verify for 017:

```powershell
cd scripts\local-017-pins-verify
npm install
node run.mjs
```

(Uses sibling embedded-postgres installs when local hydrate is unavailable.)

Last local run: **11/11 PASS** (slug validation, pin/unpin, idempotent duplicate, six-pin limit, account isolation, RLS hide, direct INSERT denied). Migration 017 remains **unapplied** on the remote project.

Isolated grants/Storage check for 013 (embedded Postgres, not remote):

```powershell
cd scripts\local-013-grants-verify
npm install
node run.mjs
```

Confirms: pre-013 column UPDATE grants are preserved after `REVOKE UPDATE ON TABLE` + re-grant; `avatar_path` is additive; Storage policies for `student-avatars` are own-folder only.

001–004 are already applied. Apply 005, 006 and 007 in the Supabase SQL Editor before using Stage 4 question save and the public Contact us form.

Admin support inbox lives at `/admin/support` (staff replies via migration 015 RPCs). Owners can still read public contact enquiries in the SQL Editor after 007:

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
