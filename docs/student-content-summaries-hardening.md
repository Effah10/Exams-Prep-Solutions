# Harden student content summary RPCs (010)

## Why

Migration `009` allowed any authenticated `auth.uid()` to execute the summary RPCs
and counted published questions even when their topic was inactive. `topic_count`
also meant “all active topics”, which did not match “published topics” UI wording.

## Schema facts (inspected)

- `public.is_active_student()` (foundation migration) is:

  ```sql
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'student'
      and is_active = true
  );
  ```

  It is itself `SECURITY DEFINER` with `search_path = public`. When 010’s
  summary RPCs call `public.is_active_student()`, `auth.uid()` still reflects
  the **invoking** session/JWT (not the definer owner), so the gate correctly
  requires the caller’s profile to be role `student` and `is_active = true`.
- `public.questions.topic_id` is **`NOT NULL`** with `references public.topics
  (id) on delete restrict`. Topicless questions cannot exist; 010’s
  `inner join` on active topics therefore only drops published questions under
  **inactive** topics (intentional), not a silent change for null topic rows.
- `public.subjects` has **no** `country_code` and there is **no**
  `subject_countries` (or similar) table.
- Candidate country lives on `public.profiles.country_code` only (student
  identity). The app serves the shared Ghana WASSCE catalogue to all supported
  WAEC countries — see `docs/student-shared-ghana-content.md`.

## Product decision (shared Ghana bank)

See `docs/student-shared-ghana-content.md`.

Students from GH, NG, SL, LR and GM share one Ghana-based catalogue and learning
bank. **Do not** add a subject↔country eligibility table for this bank.
`profiles.country_code` remains the student’s own country (identity), not a
content ACL. Shared catalogue access does not bypass entitlements, RLS or
answer protection.

The summary RPCs stay gated on `public.is_active_student()` only.

## What 010 changes

File: `supabase/migrations/20260921160000_010_harden_student_content_summaries.sql`

1. Require `public.is_active_student()`.
2. `set search_path = ''` with fully qualified `public.*` / `auth` via helpers.
3. Exclude published questions whose topic is inactive from objective/theory counts.
4. Define `topic_count` as **active topics with ≥1 published question**.
5. Revoke execute from `public` and `anon`; grant to `authenticated` only.
6. Preserve admin-only SELECT on `questions` (RPCs remain SECURITY DEFINER aggregates).

## Apply after review (do not auto-apply)

```bash
# After confirming remote 009 matches local 009 (see history section):
npx supabase db push
# or run 010 in the SQL Editor
```

## SQL Editor verification (CLI unavailable)

Run these in order. Do **not** insert into
`supabase_migrations.schema_migrations` (or run `migration repair`) unless the
remote objects match that migration’s complete SQL.

### Step 1 — Confirm `is_active_student`

```sql
select pg_get_functiondef('public.is_active_student()'::regprocedure);
```

Confirm: `auth.uid()`, `role = 'student'`, `is_active = true`,
`SECURITY DEFINER`, and grants still allow `authenticated` to execute it.

### Step 2 — Snapshot current summary RPCs + grants (pre-010)

```sql
select pg_get_functiondef('public.student_published_subject_counts()'::regprocedure);
select pg_get_functiondef('public.student_published_topic_counts(uuid)'::regprocedure);

select grantee, privilege_type, routine_name
from information_schema.routine_privileges
where specific_schema = 'public'
  and routine_name in (
    'student_published_subject_counts',
    'student_published_topic_counts'
  )
order by routine_name, grantee;
```

Compare the function bodies and grants to local `009`. Only if they match
**completely** may you later record `20260921150000` as applied.

### Step 3 — List migration history (read-only)

```sql
select *
from supabase_migrations.schema_migrations
order by version;
```

Note whether `20260921150000` / `20260921160000` are present. Absence of a
row is expected when SQL was pasted manually.

### Step 4 — Confirm `questions.topic_id` constraints

```sql
select is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'questions'
  and column_name = 'topic_id';
-- Expect: NO
```

### Step 5 — Apply 010 only after review

Paste / run `20260921160000_010_harden_student_content_summaries.sql` in the
SQL Editor. Then re-run Step 2 and confirm:

- bodies match local `010`
- `search_path` is empty
- `is_active_student()` is referenced
- `anon` / `PUBLIC` have no `EXECUTE`; `authenticated` does

### Step 6 — Behaviour checks (roles)

| Caller | Expectation |
| --- | --- |
| `anon` | **permission denied** (EXECUTE revoked) |
| authenticated inactive student | **no rows** |
| authenticated admin | **no rows** |
| authenticated active student | aggregate rows |

### Step 7 — Record history only after verified apply

- Record `20260921150000` **only** if Step 2 (pre-010) matched local `009`
  completely, or you have otherwise verified the original remote 009 apply.
- Record `20260921160000` **only** after Step 5 confirms remote matches local
  `010` completely.
- Prefer CLI `migration repair` when available; without CLI, insert history
  rows only under your team’s documented checksum policy — never mark
  unverified SQL as applied.

## Verification results (local — do not treat as remote apply)

### Fixture / unit (app repo)

```text
npm test  → subjects-counts.test.ts + subjects-filter.test.ts pass
  - topicCount > 0 alone → has_content
  - all zeros → no_content (not counts_unavailable)
  - RPC error/missing → counts_unavailable
```

### Fixture UI (`/dev/student-subjects`, no auth)

- Catalogue: English shows published-question availability; maths shows no content.
- Detail `?slug=english-language`: **“1 published topic · 12 objective questions · 3 theory questions”**.

### Live UI (`/student/subjects`)

- Unauthenticated browser refresh redirects to login (`/login?next=/student/subjects`).
- Authenticated live count checks require a signed-in student session after **010 is applied**.

### Live RPC matrix

Run `docs/student-content-summaries-live-checks.sql` in the SQL Editor **after** applying 010.
Until then, remote still has 009 behaviour (`auth.uid()` only; inactive-topic questions counted; `topic_count` = all active topics).

| Scenario | Expected after 010 |
| --- | --- |
| anon / no JWT | **permission denied** (EXECUTE revoked) |
| authenticated inactive student | empty rows |
| authenticated admin | empty rows |
| active student | aggregates for active subjects |
| inactive topic | questions excluded; topic omitted from `topic_count` |
| unpublished questions | excluded |
| “other country” subject id | **same aggregates** — shared Ghana bank; country is not a content ACL |

### Migration history

Use the SQL Editor steps above. Do not mark migrations applied until remote
definitions match the corresponding local files completely.

