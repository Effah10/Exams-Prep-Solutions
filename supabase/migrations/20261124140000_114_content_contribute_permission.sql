-- Restricted content contributor permission.
-- content.contribute + content.view: import uploads/review, Question Bank drafts,
-- draft exam paper create/edit. Does NOT grant publish, permanent deletion
-- (including draft paper delete), subject/topic writes, or tutor management.
-- Existing content.edit / content.publish grants are unchanged.

insert into public.admin_permission_registry (key, requires, delegable, sort_order)
values ('content.contribute', '{content.view}', true, 31)
on conflict (key) do update
set requires = excluded.requires,
    delegable = excluded.delegable,
    sort_order = excluded.sort_order;

update public.admin_permission_registry set sort_order = 32 where key = 'content.edit';
update public.admin_permission_registry set sort_order = 33 where key = 'content.publish';

create or replace function public.admin_can_contribute_content()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select public.admin_has_permission('content.edit')
      or public.admin_has_permission('content.contribute');
$function$;

revoke all on function public.admin_can_contribute_content() from public, anon, authenticated;
grant execute on function public.admin_can_contribute_content() to authenticated;

comment on function public.admin_can_contribute_content() is
  'True when the caller may draft-edit import/question/paper content: content.edit or content.contribute.';

-- Rewrite draft-write gates from content.edit to admin_can_contribute_content().
-- Permanent delete / catalogue / paper status / tutor stay on content.edit.
do $rewrite$
declare
  r record;
  def text;
  allow text[] := array[
    'admin_add_exam_paper_questions',
    'admin_apply_import_reparse',
    'admin_approve_and_save_import_item',
    'admin_attach_import_unsupported_replacement',
    'admin_bulk_confirm_import_answers',
    'admin_can_edit_question',
    'admin_insert_import_batch_items',
    'admin_move_exam_paper_question',
    'admin_patch_import_item_working',
    'admin_preview_import_removal',
    'admin_preview_import_reparse',
    'admin_refresh_import_batch_duplicates',
    'admin_remove_exam_paper_question',
    'admin_reset_import_batch_items',
    'admin_resolve_import_item_warning',
    'admin_resolve_import_unsupported_blank',
    'admin_restage_mixed_import_batch',
    'admin_save_exam_paper',
    'admin_save_exam_paper_question',
    'admin_save_import_batch_item',
    'admin_save_import_item',
    'admin_save_question',
    'admin_set_exam_paper_question_marks',
    'admin_update_import_batch_item',
    'questions_guard_review_and_publication',
    'theory_import_require_owner'
  ];
begin
  for r in
    select p.oid, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (allow)
  loop
    def := pg_get_functiondef(r.oid);
    if position('admin_has_permission(''content.edit'')' in def) = 0 then
      continue;
    end if;
    def := replace(def, 'admin_has_permission(''content.edit'')', 'admin_can_contribute_content()');
    execute def;
  end loop;
end;
$rewrite$;

-- Import RLS: contributors may own and manage their batches.
drop policy if exists import_batches_select on public.import_batches;
create policy import_batches_select on public.import_batches
  for select to authenticated
  using (public.admin_can_contribute_content() and created_by = auth.uid());

drop policy if exists import_batches_insert on public.import_batches;
create policy import_batches_insert on public.import_batches
  for insert to authenticated
  with check (public.admin_can_contribute_content() and created_by = auth.uid());

drop policy if exists import_batches_update on public.import_batches;
create policy import_batches_update on public.import_batches
  for update to authenticated
  using (public.admin_can_contribute_content() and created_by = auth.uid())
  with check (public.admin_can_contribute_content() and created_by = auth.uid());

drop policy if exists import_batch_items_select on public.import_batch_items;
create policy import_batch_items_select on public.import_batch_items
  for select to authenticated
  using (
    public.admin_can_contribute_content()
    and exists (
      select 1 from public.import_batches b
      where b.id = import_batch_items.batch_id and b.created_by = auth.uid()
    )
  );

drop policy if exists import_batch_sections_select on public.import_batch_sections;
create policy import_batch_sections_select on public.import_batch_sections
  for select to authenticated
  using (
    public.admin_can_contribute_content()
    and exists (
      select 1 from public.import_batches b
      where b.id = import_batch_sections.batch_id and b.created_by = auth.uid()
    )
  );

-- Question Bank drafts: contribute may insert/update non-published rows.
drop policy if exists questions_admin_insert on public.questions;
create policy questions_admin_insert on public.questions
  for insert to authenticated
  with check (
    public.admin_can_contribute_content()
    and (status <> 'published' or public.admin_has_permission('content.publish'))
  );

drop policy if exists questions_admin_update on public.questions;
create policy questions_admin_update on public.questions
  for update to authenticated
  using (
    public.admin_can_contribute_content()
    and (status <> 'published' or public.admin_has_permission('content.publish'))
  )
  with check (
    public.admin_can_contribute_content()
    and (status <> 'published' or public.admin_has_permission('content.publish'))
  );

-- subjects_admin_write / topics_admin_write remain content.edit only.
-- questions_super_admin_delete remains is_super_admin() only.
-- admin_delete_exam_paper / import permanent removal RPCs remain content.edit only.
