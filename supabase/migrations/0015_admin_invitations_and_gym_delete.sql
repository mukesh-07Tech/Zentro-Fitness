-- 0015_admin_invitations_and_gym_delete.sql

-- 1. Add must_change_password column to profiles if not exists
alter table public.profiles add column if not exists must_change_password boolean default false;

-- 2. Update redeem_gym_invite to:
--    a) Never require external email verification
--    b) Support 6-digit numeric invitation codes
--    c) Assign gym_id and admin role cleanly
create or replace function public.redeem_gym_invite(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles;
  inv public.gym_invites;
begin
  select * into me from public.profiles where id = auth.uid();
  if not found then
    raise exception 'User profile not found. Please sign in first.';
  end if;

  if public.is_platform() then
    raise exception 'Platform accounts cannot redeem gym invites';
  end if;

  -- Look up unused and non-expired invite
  select * into inv from public.gym_invites
  where code = trim(p_code)
    and used_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Invalid or expired invitation code';
  end if;

  if lower(trim(inv.email)) <> lower(trim(me.email)) then
    raise exception 'This invitation code was issued for %, not %', inv.email, me.email;
  end if;

  perform public._prov_on();

  -- Update profile to approved and assign gym
  update public.profiles
  set gym_id = inv.gym_id,
      approval_status = 'approved',
      email_verified = true
  where id = me.id;

  -- Grant admin role
  insert into public.user_roles(user_id, role, gym_id)
  values (me.id, 'admin', inv.gym_id)
  on conflict (user_id, role) do update set gym_id = inv.gym_id;

  -- Mark invitation as redeemed
  update public.gym_invites
  set used_at = now(),
      used_by = me.id
  where id = inv.id;

  perform public._audit_platform('gym_invite_redeemed', 'gyms', inv.gym_id, jsonb_build_object('user', me.id), inv.gym_id);
  return inv.gym_id;
end $$;

-- 3. Dedicated RPC for Gym Owner or Platform Owner to create an Admin
create or replace function public.admin_create_staff_admin(
  p_email text,
  p_full_name text,
  p_phone text default null,
  p_gym_id uuid default null
) returns jsonb language plpgsql security definer set search_path = auth, public, extensions as $$
declare
  target_gym uuid;
  target_gym_name text;
  target_slug text;
  new_uid uuid;
  v_code text;
  caller_gym uuid;
begin
  -- Permission check: caller must be gym admin or platform owner
  caller_gym := public.my_gym();
  if not public.is_platform() and not public.is_admin() then
    raise exception 'Only gym owners, admins, or platform staff can create admin accounts' using errcode = '42501';
  end if;

  if public.is_platform() then
    target_gym := coalesce(p_gym_id, caller_gym, public.primary_gym_id());
  else
    target_gym := coalesce(caller_gym, p_gym_id);
  end if;

  if target_gym is null then
    raise exception 'No gym specified or assigned to caller';
  end if;

  select name, slug into target_gym_name, target_slug from public.gyms where id = target_gym;
  if not found then
    raise exception 'Gym not found';
  end if;

  p_email := lower(trim(p_email));
  if coalesce(p_email, '') = '' then
    raise exception 'Email is required';
  end if;

  if exists (select 1 from auth.users where lower(email) = p_email) then
    raise exception 'An account with email "%" already exists', p_email;
  end if;

  -- Generate unique 6-digit numeric invitation code
  loop
    v_code := lpad(floor(random() * 900000 + 100000)::text, 6, '0');
    exit when not exists (select 1 from public.gym_invites where code = v_code and used_at is null);
  end loop;

  -- Provisioning mode on
  perform public._prov_on();

  new_uid := gen_random_uuid();

  -- Insert auth.users record with securely hashed default password Password123!
  insert into auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at,
    confirmation_token,
    recovery_token,
    email_change_token_new,
    email_change_token_current,
    email_change,
    phone_change,
    phone_change_token,
    reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000',
    new_uid,
    'authenticated',
    'authenticated',
    p_email,
    extensions.crypt('Password123!', extensions.gen_salt('bf')),
    now(),
    jsonb_build_object('provider', 'email', 'providers', array['email']),
    jsonb_build_object(
      'full_name', trim(p_full_name),
      'phone', nullif(trim(p_phone), ''),
      'requested_role', 'admin',
      'gym_id', target_gym::text,
      'gym_slug', target_slug,
      'must_change_password', true
    ),
    now(),
    now(),
    '', '', '', '', '', '', '', ''
  );

  -- Insert identity
  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(),
    new_uid,
    p_email,
    jsonb_build_object(
      'sub', new_uid::text,
      'email', p_email,
      'full_name', trim(p_full_name),
      'email_verified', true,
      'requested_role', 'admin'
    ),
    'email',
    now(),
    now(),
    now()
  );

  -- Upsert profile
  insert into public.profiles (
    id, full_name, phone, email, email_verified, gym_id, requested_role, approval_status, must_change_password, created_at, updated_at
  ) values (
    new_uid,
    coalesce(nullif(trim(p_full_name), ''), 'Admin'),
    nullif(trim(p_phone), ''),
    p_email,
    true,
    target_gym,
    'admin',
    'pending',
    true,
    now(),
    now()
  ) on conflict (id) do update set
    full_name = excluded.full_name,
    phone = excluded.phone,
    gym_id = target_gym,
    requested_role = 'admin',
    approval_status = 'pending',
    must_change_password = true;

  -- Create gym invitation record with the 6-digit code
  insert into public.gym_invites (
    gym_id,
    email,
    code,
    expires_at,
    created_by,
    created_at
  ) values (
    target_gym,
    p_email,
    v_code,
    now() + interval '14 days',
    auth.uid(),
    now()
  );

  return jsonb_build_object(
    'user_id', new_uid,
    'email', p_email,
    'full_name', trim(p_full_name),
    'phone', nullif(trim(p_phone), ''),
    'gym_id', target_gym,
    'gym_name', target_gym_name,
    'role', 'admin',
    'default_password', 'Password123!',
    'invite_code', v_code
  );
