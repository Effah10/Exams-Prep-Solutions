-- Student pinned subjects (dashboard personalisation).
-- Own-row preferences only. Does not expand profiles privileges or change country eligibility.
-- Stable identifier = Ghana WASSCE catalogue slug (works for catalogue-only subjects).

create table public.student_subject_pins (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  subject_slugs text[] not null default '{}'::text[],
  updated_at timestamptz not null default now(),
  constraint student_subject_pins_max_six
    check (cardinality(subject_slugs) <= 6)
);

create trigger student_subject_pins_set_updated_at
  before update on public.student_subject_pins
  for each row execute function public.set_updated_at();

alter table public.student_subject_pins enable row level security;

create policy student_subject_pins_select_own
  on public.student_subject_pins
  for select
  to authenticated
  using (user_id = auth.uid() and public.is_active_student());

-- Writes only via security-definer RPCs (limit + slug validation).
revoke insert, update, delete on table public.student_subject_pins from authenticated, anon;
grant select on table public.student_subject_pins to authenticated;

comment on table public.student_subject_pins is
  'Account-scoped pinned catalogue subject slugs for the student dashboard (max 6).';

create or replace function public.is_known_ghana_wassce_slug(p_slug text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_slug in (
    'english-language',
    'mathematics',
    'integrated-science',
    'social-studies',
    'general-agriculture',
    'animal-husbandry',
    'crop-husbandry-and-horticulture',
    'fisheries',
    'forestry',
    'biology',
    'chemistry',
    'physics',
    'mathematics-elective',
    'geography',
    'french',
    'music',
    'ict-elective',
    'business-management',
    'financial-accounting',
    'principles-of-cost-accounting',
    'economics',
    'typewriting',
    'clerical-office-duties',
    'literature-in-english',
    'technical-drawing',
    'applied-electricity',
    'auto-mechanics',
    'building-construction',
    'electronics',
    'metalwork',
    'woodwork',
    'management-in-living',
    'clothing-and-textiles',
    'foods-and-nutrition',
    'general-knowledge-in-art',
    'textiles',
    'graphic-design',
    'picture-making',
    'basketry',
    'ceramics',
    'jewellery',
    'leatherwork',
    'sculpture',
    'christian-religious-studies',
    'arabic',
    'government',
    'history',
    'islamic-religious-studies',
    'west-africa-traditional-religion',
    'dagaare',
    'dagbani',
    'dangme',
    'ewe',
    'ga',
    'gonja',
    'kasem',
    'nzema',
    'twi-akuapem',
    'twi-asante'
  );
$$;

comment on function public.is_known_ghana_wassce_slug(text) is
  'True when the slug is in the shared Ghana WASSCE public catalogue.';

revoke all on function public.is_known_ghana_wassce_slug(text) from public;
grant execute on function public.is_known_ghana_wassce_slug(text) to authenticated;

create or replace function public.student_list_pinned_subjects()
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_slugs text[];
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PIN_FORBIDDEN' using errcode = '42501';
  end if;

  select subject_slugs into v_slugs
  from public.student_subject_pins
  where user_id = v_uid;

  return coalesce(v_slugs, '{}'::text[]);
end;
$$;

create or replace function public.student_pin_subject(p_slug text)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_slug text := lower(trim(coalesce(p_slug, '')));
  v_slugs text[];
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PIN_FORBIDDEN' using errcode = '42501';
  end if;

  if v_slug = '' or not public.is_known_ghana_wassce_slug(v_slug) then
    raise exception 'PIN_INVALID_SLUG' using errcode = '22023';
  end if;

  insert into public.student_subject_pins (user_id, subject_slugs)
  values (v_uid, '{}'::text[])
  on conflict (user_id) do nothing;

  select subject_slugs into v_slugs
  from public.student_subject_pins
  where user_id = v_uid
  for update;

  v_slugs := coalesce(v_slugs, '{}'::text[]);

  if v_slug = any (v_slugs) then
    return v_slugs;
  end if;

  if cardinality(v_slugs) >= 6 then
    raise exception 'PIN_LIMIT' using errcode = 'P0001';
  end if;

  v_slugs := array_append(v_slugs, v_slug);

  update public.student_subject_pins
  set subject_slugs = v_slugs
  where user_id = v_uid;

  return v_slugs;
end;
$$;

create or replace function public.student_unpin_subject(p_slug text)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_slug text := lower(trim(coalesce(p_slug, '')));
  v_slugs text[];
begin
  if v_uid is null or not public.is_active_student() then
    raise exception 'PIN_FORBIDDEN' using errcode = '42501';
  end if;

  if v_slug = '' or not public.is_known_ghana_wassce_slug(v_slug) then
    raise exception 'PIN_INVALID_SLUG' using errcode = '22023';
  end if;

  insert into public.student_subject_pins (user_id, subject_slugs)
  values (v_uid, '{}'::text[])
  on conflict (user_id) do nothing;

  select subject_slugs into v_slugs
  from public.student_subject_pins
  where user_id = v_uid
  for update;

  v_slugs := coalesce(v_slugs, '{}'::text[]);
  v_slugs := array_remove(v_slugs, v_slug);

  update public.student_subject_pins
  set subject_slugs = v_slugs
  where user_id = v_uid;

  return v_slugs;
end;
$$;

revoke all on function public.student_list_pinned_subjects() from public;
revoke all on function public.student_pin_subject(text) from public;
revoke all on function public.student_unpin_subject(text) from public;

grant execute on function public.student_list_pinned_subjects() to authenticated;
grant execute on function public.student_pin_subject(text) to authenticated;
grant execute on function public.student_unpin_subject(text) to authenticated;

comment on function public.student_list_pinned_subjects() is
  'Returns the authenticated student''s pinned catalogue slugs in pin order.';

comment on function public.student_pin_subject(text) is
  'Pins a known catalogue slug for the caller (max 6). Idempotent for duplicates.';

comment on function public.student_unpin_subject(text) is
  'Removes a catalogue slug from the caller''s pins. Idempotent when absent.';
