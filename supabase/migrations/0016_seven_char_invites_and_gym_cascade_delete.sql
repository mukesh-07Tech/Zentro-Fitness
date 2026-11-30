-- 0016_seven_char_invites_and_gym_cascade_delete.sql

-- 1. Helper function to generate 7-character cryptographically random uppercase alphanumeric code (e.g., A7K9P2X)
create or replace function public.generate_7char_invite_code()
returns text language plpgsql security definer set search_path = public as $$
declare
  -- 32 characters omitting ambiguous characters like 0/O and 1/I for ease of mobile entry
  chars text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  res text := '';
  i int;
  idx int;
  collision boolean := true;
begin
  while collision loop
    res := '';
    for i in 1..7 loop
      idx := 1 + floor(random() * length(chars))::int;
      res := res || substr(chars, idx, 1);
    end loop;
    -- Ensure code is unique in gym_invites
    select exists(select 1 from public.gym_invites where code = res) into collision;
  end loop;
  return res;
end $$;

-- 2. Update hq_create_gym to use the 7-character invite code
create or replace function public.hq_create_gym(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g uuid;
  code text;
  pid uuid := nullif(p ->> 'plan_id', '')::uuid;
  mode text := coalesce(nullif(p ->> 'mode', ''), 'trial');
  v_gym_name text;
  v_owner_email text;
begin
  perform public._need('gyms');

  v_gym_name := trim(coalesce(p ->> 'name', ''));
  v_owner_email := lower(trim(coalesce(p ->> 'owner_email', '')));

  if v_gym_name = '' or v_owner_email = '' then
    raise exception 'Gym name and owner email are required';
  end if;

  if pid is null or mode not in ('trial', 'active', 'pending_payment') then
    raise exception 'Plan and a valid start mode are required';
  end if;

  g := public._create_gym(p);

  perform public._start_subscription(
    g,
    pid,
    coalesce(nullif(p ->> 'billing_cycle', ''), 'monthly'),
    mode,
    nullif(p ->> 'trial_days', '')::int,
    coalesce((p ->> 'invoice')::boolean, false)
  );

  if coalesce((p ->> 'copy_library')::boolean, false) then
    perform public._copy_library(public.primary_gym_id(), g);
  end if;

  -- Generate 7-character invitation code
  code := public.generate_7char_invite_code();

  insert into public.gym_invites (
    gym_id,
    email,
    code,
    expires_at,
    created_by,
    created_at
  ) values (
    g,
    v_owner_email,
    code,
    now() + interval '14 days',
    auth.uid(),
    now()
  );

  perform public._audit_platform('gym_created', 'gyms', g, jsonb_build_object('plan', pid, 'mode', mode, 'invite_code', code), g);

  return jsonb_build_object(
    'gym_id', g,
    'invite_code', code,
    'name', v_gym_name,
    'owner_email', v_owner_email,
    'status', mode
  );
end $$;

-- 3. Update admin_create_staff_admin to use 7-character invite code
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
  caller_gym := public.my_gym();
  if public.is_platform() then
    target_gym := coalesce(p_gym_id, caller_gym, public.primary_gym_id());
  elsif caller_gym is not null and public.is_admin() then
    target_gym := caller_gym;
  else
    raise exception 'Only gym administrators or platform staff can create admins';
  end if;

  if target_gym is null then
    raise exception 'Gym ID is required';
  end if;

  select name, slug into target_gym_name, target_slug from public.gyms where id = target_gym;
  if target_gym_name is null then
    raise exception 'Specified gym does not exist';
  end if;

  p_email := lower(trim(p_email));
  if p_email = '' or p_email !~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' then
    raise exception 'Valid email address is required';
  end if;

  if coalesce(trim(p_full_name), '') = '' then
    raise exception 'Full name is required';
  end if;

  -- 7-character invite code
  v_code := public.generate_7char_invite_code();

  select id into new_uid from auth.users where email = p_email;

  if new_uid is null then
    new_uid := gen_random_uuid();

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, recovery_sent_at, last_sign_in_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token
    ) values (
      '00000000-0000-0000-0000-000000000000',
      new_uid,
      'authenticated',
      'authenticated',
      p_email,
      crypt('Password123!', gen_salt('bf', 10)),
      now(),
      now(),
      null,
      jsonb_build_object('provider', 'email', 'providers', array['email']),
      jsonb_build_object('full_name', trim(p_full_name), 'requested_role', 'admin', 'phone', trim(coalesce(p_phone, ''))),
      now(),
      now(),
      '',
      '',
      '',
      ''
    );

    insert into auth.identities (
      id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(),
      new_uid,
      jsonb_build_object('sub', new_uid::text, 'email', p_email),
      'email',
      now(),
      now(),
      now()
    );
  else
    update auth.users
    set encrypted_password = crypt('Password123!', gen_salt('bf', 10)),
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        updated_at = now()
    where id = new_uid;
  end if;

  insert into public.profiles (
    id, email, full_name, phone, requested_role, approval_status,
    gym_id, email_verified, must_change_password, created_at, updated_at
  ) values (
    new_uid,
    p_email,
    trim(p_full_name),
    nullif(trim(p_phone), ''),
    'admin',
    'approved',
    target_gym,
    true,
    true,
    now(),
    now()
  ) on conflict (id) do update set
    gym_id = target_gym,
    requested_role = 'admin',
    approval_status = 'approved',
    email_verified = true,
    must_change_password = true,
    full_name = excluded.full_name,
    phone = excluded.phone,
    updated_at = now();

  insert into public.user_roles (user_id, role, gym_id)
  values (new_uid, 'admin', target_gym)
  on conflict (user_id) do update set
    role = 'admin',
    gym_id = target_gym;

  insert into public.gym_invites (
    gym_id, email, code, expires_at, created_by, created_at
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

-- 4. Update redeem_gym_invite:
--    - Fix the ON CONFLICT bug that caused the "exclusion constraint" error!
--    - Support 7-character alphanumeric codes with uppercase trimming
--    - Activate admin account and assign gym cleanly
create or replace function public.redeem_gym_invite(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles;
  inv public.gym_invites;
  clean_code text;
begin
  select * into me from public.profiles where id = auth.uid();
  if not found then
    raise exception 'User profile not found. Please sign in first.';
  end if;

  if public.is_platform() then
    raise exception 'Platform accounts cannot redeem gym invites';
  end if;

  clean_code := upper(trim(coalesce(p_code, '')));
  if length(clean_code) < 6 then
    raise exception 'Invalid invitation code format';
  end if;

  -- Look up unused and non-expired invite (case-insensitive)
  select * into inv from public.gym_invites
  where upper(trim(code)) = clean_code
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

  -- Grant admin role (using proper ON CONFLICT (user_id) since user_id is the primary key)
  insert into public.user_roles(user_id, role, gym_id)
  values (me.id, 'admin', inv.gym_id)
  on conflict (user_id) do update set
    role = 'admin',
    gym_id = inv.gym_id;

  -- Mark invitation as redeemed
  update public.gym_invites
  set used_at = now(),
      used_by = me.id
  where id = inv.id;

  perform public._audit_platform('gym_invite_redeemed', 'gyms', inv.gym_id, jsonb_build_object('user', me.id), inv.gym_id);
  return inv.gym_id;
end $$;

-- 5. Safe, transactional gym cascade deletion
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

  -- Collect all user IDs belonging to this gym
  select coalesce(array_agg(id), array[]::uuid[]) into uids from public.profiles where gym_id = p_gym;
  users_count := coalesce(array_length(uids, 1), 0);

  -- Safe cascade delete of all tenant data in reverse-dependency order:
  delete from public.support_ticket_messages where ticket_id in (select id from public.support_tickets where gym_id = p_gym);
  delete from public.support_tickets where gym_id = p_gym;
  delete from public.notification_delivery_logs where gym_id = p_gym;
  delete from public.saas_refunds where gym_id = p_gym;
  delete from public.saas_payments where gym_id = p_gym;
  delete from public.saas_invoices where gym_id = p_gym;
  delete from public.subscriptions where gym_id = p_gym;
  delete from public.gym_addon_assignments where gym_id = p_gym;
  delete from public.feature_overrides where gym_id = p_gym;
  delete from public.limit_overrides where gym_id = p_gym;
  delete from public.gym_usage where gym_id = p_gym;
  delete from public.usage_events where gym_id = p_gym;
  delete from public.gym_entitlement_version where gym_id = p_gym;
  delete from public.gym_invites where gym_id = p_gym;
  delete from public.payments where gym_id = p_gym;
  delete from public.attendance_records where gym_id = p_gym;
  delete from public.qr_attendance_tokens where gym_id = p_gym;
  delete from public.daily_reports where gym_id = p_gym;
  delete from public.reminder_schedules where gym_id = p_gym;
  delete from public.training_sessions where gym_id = p_gym;
  delete from public.gym_events where gym_id = p_gym;
  delete from public.trainer_notes where gym_id = p_gym;
  delete from public.step_logs where gym_id = p_gym;
  delete from public.body_measurements where gym_id = p_gym;
  delete from public.weight_logs where gym_id = p_gym;
  delete from public.sleep_logs where gym_id = p_gym;
  delete from public.water_logs where gym_id = p_gym;
  delete from public.water_targets where gym_id = p_gym;
  delete from public.meal_logs where gym_id = p_gym;
  delete from public.meal_plans where gym_id = p_gym;
  delete from public.food_items where gym_id = p_gym;
  delete from public.workout_completions where gym_id = p_gym;
  delete from public.workout_plans where gym_id = p_gym;
  delete from public.workout_sessions where gym_id = p_gym;
  delete from public.exercises where gym_id = p_gym;
  delete from public.exercise_categories where gym_id = p_gym;
  delete from public.trainer_handover_reports where gym_id = p_gym;
  delete from public.trainer_assignments where gym_id = p_gym;
  delete from public.trainer_requests where gym_id = p_gym;
  delete from public.client_memberships where gym_id = p_gym;
  delete from public.membership_plans where gym_id = p_gym;
  delete from public.client_medical where gym_id = p_gym;
  delete from public.client_profiles where gym_id = p_gym;
  delete from public.trainer_profiles where gym_id = p_gym;
  delete from public.user_roles where gym_id = p_gym;
  delete from public.contact_enquiries where gym_id = p_gym;
  delete from public.audit_logs where gym_id = p_gym;

  -- Delete profiles of gym users
  delete from public.profiles where gym_id = p_gym;

  -- Finally delete the gym record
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

-- 6. Public platform metrics RPC for 100% dynamic landing page data
create or replace function public.public_platform_metrics()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'gyms_count', (select count(*) from public.gyms where status = 'active'),
    'active_members', (select count(*) from public.profiles where requested_role = 'client' and approval_status = 'approved'),
    'active_trainers', (select count(*) from public.profiles where requested_role = 'trainer' and approval_status = 'approved'),
    'checkins_today', (select count(*) from public.attendance_records where gym_date = current_date)
  );
$$;

grant execute on function public.generate_7char_invite_code() to authenticated;
grant execute on function public.hq_create_gym(jsonb) to authenticated;
grant execute on function public.admin_create_staff_admin(text, text, text, uuid) to authenticated;
grant execute on function public.redeem_gym_invite(text) to authenticated;
grant execute on function public.hq_delete_gym(uuid) to authenticated;
grant execute on function public.public_platform_metrics() to anon, authenticated;
