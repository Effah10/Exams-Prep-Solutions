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
