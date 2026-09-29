# Student objective practice (untimed)

## Scope delivered

Subject detail → practice setup → answer objective questions → submit → results /
explanations → dashboard resume + completed activity.

Theory practice, AI marking, timed mocks, payments UI and admin dashboards are
out of scope.

## Entitlement decision

Live attempt RPCs call `public.has_active_entitlement(auth.uid())` (existing
subscriptions rule: `status in ('trial','active')` and window contains `now()`).

**No free access, trial auto-activation, prices or limits were invented.**

If a student has no trial/active subscription row:

- Setup still loads availability counts (active student).
- Start / save / submit return `PRACTICE_NOT_ENTITLED`.
- UI shows the not-entitled message.

**Live testing blocker:** insert a `subscriptions` row for the test student
against the Trial (or a paid) plan with `status = 'trial'` or `'active'` and a
valid `starts_at` / `expires_at` window. Product still needs a supported way for
students to obtain that entitlement (trial start / payment) in a later stage.

## Content blocker

Live DB has no seeded published objective questions (by design). For live
testing, publish approved objective questions (with options and exactly one
correct option) under active subjects/topics via the admin CMS.

Isolated fixtures: `/dev/student-practice` (setup → session → results) use an
in-memory/sessionStorage bank that is **never** written to the live database.

## Migration `011`

File: `supabase/migrations/20260921170000_011_student_objective_practice.sql`

**Do not apply remotely until 009/010 history is verified and local SQL tests pass.**

Effects:

- Adds `exam_attempts.client_request_id` + `practice_setup` (idempotent start).
- Adds `attempt_answers.selection_revision` + `selection_snapshot` (monotonic
  conflict control; clear keeps the row). Drops draft `client_selection_at`.
- RPCs (SECURITY DEFINER, empty `search_path`, execute for `authenticated` only):
  - `student_has_active_entitlement()`
  - `student_objective_practice_availability(subject, topic?)`
  - `student_start_objective_practice(...)`
  - `student_get_objective_practice(attempt)`
  - `student_save_objective_answer(..., selection_revision)`
  - `student_clear_objective_answer(..., selection_revision)`
  - `student_submit_objective_practice(attempt)`
- Does **not** grant students SELECT on `questions` / `question_options`.
- Snapshots freeze question text/options under row locks; keys/explanations stay
  in `attempt_answer_keys` until after submit.
- Answers store `selection_snapshot` only (`selected_option_id` left null).

See also: `docs/student-objective-practice-hardening.md` and
`docs/student-objective-practice-sql-verification.sql`.

### Deploy after verifying 009/010 history

1. Confirm remote function defs for 009/010 match local files (or that 010 is applied).
2. Record `20260921150000` / `20260921160000` only when verified.
3. Apply `011` on an **isolated** DB first; run the SQL verification harness.
4. Do **not** mark 011 applied on remote until objects match the local file.

## Marking rule (objective practice)

One point per correct answer; zero for incorrect or unanswered; no negative
marking. Percentage = score / maximum × 100.

## Dashboard metrics (unchanged definitions)

| Metric | Definition |
| --- | --- |
| Completed sessions | `exam_attempts` with `submitted` / `auto_submitted` |
| Questions answered | `attempt_answers` with `answered_at` set |
| Average score | Mean of non-null `percentage` on completed attempts |
| Resume CTA | Latest `in_progress` practice attempt for the student |
| Recent activity | Last five completed attempts → results links |

Unfinished attempts do not inflate completed-session counts.

## Security notes

- Pre-submit payloads omit correct flags and explanations.
- Option IDs must belong to the attempt question snapshot.
- Another student’s attempt ID → not found / forbidden.
- Client-supplied scores are never accepted.
- Do not cache question banks in service workers / localStorage for live content
  (fixtures may use sessionStorage in `/dev` only).

## Answer checking (migration 019, local only)

The session now checks one answer at a time: the student picks, presses **Check answer**, and sees
correct / incorrect plus the approved explanation for that question only. Checked answers are final
and count once (server-side lock + idempotent check). Reload resumes on the first unchecked question
with earlier feedback. Unchecked questions count as unanswered at finish.

Manual apply steps, verification SQL and rollback: `docs/019-practice-feedback-runbook.md`.
Isolated database harness: `node scripts/local-practice-verify/run.mjs` (add `--skip-018` to test
without 018).

## Limitations

- Questions and explanations use the shared content renderer (same as the admin preview). It covers
  a defined subset of LaTeX-style notation; anything else is shown as its raw source (see
  `src/lib/content/math-samples.ts`). No images yet.
- Top-level Practice nav remains unavailable (entry is from subject detail).
- Save/clear RPCs remain for compatibility; the UI checks answers instead of saving picks.
- Live end-to-end needs 019 applied, an entitlement row and published questions.
