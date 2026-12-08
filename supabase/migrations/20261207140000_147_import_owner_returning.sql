-- A newly inserted row is available to the RETURNING policy before the
-- shared-visibility helper can look it up in the statement snapshot.
drop policy import_batches_select on public.import_batches;
create policy import_batches_select on public.import_batches
  for select to authenticated using (
    (created_by = auth.uid() and public.admin_has_permission('content.view'))
    or public.admin_can_view_import_batch(id)
  );
