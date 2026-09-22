-- Objective practice 011 — isolated SQL verification harness.
-- Apply ONLY against a local/test database that already has foundation + 008–010.
-- Do NOT run against production / remote.
--
-- Status on this workstation (2026-09-21): UNVERIFIED — no docker, psql, or
-- supabase CLI available to execute these statements.

begin;

-- ---------------------------------------------------------------------------
-- 0) Preconditions (fill these UUIDs from your fixture seed)
-- ---------------------------------------------------------------------------
-- :student_a, :student_b — active students with entitlement for A only
-- :subject_id, :topic_id — published subject/topic with >=2 valid objective Qs
-- Each question must have >=2 options and exactly one is_correct.

-- Example session variables (replace):
-- select set_config('app.student_a', '<uuid>', true);
-- select set_config('app.subject_id', '<uuid>', true);

-- ---------------------------------------------------------------------------
-- 1) Grants / RLS smoke (as authenticated student role)
-- ---------------------------------------------------------------------------
-- Expect: SELECT own exam_attempts / attempt_questions / attempt_answers OK.
-- Expect: SELECT attempt_answer_keys DENIED while status = in_progress.
-- Expect: INSERT/UPDATE/DELETE on all four tables DENIED for authenticated.

-- set local role authenticated;
-- set local request.jwt.claim.sub = current_setting('app.student_a');
-- select * from public.exam_attempts where student_id = auth.uid() limit 1; -- ok
-- update public.exam_attempts set objective_score = 999 where student_id = auth.uid(); -- fail
-- insert into public.attempt_answers (...); -- fail
-- select * from public.attempt_answer_keys limit 1; -- empty/denied pre-submit

-- ---------------------------------------------------------------------------
-- 2) Start → save → clear → delayed stale save → resume → submit → refresh
-- ---------------------------------------------------------------------------
-- set role / jwt to student_a
-- select public.student_start_objective_practice(
--   current_setting('app.subject_id')::uuid,
--   null,
--   2,
--   gen_random_uuid()
-- ) as start_payload;

-- Capture attempt_id, attempt_question_id, option ids from start_payload.

-- select public.student_save_objective_answer(attempt_id, aq_id, option_id, 1);
-- select public.student_clear_objective_answer(attempt_id, aq_id, 2);
-- -- Delayed stale save must be ignored (selection stays cleared, rev stays 2):
-- select public.student_save_objective_answer(attempt_id, aq_id, option_id, 1);
-- Expect: ignoredStale=true, selection=null, selectionRevision=2

-- select public.student_get_objective_practice(attempt_id); -- resume, no keys

-- select public.student_submit_objective_practice(attempt_id) as submit_a;
-- select public.student_submit_objective_practice(attempt_id) as submit_b;
-- Expect: submit_a scores == submit_b scores and counts identical

-- select public.student_get_objective_practice(attempt_id); -- review + same counts

-- ---------------------------------------------------------------------------
-- 3) Duplicate start (same client_request_id)
-- ---------------------------------------------------------------------------
-- select public.student_start_objective_practice(subject, null, 2, :req);
-- select public.student_start_objective_practice(subject, null, 2, :req);
-- Expect: same attemptId

-- ---------------------------------------------------------------------------
-- 4) Cross-student + incompatible types
-- ---------------------------------------------------------------------------
-- As student_b: student_get_objective_practice(student_a_attempt) → PRACTICE_NOT_FOUND
-- Insert mock/exam-backed attempt for student_a; call get/save/submit →
--   PRACTICE_INCOMPATIBLE_ATTEMPT

-- ---------------------------------------------------------------------------
-- 5) Missing keys / invalid correct-option counts
-- ---------------------------------------------------------------------------
-- Delete one attempt_answer_keys row mid-attempt (service role) then submit →
--   PRACTICE_ATTEMPT_INCONSISTENT (must NOT finalise)
-- Publish a question with 0 or 2+ correct options; start must exclude it or
--   raise PRACTICE_QUESTION_INVALID / PRACTICE_NO_QUESTIONS / CAPTURE_MISMATCH

-- ---------------------------------------------------------------------------
-- 6) Concurrent content edits during start
-- ---------------------------------------------------------------------------
-- Begin txn A: start practice (holds FOR UPDATE on questions/options).
-- Concurrent admin update of option text/correct flags must not produce a
-- snapshot whose correctOptionId is absent from options, nor actualCount
-- mismatch. Abort partial captures via PRACTICE_CAPTURE_MISMATCH /
-- PRACTICE_QUESTION_INVALID.

-- ---------------------------------------------------------------------------
-- 7) selected_option_id FK safety
-- ---------------------------------------------------------------------------
-- After save, assert attempt_answers.selected_option_id is null and
-- selection_snapshot.optionId equals the frozen snapshot option id.
-- Delete/repoint live question_options row; save against snapshot still works.

rollback; -- keep harness non-destructive when run as a script skeleton
