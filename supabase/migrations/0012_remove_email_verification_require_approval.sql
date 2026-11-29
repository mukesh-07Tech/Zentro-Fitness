-- 0012_remove_email_verification_require_approval.sql
-- 1. Automatically confirm email and set email_confirmed_at on signup so verification email is never required
create or replace function public.auto_confirm_auth_user()
returns trigger language plpgsql security definer set search_path = auth, public as $$
begin
  if new.email_confirmed_at is null then
    new.email_confirmed_at := now();
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_before_insert on auth.users;
create trigger on_auth_user_before_insert
  before insert on auth.users
  for each row execute function public.auto_confirm_auth_user();

-- Also ensure any existing unconfirmed users are confirmed
update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where email_confirmed_at is null;

-- 2. Update handle_new_user to always mark email_verified = true
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'); rr public.app_role; g uuid; v_slug text;
begin
  if m->>'signup_kind' in ('gym_owner', 'platform') then
    insert into public.profiles(id, full_name, phone, email, email_verified, approval_status)
      values (new.id, coalesce(nullif(trim(m->>'full_name'), ''), 'New user'), nullif(m->>'phone', ''), new.email, true, 'pending');
    return new;
  end if;
  v_slug := lower(nullif(trim(m->>'gym_slug'), ''));
  if v_slug is null then g := public.primary_gym_id();
  else select id into g from public.gyms where gyms.slug = v_slug and gyms.status = 'active'; end if;
  if g is null then raise exception 'Unknown or inactive gym code'; end if;
  rr := case when m->>'requested_role' = 'trainer' then 'trainer'::public.app_role else 'client'::public.app_role end;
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

-- 3. Update review_account (gym admin approves client or trainer for their gym)
-- Remove requirement for email_verified check
create or replace function public.review_account(p_user uuid, p_status public.approval_status, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare rr public.app_role; tgt public.profiles;
begin
  if not public.is_admin() and not public.is_platform() then raise exception 'Admin or platform owner only'; end if;
  select * into tgt from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  if not public.is_platform() and tgt.gym_id is distinct from public.my_gym() then
    raise exception 'User not found in your gym';
  end if;
  if p_status = 'pending' then raise exception 'Invalid target status'; end if;
  if p_status = 'rejected' and coalesce(trim(p_reason), '') = '' then raise exception 'Rejection reason required'; end if;

  update public.profiles
  set approval_status = p_status,
      email_verified = true,
      rejection_reason = case when p_status = 'rejected' then p_reason end
  where id = p_user
  returning requested_role into rr;

  if p_status = 'approved' then
    insert into public.user_roles(user_id, role) values (p_user, rr) on conflict (user_id) do update set role = rr;
  end if;

  perform public._audit('review_account', 'profiles', p_user, jsonb_build_object('status', p_status, 'reason', p_reason, 'gym_id', tgt.gym_id));
  perform public._notify(p_user, 'account_' || p_status, 'Your account is ' || p_status, p_reason);
end $$;

-- 4. Update submit_gym_application and redeem_gym_invite (no email_verified check needed)
create or replace function public.submit_gym_application(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; aid uuid; pid uuid := nullif(p ->> 'plan_id', '')::uuid; cyc text := coalesce(nullif(p ->> 'billing_cycle', ''), 'monthly');
begin
  select * into me from public.profiles where id = auth.uid();
  if not found or me.gym_id is not null or public.is_platform() then raise exception 'This account cannot apply for a gym'; end if;
  if coalesce(trim(p ->> 'gym_name'), '') = '' or coalesce(trim(p ->> 'owner_name'), '') = '' then raise exception 'Gym name and owner name are required'; end if;
  if cyc not in ('monthly','annual') then raise exception 'Invalid billing cycle'; end if;
  if pid is not null and not exists(select 1 from public.plans where id = pid and status = 'active' and is_public) then raise exception 'That plan is not available'; end if;
  insert into public.gym_applications(applicant_id, gym_name, legal_name, owner_name, owner_email, owner_phone, address, city, state, country, postal_code, gst_number, website, desired_slug, plan_id, billing_cycle, message)
  values (me.id, trim(p ->> 'gym_name'), p ->> 'legal_name', trim(p ->> 'owner_name'), coalesce(nullif(p ->> 'owner_email', ''), me.email), coalesce(p ->> 'owner_phone', me.phone), p ->> 'address', p ->> 'city', p ->> 'state',
          coalesce(nullif(p ->> 'country', ''), 'India'), p ->> 'postal_code', p ->> 'gst_number', p ->> 'website', nullif(p ->> 'desired_slug', ''), pid, cyc, p ->> 'message')
  returning id into aid;
  perform public._notify_platform('gym_application', 'New gym application', trim(p ->> 'gym_name'));
  if not coalesce((public._setting('gym_approval_required') #>> '{}')::boolean, true) then perform public._approve_application(aid, null, null, null, false, true); end if;
  return aid;
end $$;

create or replace function public.redeem_gym_invite(p_code text) returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; inv public.gym_invites;
begin
  select * into me from public.profiles where id = auth.uid();
  if not found or me.gym_id is not null or public.is_platform() then raise exception 'This account cannot redeem an invite'; end if;
  select * into inv from public.gym_invites where code = trim(p_code) and used_at is null and expires_at > now() for update;
  if not found or lower(inv.email) <> lower(me.email) then raise exception 'Invalid or expired invite code'; end if;
  perform public._prov_on();
  update public.profiles set gym_id = inv.gym_id, approval_status = 'approved', email_verified = true where id = me.id;
  insert into public.user_roles(user_id, role) values (me.id, 'admin');
  update public.gym_invites set used_at = now(), used_by = me.id where id = inv.id;
  perform public._audit_platform('gym_invite_redeemed', 'gyms', inv.gym_id, jsonb_build_object('user', me.id), inv.gym_id);
  return inv.gym_id;
end $$;

-- 5. Helper function for gym admin or platform owner to directly create a client or trainer account with default password 'Password123!'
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

  if p_role not in ('client', 'trainer') then
    raise exception 'Role must be client or trainer';
  end if;
  app_r := p_role::public.app_role;

  p_email := lower(trim(p_email));
  if coalesce(p_email, '') = '' then
    raise exception 'Email is required';
  end if;
  if exists (select 1 from auth.users where lower(email) = p_email) then
    raise exception 'An account with that email already exists';
  end if;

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
    jsonb_build_object('full_name', p_full_name, 'requested_role', p_role),
    now(),
    now(),
    '',
    ''
  );

  -- Update profile to approved status for this gym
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
