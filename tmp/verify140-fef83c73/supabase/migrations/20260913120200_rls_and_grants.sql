-- Stage 2 foundation: deny-by-default RLS and least-privilege grants.
-- Browser roles must not write scores, payments, webhooks, audit logs or answer keys.

alter table public.profiles enable row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.security_events enable row level security;
alter table public.subjects enable row level security;
alter table public.topics enable row level security;
alter table public.questions enable row level security;
alter table public.question_options enable row level security;
alter table public.theory_marking_points enable row level security;
alter table public.exams enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_attempts enable row level security;
alter table public.attempt_questions enable row level security;
alter table public.attempt_answer_keys enable row level security;
alter table public.attempt_answers enable row level security;
alter table public.topic_performance enable row level security;
alter table public.subscription_plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.ai_usage_logs enable row level security;
alter table public.support_tickets enable row level security;
alter table public.support_ticket_replies enable row level security;
alter table public.faqs enable row level security;
alter table public.announcements enable row level security;
alter table public.platform_settings enable row level security;

revoke all on function public.set_updated_at() from public;
revoke all on function public.handle_new_user() from public;
revoke all on function public.enforce_question_topic_subject() from public;
revoke all on function public.enforce_attempt_subject() from public;
revoke all on function public.enforce_attempt_answer_owner() from public;
revoke all on function public.has_active_entitlement(uuid) from public;
revoke all on function public.has_active_entitlement(uuid) from anon, authenticated;
grant execute on function public.has_active_entitlement(uuid) to service_role;
revoke all on function public.is_admin() from public;
revoke all on function public.is_active_student() from public;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_active_student() to authenticated;

revoke all on table public.profiles from anon, authenticated;
revoke all on table public.admin_audit_logs from anon, authenticated;
revoke all on table public.security_events from anon, authenticated;
revoke all on table public.subjects from anon, authenticated;
revoke all on table public.topics from anon, authenticated;
revoke all on table public.questions from anon, authenticated;
revoke all on table public.question_options from anon, authenticated;
revoke all on table public.theory_marking_points from anon, authenticated;
revoke all on table public.exams from anon, authenticated;
revoke all on table public.exam_questions from anon, authenticated;
revoke all on table public.exam_attempts from anon, authenticated;
revoke all on table public.attempt_questions from anon, authenticated;
revoke all on table public.attempt_answer_keys from anon, authenticated;
revoke all on table public.attempt_answers from anon, authenticated;
revoke all on table public.topic_performance from anon, authenticated;
revoke all on table public.subscription_plans from anon, authenticated;
revoke all on table public.subscriptions from anon, authenticated;
revoke all on table public.payments from anon, authenticated;
revoke all on table public.payment_webhook_events from anon, authenticated;
revoke all on table public.ai_usage_logs from anon, authenticated;
revoke all on table public.support_tickets from anon, authenticated;
revoke all on table public.support_ticket_replies from anon, authenticated;
revoke all on table public.faqs from anon, authenticated;
revoke all on table public.announcements from anon, authenticated;
revoke all on table public.platform_settings from anon, authenticated;

grant select on table public.profiles to authenticated;
grant update (
  full_name,
  phone,
  country_code,
  candidate_type,
  school_name
) on table public.profiles to authenticated;

grant select on table public.subjects to anon, authenticated;
grant select on table public.topics to anon, authenticated;
grant select on table public.subscription_plans to anon, authenticated;
grant select on table public.faqs to anon, authenticated;
grant select on table public.announcements to anon, authenticated;
grant select on table public.platform_settings to anon, authenticated;

grant select on table public.exam_attempts to authenticated;
grant select on table public.attempt_questions to authenticated;
grant select on table public.attempt_answer_keys to authenticated;
grant select on table public.attempt_answers to authenticated;
grant select on table public.topic_performance to authenticated;
grant select on table public.subscriptions to authenticated;
grant select on table public.payments to authenticated;
grant select on table public.ai_usage_logs to authenticated;

grant select, insert on table public.support_tickets to authenticated;
grant select, insert on table public.support_ticket_replies to authenticated;

grant select, insert, update, delete on table public.subjects to authenticated;
grant select, insert, update, delete on table public.topics to authenticated;
grant select, insert, update, delete on table public.questions to authenticated;
grant select, insert, update, delete on table public.question_options to authenticated;
grant select, insert, update, delete on table public.theory_marking_points to authenticated;
grant select, insert, update, delete on table public.exams to authenticated;
grant select, insert, update, delete on table public.exam_questions to authenticated;
grant select, insert, update, delete on table public.subscription_plans to authenticated;
grant select, insert, update, delete on table public.faqs to authenticated;
grant select, insert, update, delete on table public.announcements to authenticated;
grant select, update on table public.platform_settings to authenticated;
grant select, update on table public.support_tickets to authenticated;
grant select on table public.admin_audit_logs to authenticated;
grant select on table public.security_events to authenticated;
grant select on table public.profiles to authenticated;

