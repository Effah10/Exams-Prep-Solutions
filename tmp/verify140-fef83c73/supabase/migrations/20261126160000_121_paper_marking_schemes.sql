-- 121 General paper marking schemes.
-- Reusable by subject / syllabus version / paper type. Freeze approved version on attempt.
-- Practice schemes are labelled; never presented as official WAEC rules.
-- Does not hardcode Economics structure, a 20-mark ceiling, or a 40/60 split.

-- ---------------------------------------------------------------------------
-- Templates (reuse across papers)
-- ---------------------------------------------------------------------------

create table if not exists public.paper_marking_scheme_templates (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects (id) on delete cascade,
  syllabus_version text,
  paper_type text not null check (paper_type in ('objective', 'theory', 'mixed', 'practical')),
  name text not null,
  source text not null check (source in ('printed', 'extracted', 'staff', 'practice')),
  verified boolean not null default false,
  rules jsonb not null default '{}'::jsonb
    check (jsonb_typeof(rules) = 'object'),
  conflicts jsonb not null default '[]'::jsonb
    check (jsonb_typeof(conflicts) = 'array'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists paper_marking_scheme_templates_subject_idx
  on public.paper_marking_scheme_templates (subject_id, paper_type, syllabus_version);

comment on table public.paper_marking_scheme_templates is
  'Reusable marking-scheme blueprints keyed by subject, syllabus version and paper type.';

-- ---------------------------------------------------------------------------
-- Per-paper versioned schemes
-- ---------------------------------------------------------------------------

create table if not exists public.exam_paper_marking_schemes (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.exam_papers (id) on delete cascade,
  template_id uuid references public.paper_marking_scheme_templates (id) on delete set null,
  version integer not null check (version >= 1),
  status text not null check (status in ('draft', 'approved')),
  source text not null check (source in ('printed', 'extracted', 'staff', 'practice')),
  verified boolean not null default false,
  label text not null default 'Paper marking scheme',
  rules jsonb not null default '{}'::jsonb
    check (jsonb_typeof(rules) = 'object'),
  conflicts jsonb not null default '[]'::jsonb
    check (jsonb_typeof(conflicts) = 'array'),
  approved_at timestamptz,
  approved_by uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (paper_id, version)
);

create unique index if not exists exam_paper_marking_schemes_one_approved
  on public.exam_paper_marking_schemes (paper_id)
  where status = 'approved';

create index if not exists exam_paper_marking_schemes_paper_idx
  on public.exam_paper_marking_schemes (paper_id, version desc);

comment on table public.exam_paper_marking_schemes is
  'Versioned marking schemes for an exam paper. Exactly one approved row per paper when set.';

alter table public.exam_papers
  add column if not exists marking_scheme_id uuid references public.exam_paper_marking_schemes (id) on delete set null;

alter table public.exam_papers
  add column if not exists marking_scheme_version integer;

comment on column public.exam_papers.marking_scheme_id is
  'Currently approved marking scheme for this paper (pointer; attempts freeze a snapshot).';

alter table public.theory_assessments
  add column if not exists score_breakdown jsonb
  check (score_breakdown is null or jsonb_typeof(score_breakdown) = 'object');

comment on column public.theory_assessments.score_breakdown is
  'Frozen raw/weighted breakdown at release. Later scheme edits must not rewrite this.';

alter table public.exam_attempts
  add column if not exists marking_scheme_id uuid;

alter table public.exam_attempts
  add column if not exists marking_scheme_version integer;

-- ---------------------------------------------------------------------------
-- Snapshot helper
-- ---------------------------------------------------------------------------

create or replace function public.exam_paper_approved_marking_scheme_snapshot(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.exam_paper_marking_schemes%rowtype;
begin
  select * into v_row
  from public.exam_paper_marking_schemes
  where paper_id = p_paper_id and status = 'approved'
  order by version desc
  limit 1;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', v_row.id,
    'version', v_row.version,
    'status', v_row.status,
    'source', v_row.source,
    'verified', v_row.verified,
    'label', v_row.label,
    'conflicts', coalesce(v_row.conflicts, '[]'::jsonb),
    'rules', v_row.rules,
    'templateId', v_row.template_id,
    'approvedAt', v_row.approved_at,
    'frozenAt', now()
  );
end;
$$;

revoke all on function public.exam_paper_approved_marking_scheme_snapshot(uuid) from public, anon;
grant execute on function public.exam_paper_approved_marking_scheme_snapshot(uuid) to authenticated, service_role;

create or replace function public.exam_attempts_freeze_marking_scheme()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scheme jsonb;
begin
  if NEW.exam_paper_id is null then
    return NEW;
  end if;
  if NEW.paper_snapshot is not null and NEW.paper_snapshot ? 'markingScheme' then
    return NEW;
  end if;
  v_scheme := public.exam_paper_approved_marking_scheme_snapshot(NEW.exam_paper_id);
  if v_scheme is null then
    return NEW;
  end if;
  NEW.paper_snapshot := coalesce(NEW.paper_snapshot, '{}'::jsonb) || jsonb_build_object('markingScheme', v_scheme);
  NEW.marking_scheme_id := (v_scheme ->> 'id')::uuid;
  NEW.marking_scheme_version := (v_scheme ->> 'version')::integer;
  return NEW;
end;
$$;

drop trigger if exists exam_attempts_freeze_marking_scheme on public.exam_attempts;
create trigger exam_attempts_freeze_marking_scheme
  before insert on public.exam_attempts
  for each row
  execute function public.exam_attempts_freeze_marking_scheme();

-- ---------------------------------------------------------------------------
-- Admin: save draft / approve scheme
-- ---------------------------------------------------------------------------

create or replace function public.admin_save_exam_paper_marking_scheme(
  p_paper_id uuid,
  p_rules jsonb,
  p_source text,
  p_label text default null,
  p_verified boolean default false,
  p_conflicts jsonb default '[]'::jsonb,
  p_template_id uuid default null,
  p_approve boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paper public.exam_papers%rowtype;
  v_version integer;
  v_id uuid;
  v_status text := case when p_approve then 'approved' else 'draft' end;
  v_source text := coalesce(nullif(trim(p_source), ''), 'practice');
begin
  if v_uid is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_paper_id is null or p_rules is null or jsonb_typeof(p_rules) is distinct from 'object' then
    raise exception 'MARKING_SCHEME_INVALID' using errcode = '22023';
  end if;
  if v_source not in ('printed', 'extracted', 'staff', 'practice') then
    raise exception 'MARKING_SCHEME_INVALID' using errcode = '22023';
  end if;
  -- Unverified schemes cannot claim official status.
  if p_verified is true and v_source = 'practice' then
    raise exception 'MARKING_SCHEME_PRACTICE_NOT_VERIFIED' using errcode = '22023';
  end if;

  select * into v_paper from public.exam_papers where id = p_paper_id for update;
  if not found then
    raise exception 'MARKING_SCHEME_PAPER_MISSING' using errcode = 'P0002';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
  from public.exam_paper_marking_schemes
  where paper_id = p_paper_id;

  if p_approve then
    update public.exam_paper_marking_schemes
      set status = 'draft', updated_at = now()
    where paper_id = p_paper_id and status = 'approved';
  end if;

  insert into public.exam_paper_marking_schemes (
    paper_id, template_id, version, status, source, verified, label, rules, conflicts,
    approved_at, approved_by, created_by
  ) values (
    p_paper_id,
    p_template_id,
    v_version,
    v_status,
    v_source,
    coalesce(p_verified, false),
    coalesce(nullif(trim(p_label), ''), 'Paper marking scheme'),
    p_rules,
    coalesce(p_conflicts, '[]'::jsonb),
    case when p_approve then now() else null end,
    case when p_approve then v_uid else null end,
    v_uid
  )
  returning id into v_id;

  if p_approve then
    update public.exam_papers
      set marking_scheme_id = v_id,
          marking_scheme_version = v_version,
          updated_at = now()
    where id = p_paper_id;
  end if;

  return jsonb_build_object(
    'id', v_id,
    'version', v_version,
    'status', v_status,
    'source', v_source,
    'verified', coalesce(p_verified, false)
  );
end;
$$;

revoke all on function public.admin_save_exam_paper_marking_scheme(uuid, jsonb, text, text, boolean, jsonb, uuid, boolean)
  from public, anon;
grant execute on function public.admin_save_exam_paper_marking_scheme(uuid, jsonb, text, text, boolean, jsonb, uuid, boolean)
  to authenticated;

create or replace function public.admin_list_marking_scheme_templates(
  p_subject_id uuid,
  p_paper_type text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'subjectId', t.subject_id,
      'syllabusVersion', t.syllabus_version,
      'paperType', t.paper_type,
      'source', t.source,
      'verified', t.verified,
      'rules', t.rules,
      'conflicts', t.conflicts
    ) order by t.updated_at desc)
    from public.paper_marking_scheme_templates t
    where t.subject_id = p_subject_id
      and (p_paper_type is null or t.paper_type = p_paper_type)
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_list_marking_scheme_templates(uuid, text) from public, anon;
grant execute on function public.admin_list_marking_scheme_templates(uuid, text) to authenticated;

create or replace function public.admin_save_marking_scheme_template(
  p_subject_id uuid,
  p_paper_type text,
  p_name text,
  p_rules jsonb,
  p_source text,
  p_syllabus_version text default null,
  p_verified boolean default false,
  p_conflicts jsonb default '[]'::jsonb,
  p_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_source text := coalesce(nullif(trim(p_source), ''), 'practice');
begin
  if v_uid is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_subject_id is null or p_rules is null or nullif(trim(p_name), '') is null then
    raise exception 'MARKING_SCHEME_INVALID' using errcode = '22023';
  end if;
  if p_paper_type not in ('objective', 'theory', 'mixed', 'practical') then
    raise exception 'MARKING_SCHEME_INVALID' using errcode = '22023';
  end if;
  if v_source not in ('printed', 'extracted', 'staff', 'practice') then
    raise exception 'MARKING_SCHEME_INVALID' using errcode = '22023';
  end if;
  if p_verified is true and v_source = 'practice' then
    raise exception 'MARKING_SCHEME_PRACTICE_NOT_VERIFIED' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.paper_marking_scheme_templates (
      subject_id, syllabus_version, paper_type, name, source, verified, rules, conflicts, created_by
    ) values (
      p_subject_id, nullif(trim(p_syllabus_version), ''), p_paper_type, trim(p_name),
      v_source, coalesce(p_verified, false), p_rules, coalesce(p_conflicts, '[]'::jsonb), v_uid
    )
    returning id into v_id;
  else
    update public.paper_marking_scheme_templates
      set syllabus_version = nullif(trim(p_syllabus_version), ''),
          paper_type = p_paper_type,
          name = trim(p_name),
          source = v_source,
          verified = coalesce(p_verified, false),
          rules = p_rules,
          conflicts = coalesce(p_conflicts, '[]'::jsonb),
          updated_at = now()
    where id = p_id and subject_id = p_subject_id
    returning id into v_id;
    if v_id is null then
      raise exception 'MARKING_SCHEME_TEMPLATE_MISSING' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.admin_save_marking_scheme_template(uuid, text, text, jsonb, text, text, boolean, jsonb, uuid)
  from public, anon;
grant execute on function public.admin_save_marking_scheme_template(uuid, text, text, jsonb, text, text, boolean, jsonb, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Read current scheme for a paper
-- ---------------------------------------------------------------------------

create or replace function public.admin_read_exam_paper_marking_scheme(p_paper_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.exam_paper_marking_schemes%rowtype;
begin
  if auth.uid() is null or not public.admin_can_contribute_content() then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '42501';
  end if;
  select * into v_row
  from public.exam_paper_marking_schemes
  where paper_id = p_paper_id
  order by case when status = 'approved' then 0 else 1 end, version desc
  limit 1;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', v_row.id,
    'version', v_row.version,
    'status', v_row.status,
    'source', v_row.source,
    'verified', v_row.verified,
    'label', v_row.label,
    'conflicts', coalesce(v_row.conflicts, '[]'::jsonb),
    'rules', v_row.rules,
    'templateId', v_row.template_id,
    'approvedAt', v_row.approved_at
  );
end;
$$;

revoke all on function public.admin_read_exam_paper_marking_scheme(uuid) from public, anon;
grant execute on function public.admin_read_exam_paper_marking_scheme(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.paper_marking_scheme_templates enable row level security;
alter table public.exam_paper_marking_schemes enable row level security;

drop policy if exists paper_marking_scheme_templates_admin on public.paper_marking_scheme_templates;
create policy paper_marking_scheme_templates_admin
  on public.paper_marking_scheme_templates
  for all
  to authenticated
  using (public.admin_can_contribute_content())
  with check (public.admin_can_contribute_content());

drop policy if exists exam_paper_marking_schemes_admin on public.exam_paper_marking_schemes;
create policy exam_paper_marking_schemes_admin
  on public.exam_paper_marking_schemes
  for all
  to authenticated
  using (public.admin_can_contribute_content())
  with check (public.admin_can_contribute_content());

-- Students may read frozen snapshot via attempt payload only (no direct table select).

-- ---------------------------------------------------------------------------
-- Score breakdown helper (frozen on release; later scheme edits do not rewrite)
-- ---------------------------------------------------------------------------

create or replace function public.theory_assessment_score_breakdown(
  p_awarded numeric,
  p_maximum numeric,
  p_percentage numeric,
  p_paper_snapshot jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scheme jsonb := coalesce(p_paper_snapshot -> 'markingScheme', '{}'::jsonb);
  v_rules jsonb := coalesce(v_scheme -> 'rules', '{}'::jsonb);
  v_weighting jsonb := coalesce(v_rules -> 'weighting', '{}'::jsonb);
  v_mode text := coalesce(v_weighting ->> 'mode', 'unweighted');
  v_components jsonb := coalesce(v_weighting -> 'components', '[]'::jsonb);
begin
  -- Full component recomputation lives in application scoring; SQL freezes the
  -- raw totals and labels the result as practice. Weighted component lines are
  -- stored when the frozen scheme already carries them on the snapshot.
  if v_mode = 'components' and jsonb_typeof(v_components) = 'array' and jsonb_array_length(v_components) > 0 then
    return jsonb_build_object(
      'weightingMode', 'components',
      'earned', p_awarded,
      'attainable', p_maximum,
      'percentage', p_percentage,
      'resultLabel', 'practicePaperPercentage',
      'components', coalesce(p_paper_snapshot -> 'markingScheme' -> 'scoreComponents', '[]'::jsonb),
      'verified', coalesce((v_scheme ->> 'verified')::boolean, false),
      'source', coalesce(v_scheme ->> 'source', 'practice')
    );
  end if;

  return jsonb_build_object(
    'weightingMode', 'unweighted',
    'earned', p_awarded,
    'attainable', p_maximum,
    'percentage', p_percentage,
    'resultLabel', 'practicePaperPercentage',
    'components', '[]'::jsonb,
    'verified', coalesce((v_scheme ->> 'verified')::boolean, false),
    'source', coalesce(v_scheme ->> 'source', 'practice')
  );
end;
$$;

revoke all on function public.theory_assessment_score_breakdown(numeric, numeric, numeric, jsonb)
  from public, anon;
grant execute on function public.theory_assessment_score_breakdown(numeric, numeric, numeric, jsonb)
  to authenticated, service_role;

-- Patch release paths to freeze score_breakdown (wrap via trigger on theory_assessments).
create or replace function public.theory_assessments_freeze_score_breakdown()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_snapshot jsonb;
begin
  if NEW.status is distinct from 'marked' then
    return NEW;
  end if;
  if NEW.score_breakdown is not null and NEW.score_breakdown ? 'resultLabel' then
    return NEW;
  end if;
  select paper_snapshot into v_snapshot from public.exam_attempts where id = NEW.attempt_id;
  NEW.score_breakdown := public.theory_assessment_score_breakdown(
    NEW.awarded_total,
    NEW.maximum_total,
    NEW.percentage,
    v_snapshot
  );
  return NEW;
end;
$$;

drop trigger if exists theory_assessments_freeze_score_breakdown on public.theory_assessments;
create trigger theory_assessments_freeze_score_breakdown
  before insert or update of status, awarded_total, maximum_total, percentage
  on public.theory_assessments
  for each row
  execute function public.theory_assessments_freeze_score_breakdown();

-- Student theory payloads already return awarded/maximum/percentage.
-- score_breakdown is frozen on the assessment row; the app labels Practice paper percentage.