end $$;

-- 4. Super Admin: Delete gym with cascading user deletion
create or replace function public.hq_delete_gym(p_gym uuid)
returns jsonb language plpgsql security definer set search_path = auth, public as $$
declare
  uids uuid[];
  gym_rec record;
  users_count int := 0;
begin
  -- Platform permission check
  perform public._need('gyms');

  select * into gym_rec from public.gyms where id = p_gym;
  if not found then
    raise exception 'Gym not found';
  end if;

  if p_gym = public.primary_gym_id() then
    raise exception 'Cannot delete the primary platform gym';
  end if;

  -- Collect all users belonging to this gym
  select array_agg(id) into uids from public.profiles where gym_id = p_gym;
  users_count := coalesce(array_length(uids, 1), 0);

  -- Delete the gym (cascades to all tenant tables: memberships, attendance, plans, etc.)
  delete from public.gyms where id = p_gym;

  -- Delete auth users belonging to this gym
  if uids is not null and users_count > 0 then
    delete from auth.users where id = any(uids);
  end if;

  perform public._audit_platform(
    'gym_deleted',
    'gyms',
    p_gym,
    jsonb_build_object('name', gym_rec.name, 'slug', gym_rec.slug, 'deleted_users', users_count),
    null
  );

  return jsonb_build_object('ok', true, 'deleted_gym_id', p_gym, 'deleted_users_count', users_count);
end $$;

-- Grant permissions to authenticated users
grant execute on function public.redeem_gym_invite(text) to authenticated;
grant execute on function public.admin_create_staff_admin(text, text, text, uuid) to authenticated;
grant execute on function public.hq_delete_gym(uuid) to authenticated;
