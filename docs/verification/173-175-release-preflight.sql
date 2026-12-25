-- 173–175 production preflight and post-apply checks: READ-ONLY.
-- Every statement below is a SELECT. Nothing is created, altered, granted, recorded or deleted.
-- The SQL Editor shows only the last result of a multi-statement run, so highlight
-- and run each numbered block on its own, and keep the output of each.
-- No result contains student names, emails or answers.

-- ===========================================================================
-- PART 1 — BEFORE applying 173 (expected values assume the 172 baseline)
-- ===========================================================================

-- P1. Migration history near this release.
--     Expected: no row for 20261224120000, 20261225120000 or 20261226120000.
--     172 (20261223120000) appears only if it was recorded when it was applied.
select version, name
from supabase_migrations.schema_migrations
where version >= '20261220000000'
order by version;

-- P2. New objects must not exist yet. Expected: 0 rows.
select table_name, column_name
from information_schema.columns
where table_schema = 'public'
  and ((table_name = 'exam_papers' and column_name in ('source_classification', 'candidate_category', 'exam_version', 'structure'))
    or (table_name = 'exam_paper_questions' and column_name = 'passage_id')
    or (table_name = 'import_batches' and column_name = 'exam_component'));

-- P3. Function and table signatures. Expected: true, false, null, null, true.
select
  to_regprocedure('public.student_start_past_paper(uuid,uuid,uuid)') is not null as start_3_args_present,
  to_regprocedure('public.student_start_past_paper(uuid,uuid,uuid,text)') is not null as start_4_args_present,
  to_regclass('public.exam_paper_passages') as passages_table,
  to_regclass('public.attempt_passages') as attempt_passages_table,
  to_regprocedure('extensions.digest(bytea,text)') is not null as pgcrypto_digest_available;

-- P4. Current identity index. Expected: the definition already reported (subject, body,
--     examination, year, session, country, paper number; partial on non-null body,
--     examination, year, country and paper number).
select indexdef from pg_indexes where schemaname = 'public' and indexname = 'exam_papers_identity_idx';

-- P5. Duplicates under the replacement identity index. Expected: 0 rows.
--     (Candidate category and version are blank for every existing row, so this is the
--     current key; a row here would make 174 fail and roll back.)
select subject_id, lower(coalesce(trim(exam_body), '')) as exam_body, lower(coalesce(trim(examination), '')) as examination,
       coalesce(year::integer, 0) as year, coalesce(session, '') as session, coalesce(country_code, '') as country,
       lower(coalesce(trim(paper_number), '')) as paper_number, count(*) as papers
from public.exam_papers
where exam_body is not null and examination is not null and year is not null
  and country_code is not null and paper_number is not null
group by 1, 2, 3, 4, 5, 6, 7
having count(*) > 1;

-- P6. Papers by type and status. Expected (owner baseline): objective 2 draft / 21 published /
--     3 archived; theory 3 published / 2 archived; mixed 1 draft / 4 published / 5 archived.
select paper_type, status, count(*) from public.exam_papers group by 1, 2 order by 1, 2;

-- P7. Staff Full exam pairing audit. Read every row.
--     shown_after_175 = false means the pairing is KEPT in the table but no longer offered to
--     students, because the two papers record different sittings. Nothing is deleted.
select
  fp.id as pairing_id,
  s.name as subject,
  o.year as objective_year, t.year as theory_year,
  o.session as objective_session, t.session as theory_session,
  o.exam_body as objective_body, t.exam_body as theory_body,
  o.examination as objective_exam, t.examination as theory_exam,
  o.country_code as objective_country, t.country_code as theory_country,
  o.status as objective_status, t.status as theory_status,
  (o.paper_type = 'objective' and t.paper_type = 'theory' and o.subject_id = t.subject_id) as types_and_subject_ok,
  (o.session is not distinct from t.session) as same_session,
  (o.year is null or t.year is null or o.year = t.year) as no_year_conflict,
  (nullif(lower(trim(o.exam_body)), '') is null or nullif(lower(trim(t.exam_body)), '') is null
    or lower(trim(o.exam_body)) = lower(trim(t.exam_body))) as no_body_conflict,
  (nullif(lower(trim(o.examination)), '') is null or nullif(lower(trim(t.examination)), '') is null
    or lower(trim(o.examination)) = lower(trim(t.examination))) as no_examination_conflict,
  (nullif(lower(trim(o.country_code)), '') is null or nullif(lower(trim(t.country_code)), '') is null
    or lower(trim(o.country_code)) = lower(trim(t.country_code))) as no_country_conflict,
  (o.paper_type = 'objective' and t.paper_type = 'theory' and o.subject_id = t.subject_id
    and o.session is not distinct from t.session
    and (o.year is null or t.year is null or o.year = t.year)
    and (nullif(lower(trim(o.exam_body)), '') is null or nullif(lower(trim(t.exam_body)), '') is null
      or lower(trim(o.exam_body)) = lower(trim(t.exam_body)))
    and (nullif(lower(trim(o.examination)), '') is null or nullif(lower(trim(t.examination)), '') is null
      or lower(trim(o.examination)) = lower(trim(t.examination)))
    and (nullif(lower(trim(o.country_code)), '') is null or nullif(lower(trim(t.country_code)), '') is null
      or lower(trim(o.country_code)) = lower(trim(t.country_code)))) as shown_after_175