-- Content and catalogue
create policy subjects_public_read
  on public.subjects
  for select
  to anon, authenticated
  using (is_active = true);

create policy subjects_admin_all
  on public.subjects
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy topics_public_read
  on public.topics
  for select
  to anon, authenticated
  using (
    is_active = true
    and exists (
      select 1
      from public.subjects s
      where s.id = topics.subject_id
        and s.is_active = true
    )
  );

create policy topics_admin_all
  on public.topics
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy questions_admin_all
  on public.questions
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy question_options_admin_all
  on public.question_options
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy theory_marking_points_admin_all
  on public.theory_marking_points
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy exams_admin_all
  on public.exams
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy exam_questions_admin_all
  on public.exam_questions
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Identity
create policy profiles_select_own_or_admin
  on public.profiles
  for select
  to authenticated
  using (id = auth.uid() or public.is_admin());

create policy profiles_update_own
  on public.profiles
  for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Attempts and performance
create policy exam_attempts_select_own_or_admin
  on public.exam_attempts
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

create policy attempt_questions_select_own_or_admin
  on public.attempt_questions
  for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.exam_attempts ea
      where ea.id = attempt_questions.attempt_id
        and ea.student_id = auth.uid()
    )
  );

create policy attempt_answer_keys_select_after_submit
  on public.attempt_answer_keys
  for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.attempt_questions aq
      join public.exam_attempts ea on ea.id = aq.attempt_id
      where aq.id = attempt_answer_keys.attempt_question_id
        and ea.student_id = auth.uid()
        and ea.status in ('submitted', 'auto_submitted')
    )
  );

create policy attempt_answers_select_own_or_admin
  on public.attempt_answers
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

create policy topic_performance_select_own_or_admin
  on public.topic_performance
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

-- Billing
create policy subscription_plans_public_read
  on public.subscription_plans
  for select
  to anon, authenticated
  using (is_active = true);

create policy subscription_plans_admin_all
  on public.subscription_plans
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy subscriptions_select_own_or_admin
  on public.subscriptions
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

create policy payments_select_own_or_admin
  on public.payments
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

create policy ai_usage_logs_select_own_or_admin
  on public.ai_usage_logs
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

-- Support and communication
create policy support_tickets_select_own_or_admin
  on public.support_tickets
  for select
  to authenticated
  using (student_id = auth.uid() or public.is_admin());

create policy support_tickets_insert_own
  on public.support_tickets
  for insert
  to authenticated
  with check (
    student_id = auth.uid()
    and public.is_active_student()
  );

create policy support_tickets_admin_update
  on public.support_tickets
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy support_ticket_replies_select_own_or_admin
  on public.support_ticket_replies
  for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.support_tickets t
      where t.id = support_ticket_replies.ticket_id
        and t.student_id = auth.uid()
    )
  );

create policy support_ticket_replies_insert_student
  on public.support_ticket_replies
  for insert
  to authenticated
  with check (
    author_id = auth.uid()
    and is_admin_reply = false
    and public.is_active_student()
    and exists (
      select 1
      from public.support_tickets t
      where t.id = ticket_id
        and t.student_id = auth.uid()
    )
  );

create policy support_ticket_replies_insert_admin
  on public.support_ticket_replies
  for insert
  to authenticated
  with check (
    author_id = auth.uid()
    and is_admin_reply = true
    and public.is_admin()
  );

create policy faqs_public_read
  on public.faqs
  for select
  to anon, authenticated
  using (is_published = true);

create policy faqs_admin_all
  on public.faqs
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy announcements_public_read
  on public.announcements
  for select
  to anon, authenticated
  using (
    is_published = true
    and audience in ('all', 'students')
    and (starts_at is null or starts_at <= now())
    and (ends_at is null or ends_at > now())
  );

create policy announcements_admin_all
  on public.announcements
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy platform_settings_public_read
  on public.platform_settings
  for select
  to anon, authenticated
  using (is_public = true);

create policy platform_settings_admin_select
  on public.platform_settings
  for select
  to authenticated
  using (public.is_admin());

create policy platform_settings_admin_update
  on public.platform_settings
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy admin_audit_logs_admin_select
  on public.admin_audit_logs
  for select
  to authenticated
  using (public.is_admin());

create policy security_events_admin_select
  on public.security_events
  for select
  to authenticated
  using (public.is_admin());
