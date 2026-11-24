-- Ensure identity + login password for contrib probe user
update auth.users
set encrypted_password = crypt('Contrib-Probe-2026!', gen_salt('bf', 10)),
    email_confirmed_at = coalesce(email_confirmed_at, now()),
    raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"provider":"email","providers":["email"]}'::jsonb,
    updated_at = now()
where id = 'e63524b6-2bc9-4829-b011-3a2b4965bd5a';

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(),
  u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email',
  u.id::text,
  now(), now(), now()
from auth.users u
where u.id = 'e63524b6-2bc9-4829-b011-3a2b4965bd5a'
  and not exists (
    select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email'
  );

select u.email, (select count(*) from auth.identities i where i.user_id=u.id) as identities
from auth.users u where u.id='e63524b6-2bc9-4829-b011-3a2b4965bd5a';
