-- Student profile avatars: path column + private Storage bucket policies.
-- Local / review only. Do not apply remotely until reviewed.
-- Object path format in bucket student-avatars: {auth.uid()}/{uuid}.webp
--
-- Enforcement summary:
-- 1) CHECK constrains avatar_path format (owner uuid folder + generated uuid.webp).
-- 2) protect_profile_avatar_path() requires the folder to equal the profile row id
--    (and auth.uid() for authenticated client updates), blocking cross-user paths
--    even via direct PostgREST / API updates.
-- 3) Storage RLS limits select/insert/update/delete to the caller's own folder.

alter table public.profiles
  add column if not exists avatar_path text;

comment on column public.profiles.avatar_path is
  'Object path within private bucket student-avatars (owner folder + generated name). Never a signed URL.';

alter table public.profiles
  drop constraint if exists profiles_avatar_path_format;

alter table public.profiles
  add constraint profiles_avatar_path_format
  check (
    avatar_path is null
    or avatar_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'
  );

create or replace function public.protect_profile_avatar_path()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  path_owner text;
begin
  if new.avatar_path is null then
    return new;
  end if;

  path_owner := split_part(new.avatar_path, '/', 1);

  -- Path folder must match the profile row being updated (blocks another user's object path).
  if path_owner is distinct from new.id::text then
    raise exception 'Avatar path must belong to the profile owner'
      using errcode = '42501';
  end if;

  -- Authenticated API / client updates cannot point at another account's folder.
  if auth.uid() is not null and path_owner is distinct from auth.uid()::text then
    raise exception 'Avatar path must belong to the authenticated user'
      using errcode = '42501';
  end if;

  if auth.uid() is not null and new.id is distinct from auth.uid() then
    raise exception 'Authenticated users may only update their own avatar path'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_protect_avatar_path on public.profiles;

create trigger profiles_protect_avatar_path
  before insert or update of avatar_path on public.profiles
  for each row execute function public.protect_profile_avatar_path();

revoke all on function public.protect_profile_avatar_path() from public;

comment on function public.protect_profile_avatar_path() is
  'Ensures profiles.avatar_path folder matches the profile id (and auth.uid() for client updates).';

revoke update on table public.profiles from authenticated;
grant update (
  full_name,
  phone,
  country_code,
  candidate_type,
  school_name,
  avatar_path
) on table public.profiles to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'student-avatars',
  'student-avatars',
  false,
  5242880,
  array['image/webp']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists student_avatars_select_own on storage.objects;
drop policy if exists student_avatars_insert_own on storage.objects;
drop policy if exists student_avatars_update_own on storage.objects;
drop policy if exists student_avatars_delete_own on storage.objects;

create policy student_avatars_select_own
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'student-avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy student_avatars_insert_own
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'student-avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and name ~ ('^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$')
  );

create policy student_avatars_update_own
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'student-avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'student-avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy student_avatars_delete_own
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'student-avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
