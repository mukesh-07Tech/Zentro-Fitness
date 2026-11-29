-- 0013_fix_member_creation_and_logo_removal.sql

-- 1. Update handle_new_user to accept gym_id or gym_slug in user metadata
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}');
  rr public.app_role;
  g uuid;
  v_slug text;
begin
  if m->>'signup_kind' in ('gym_owner', 'platform') then
    insert into public.profiles(id, full_name, phone, email, email_verified, approval_status)
      values (new.id, coalesce(nullif(trim(m->>'full_name'), ''), 'New user'), nullif(m->>'phone', ''), new.email, true, 'pending');
    return new;
  end if;

  -- Support direct gym_id or gym_slug
  if nullif(trim(m->>'gym_id'), '') is not null then
    g := (m->>'gym_id')::uuid;
  else
    v_slug := lower(nullif(trim(m->>'gym_slug'), ''));
    if v_slug is null then
      g := public.primary_gym_id();
    else
      select id into g from public.gyms where gyms.slug = v_slug and gyms.status = 'active';
    end if;
  end if;

  if g is null then
    raise exception 'Unknown or inactive gym code';
  end if;

  rr := case
    when m->>'requested_role' = 'trainer' then 'trainer'::public.app_role
    when m->>'requested_role' = 'admin' then 'admin'::public.app_role
    else 'client'::public.app_role
  end;
  insert into public.profiles(id, full_name, phone, requested_role, email, email_verified, gym_id, approval_status)
    values (new.id, coalesce(nullif(trim(m->>'full_name'), ''), 'New user'), nullif(m->>'phone', ''), rr, new.email, true, g, 'pending');

  if rr = 'client' then
    insert into public.client_profiles(id, age, fitness_goal, preferred_plan_id)
      values (new.id, case when m->>'age' ~ '^\d{1,3}$' then (m->>'age')::int end, nullif(m->>'fitness_goal', ''),
              (select mp.id from public.membership_plans mp where mp.id::text = m->>'preferred_plan' and mp.is_active and mp.gym_id = g));
  else
    insert into public.trainer_profiles(id, qualifications, certifications, experience_years, specialization)
      values (new.id, nullif(m->>'qualifications', ''), nullif(m->>'certifications', ''),
              case when m->>'experience_years' ~ '^\d{1,2}$' then (m->>'experience_years')::int end, nullif(m->>'specialization', ''));
  end if;
  return new;
end $$;

-- 2. Update admin_create_member_user with provisioning enabled and gym metadata passed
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
    created_at, updated_at, email_change_token_new, email_change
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
    '',
    ''
  );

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

-- 3. Update admin_update_gym_branding to allow removing logo
create or replace function public.admin_update_gym_branding(
  p_name text,
  p_logo_url text default null,
  p_clear_logo boolean default false
) returns void language plpgsql security definer set search_path = public as $$
declare
  g uuid := public.my_gym();
begin
  if not public.is_admin() and not public.is_platform() then
    raise exception 'Only gym admins or platform owners can change gym branding' using errcode = '42501';
  end if;
  if g is null then
    raise exception 'No gym context found';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'Gym name cannot be empty';
  end if;

  update public.gyms
  set name = trim(p_name),
      logo_url = case
        when p_clear_logo or trim(coalesce(p_logo_url, '')) in ('', 'REMOVE', 'null') then null
        when p_logo_url is not null and trim(p_logo_url) <> '' then trim(p_logo_url)
        else logo_url
      end,
      updated_at = now()
  where id = g;

  update public.gym_entitlement_version set version = version + 1 where gym_id = g;
end $$;

grant execute on function public.admin_update_gym_branding(text, text, boolean) to authenticated;

-- 4. Update hq_update_gym to allow removing logo
create or replace function public.hq_update_gym(p_gym uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need('gyms');
  update public.gyms set
    name = coalesce(nullif(trim(p ->> 'name'), ''), name),
    logo_url = case
      when p ? 'logo_url' and (p ->> 'logo_url' is null or trim(p ->> 'logo_url') in ('', 'REMOVE', 'null')) then null
      when p ? 'logo_url' then trim(p ->> 'logo_url')
      else logo_url
    end,
    legal_name = coalesce(p ->> 'legal_name', legal_name),
    owner_name = coalesce(p ->> 'owner_name', owner_name),
    owner_email = coalesce(p ->> 'owner_email', owner_email),
    owner_phone = coalesce(p ->> 'owner_phone', owner_phone),
    address = coalesce(p ->> 'address', address),
    city = coalesce(p ->> 'city', city),
    state = coalesce(p ->> 'state', state),
    country = coalesce(p ->> 'country', country),
    postal_code = coalesce(p ->> 'postal_code', postal_code),
    gst_number = coalesce(p ->> 'gst_number', gst_number),
    website = coalesce(p ->> 'website', website),
    updated_at = now()
  where id = p_gym;
  if not found then raise exception 'Gym not found'; end if;
  update public.gym_entitlement_version set version = version + 1 where gym_id = p_gym;
  perform public._audit_platform('gym_updated', 'gyms', p_gym, p, p_gym);
end $$;
