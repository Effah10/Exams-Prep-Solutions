-- 012: Repair student content summary EXECUTE grants (tracked).
-- Why: local 010 briefly contained a corrupted identifier
--   public.student_published_subject_coun   ts()
-- which would fail GRANT or leave authenticated without EXECUTE if that
-- statement was applied remotely. Editing an already-applied 010 file does
-- not re-run on remote; this migration is the durable repair.
--
-- Safe / idempotent: revoke + grant only. Does not change function bodies.
-- Apply only after inspecting remote grants with
-- docs/remote-009-010-inspection.sql and confirming the repair is needed
-- (or as a no-op-safe assert before 011).

revoke all on function public.student_published_subject_counts() from public;
revoke all on function public.student_published_subject_counts() from anon;
revoke all on function public.student_published_topic_counts(uuid) from public;
revoke all on function public.student_published_topic_counts(uuid) from anon;

grant execute on function public.student_published_subject_counts() to authenticated;
grant execute on function public.student_published_topic_counts(uuid) to authenticated;
