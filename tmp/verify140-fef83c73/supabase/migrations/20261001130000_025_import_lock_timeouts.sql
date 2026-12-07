-- 025: Import Centre RPCs that take row locks fail fast instead of queueing behind a stuck lock.
-- Requires 024. Bodies, signatures, security and grants are unchanged; only a per-function setting is added.
--
-- A wait longer than 5s raises 55P03 (lock_not_available), a normal non-retryable error that the
-- application reports as a conflict ("reload and try again"). It is below the API statement timeout,
-- so a blocked request ends cleanly instead of holding a PostgREST connection.
-- Note: a later CREATE OR REPLACE of any of these functions resets this setting and must re-apply it.

alter function public.admin_reset_import_batch_items(uuid) set lock_timeout = '5s';
alter function public.admin_refresh_import_batch_duplicates(uuid) set lock_timeout = '5s';
alter function public.admin_update_import_batch_item(
  uuid, timestamptz, jsonb, text, text, uuid, boolean, text, text
) set lock_timeout = '5s';
alter function public.admin_resolve_import_item_warning(uuid, timestamptz, text, text) set lock_timeout = '5s';
alter function public.admin_bulk_confirm_import_answers(uuid) set lock_timeout = '5s';
alter function public.admin_save_import_batch_item(uuid) set lock_timeout = '5s';
