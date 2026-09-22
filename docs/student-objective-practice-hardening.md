# Student objective practice — 011 hardening

## Corrected local SQL

File: `supabase/migrations/20260921170000_011_student_objective_practice.sql`

**Remote / production: not applied.**

### Fixes vs earlier draft

1. **Correct option** — eligibility and capture require ≥2 options and exactly
   one `is_correct`. Correct id + label come from the same locked row (no
   `max(uuid)`). Concurrent option edits are blocked with `FOR UPDATE` on
   question + option rows; `actualCount` must equal captured rows.
2. **Ordering** — `selection_revision bigint` (monotonic). Clear **updates**
   the row (`selection_snapshot = null`) instead of deleting. Save/clear reject
   `revision < 1`; stale `revision <= current` returns `ignoredStale` without
   mutating. No wall-clock timestamps.
3. **Attempt type** — every load/save/clear/submit/review path uses
   `student_practice_assert_attempt`: `mode = practice`, `exam_id is null`,
   `practice_setup.questionType = objective`, `practice_setup.untimed = true`.
4. **Submit** — requires `actualCount == question_count == key_count ≥ 1`,
   valid snapshots/keys, correct option present in frozen options. Missing keys
   raise `PRACTICE_ATTEMPT_INCONSISTENT` (no finalise). No `maximum_score = 1`
   fallback. `resultCounts` stored for stable refresh; duplicate submit returns
   the same payload.
5. **FK-safe answers** — `selected_option_id` left `null`; answers store
   `selection_snapshot` only so live option deletes cannot break saves.
6. **Grants** — RPCs `revoke` from `public`/`anon`, `grant execute` to
   `authenticated` only. Internal helpers not executable by clients.

## RLS / grants inspection (foundation `006` / RLS migration)

| Table | Student grants | Policies |
| --- | --- | --- |
| `exam_attempts` | `SELECT` only | own or admin |
| `attempt_questions` | `SELECT` only | own attempt or admin |
| `attempt_answers` | `SELECT` only | own or admin |
| `attempt_answer_keys` | `SELECT` only | own **and** attempt submitted / auto_submitted |

Students cannot `INSERT`/`UPDATE`/`DELETE` these tables directly, so they
cannot set `status` / scores / marks via PostgREST. Keys are unreadable before
submit (RLS). Mutations go only through SECURITY DEFINER RPCs.

## SQL execution status

**Verified locally (2026-09-22)** via isolated embedded Postgres
(`scripts/local-011-verify/run.mjs`) — **27/27 checks passed**.

Live / remote Supabase was **not** touched. Remote 011 remains unapplied.

Harness covered: start, save, clear, delayed stale save, same-revision conflict,
resume (keys hidden), submit + duplicate submit (stable scores), cross-student,
mock/incompatible attempt, missing keys (reject + not finalised), RLS deny
status/score writes, availability excludes invalid correct-option counts,
snapshot/key consistency, `actualCount` match, snapshot-only answers
(`selected_option_id` null), cleared rows not counted in answered dashboard metric.

Official full Supabase stack still needs Docker Desktop + WSL2 (see
`docs/local-supabase-verification.md`).

## Remaining limitations

1. Embedded Postgres uses auth stubs (`auth.uid` / roles), not GoTrue.
2. Concurrent admin edit race is covered by locks + availability exclusion;
   full two-session lock contention timing is not simulated beyond that.
3. Confirm remote 009/010 history before any remote apply of 011.
4. Product entitlement path (trial/payment) still later.