from public.exam_paper_full_exam_pairs fp
join public.exam_papers o on o.id = fp.objective_paper_id
join public.exam_papers t on t.id = fp.theory_paper_id
join public.subjects s on s.id = o.subject_id
order by shown_after_175, s.name, o.year;

-- P8. In-progress attempts (counts only). Expected: 4 in total, matching the baseline.
--     Do not modify these attempts. A paired attempt waiting in the break keeps working.
select learning_mode, section_mode, coalesce(active_section, '-') as active_section,
       (follow_on_paper_id is not null) as paired_full_exam,
       (expires_at is not null and expires_at < now()) as past_expiry,
       count(*)
from public.exam_attempts
where status = 'in_progress'
group by 1, 2, 3, 4, 5
order by 1, 2, 3;

-- P9. Ranking exposure today. After 173 every existing paper has unknown provenance (null),
--     which stays rank-eligible; this shows how many papers that is.
select p.paper_type, count(*) as published_rank_eligible_papers
from public.exam_papers p join public.subjects s on s.id = p.subject_id
where p.status = 'published' and p.paper_type in ('objective', 'theory') and s.is_active
group by 1 order by 1;

-- P10. Grants on the start function the deployed app calls. Expected: true, false.
select has_function_privilege('authenticated', to_regprocedure('public.student_start_past_paper(uuid,uuid,uuid)'), 'execute') as authenticated_can_start,
       has_function_privilege('anon', to_regprocedure('public.student_start_past_paper(uuid,uuid,uuid)'), 'execute') as anon_can_start;

-- P11. Schema cache reload trigger used by PostgREST. Expected: pgrst_ddl_watch and pgrst_drop_watch.
select evtname, evtevent, evtenabled from pg_event_trigger where evtname like 'pgrst%' order by 1;

-- P12. Run immediately before applying. Long transactions that would block ALTER TABLE.
--      Expected: no rows other than your own SQL Editor session.
select pid, state, now() - xact_start as open_for, wait_event_type, left(query, 80) as query
from pg_stat_activity
where datname = current_database() and xact_start < now() - interval '30 seconds'
order by xact_start;

-- ===========================================================================
-- PART 2 — AFTER each migration commits
-- ===========================================================================

-- A173. Expected: false, true, 0 (no paper is classified yet).
select
  to_regprocedure('public.student_start_past_paper(uuid,uuid,uuid)') is not null as start_3_args_present,
  to_regprocedure('public.student_start_past_paper(uuid,uuid,uuid,text)') is not null as start_4_args_present,
  (select count(*) from public.exam_papers where source_classification is not null) as classified_papers;

-- A174. Expected: both tables with rls = true; 0 structured papers; index includes candidate_category.
select relname, relrowsecurity as rls from pg_class
where oid in ('public.exam_paper_passages'::regclass, 'public.attempt_passages'::regclass);
select count(*) as structured_papers from public.exam_papers where structure is not null;
select indexdef from pg_indexes where schemaname = 'public' and indexname = 'exam_papers_identity_idx';

-- A175. Expected: two trigger rows; false for the trigger function grant.
select tgname from pg_trigger
where tgname in ('exam_paper_full_exam_pairs_validate_trg', 'exam_papers_component_publication_guard_trg')
order by 1;
select has_function_privilege('authenticated', 'public.exam_paper_questions_passage_same_paper()', 'execute') as trigger_fn_callable;

-- AFTER ALL. Re-run P6, P7 and P8. Expected: identical counts, identical pairing rows,
--            identical in-progress attempts.
