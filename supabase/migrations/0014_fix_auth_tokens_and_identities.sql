-- 0014_fix_auth_tokens_and_identities.sql

-- 1. Ensure auto_confirm_auth_user always sets token fields to empty strings (never NULL)
-- GoTrue SQL scan errors happen when these fields are NULL
create or replace function public.auto_confirm_auth_user()
returns trigger language plpgsql security definer set search_path = auth, public as $$
begin
  if new.email_confirmed_at is null then
    new.email_confirmed_at := now();
  end if;
  new.confirmation_token := coalesce(new.confirmation_token, '');
  new.recovery_token := coalesce(new.recovery_token, '');
  new.email_change_token_new := coalesce(new.email_change_token_new, '');
  new.email_change_token_current := coalesce(new.email_change_token_current, '');
  new.email_change := coalesce(new.email_change, '');
  new.phone_change := coalesce(new.phone_change, '');
  new.phone_change_token := coalesce(new.phone_change_token, '');
  new.reauthentication_token := coalesce(new.reauthentication_token, '');
  return new;
end $$;

-- 2. Backfill all existing users in auth.users so no token column is NULL
update auth.users
set confirmation_token = coalesce(confirmation_token, ''),
    recovery_token = coalesce(recovery_token, ''),
    email_change_token_new = coalesce(email_change_token_new, ''),
    email_change_token_current = coalesce(email_change_token_current, ''),
    email_change = coalesce(email_change, ''),
    phone_change = coalesce(phone_change, ''),
    phone_change_token = coalesce(phone_change_token, ''),
    reauthentication_token = coalesce(reauthentication_token, '')
where confirmation_token is null
   or recovery_token is null
   or email_change_token_new is null
   or email_change_token_current is null
   or email_change is null
   or phone_change is null
   or phone_change_token is null
   or reauthentication_token is null;

-- 3. Automatic identity trigger so any newly created auth user always has an identity
create or replace function public.auto_create_auth_identity()
returns trigger language plpgsql security definer set search_path = auth, public as $$
begin
  if not exists (select 1 from auth.identities where user_id = new.id and provider = 'email') then
    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(),
      new.id,
      new.email,
      jsonb_build_object(
        'sub', new.id::text,
        'email', new.email,
        'full_name', coalesce(new.raw_user_meta_data->>'full_name', 'User'),
        'email_verified', true,
        'phone_verified', false,
        'requested_role', coalesce(new.raw_user_meta_data->>'requested_role', 'client')
      ),
      'email',
      now(),
      now(),
      now()
    ) on conflict (provider_id, provider) do update set
      user_id = excluded.user_id,
      identity_data = excluded.identity_data,
      updated_at = now();
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_after_insert_identity on auth.users;
create trigger on_auth_user_after_insert_identity
  after insert on auth.users
  for each row execute function public.auto_create_auth_identity();

-- 4. Backfill identities for any existing users missing an email identity
insert into auth.identities (
  id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
)
select
  gen_random_uuid(),
  u.id,
  u.email,
  jsonb_build_object(
    'sub', u.id::text,
    'email', u.email,
    'full_name', coalesce(u.raw_user_meta_data->>'full_name', 'User'),
    'email_verified', true,
    'phone_verified', false,
    'requested_role', coalesce(u.raw_user_meta_data->>'requested_role', 'client')
  ),
  'email',
  now(),
  now(),
  now()
from auth.users u
where not exists (
  select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email'
)
on conflict (provider_id, provider) do update set
  user_id = excluded.user_id,
  identity_data = excluded.identity_data,
  updated_at = now();

-- 5. Update admin_create_member_user with explicit tokens and identity creation
create or replace function public.admin_create_member_user(
  p_email text,
  p_full_name text,
  p_role text,
  p_phone text default null,
  p_password text default 'Password123!',
  p_gym_id uuid default null
) returns uuid language plpgsql security definer set search_path = auth, public, extensions as $$
declare
  target_gym uuid;
  target_slug text;
  new_uid uuid;
  app_r public.app_role;
begin
  -- Permission check
  if not public.is_admin() and not public.is_platform() then
    raise exception 'Only gym admins or platform owners can create member accounts' using errcode = '42501';
  end if;

  target_gym := coalesce(p_gym_id, public.my_gym(), public.primary_gym_id());
  if target_gym is null then
    raise exception 'No gym assigned to admin or found';
  end if;

  select slug into target_slug from public.gyms where id = target_gym;

  if public.is_platform() then
    if p_role not in ('client', 'trainer', 'admin') then
      raise exception 'Role must be client, trainer, or admin';
    end if;
  else
    if p_role not in ('client', 'trainer') then
      raise exception 'Role must be client or trainer';
    end if;
  end if;
  app_r := p_role::public.app_role;

  p_email := lower(trim(p_email));
  if coalesce(p_email, '') = '' then
    raise exception 'Email is required';
  end if;
  if exists (select 1 from auth.users where lower(email) = p_email) then
    raise exception 'An account with that email already exists';
  end if;

  -- Turn on provisioning mode in transaction so guard_profile_update allows assigning gym
  perform public._prov_on();

  new_uid := gen_random_uuid();
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at,
    confirmation_token, recovery_token,
    email_change_token_new, email_change_token_current, email_change,
    phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000',
    new_uid,
    'authenticated',
    'authenticated',
    p_email,
    crypt(coalesce(nullif(p_password, ''), 'Password123!'), gen_salt('bf', 10)),
    now(),
    '{"provider":"email","providers":["email"]}',
    jsonb_build_object(
      'full_name', p_full_name,
      'requested_role', p_role,
      'gym_id', target_gym,
      'gym_slug', target_slug
    ),
    now(),
    now(),
    '', '', '', '', '', '', '', ''
  );

  -- Insert identity explicitly
  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(),
    new_uid,
    p_email,
    jsonb_build_object(
      'sub', new_uid::text,
      'email', p_email,
      'full_name', p_full_name,
      'email_verified', true,
      'phone_verified', false,
      'requested_role', p_role
    ),
    'email',
    now(),
    now(),
    now()
  ) on conflict (provider_id, provider) do update set
    user_id = excluded.user_id,
    identity_data = excluded.identity_data,
    updated_at = now();

  -- Ensure profile has approved status and correct fields
  update public.profiles
  set gym_id = target_gym,
      full_name = coalesce(trim(p_full_name), 'Member'),
      phone = p_phone,
      approval_status = 'approved',
      email_verified = true
  where id = new_uid;

  insert into public.user_roles (user_id, role, gym_id)
  values (new_uid, app_r, target_gym)
  on conflict (user_id) do update set role = app_r, gym_id = target_gym;

  perform public._audit('user_created_by_admin', 'profiles', new_uid, jsonb_build_object('email', p_email, 'role', p_role, 'gym_id', target_gym));
  return new_uid;
end $$;

grant execute on function public.admin_create_member_user(text, text, text, text, text, uuid) to authenticated;
