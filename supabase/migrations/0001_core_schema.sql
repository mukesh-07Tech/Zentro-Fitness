-- FORGE FITNESS: core schema, RLS and business rules.
-- STATUS: written but NOT executed or tested (no Postgres/Supabase was available when authored).
-- Run it on a fresh Supabase project and fix any errors it reports before relying on it.

create extension if not exists btree_gist with schema extensions;

create type public.app_role as enum ('admin','trainer','client');
create type public.approval_status as enum ('pending','approved','rejected','suspended');

create function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create function public.gym_today() returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date $$;

-- ───────────── Identity, roles, approval ─────────────
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  phone text,
  requested_role public.app_role not null default 'client' check (requested_role <> 'admin'),
  approval_status public.approval_status not null default 'pending',
  rejection_reason text,
  timezone text not null default 'Asia/Kolkata',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Roles live here and are only written by review_account() or a manual admin bootstrap.
create table public.user_roles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role public.app_role not null,
  granted_at timestamptz not null default now()
);
create table public.client_profiles (
  id uuid primary key references public.profiles(id) on delete cascade,
  age int check (age between 10 and 100),
  fitness_goal text, experience_level text,
  preferred_plan_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.client_medical (          -- trainers may read only when consent is true
  client_id uuid primary key references public.client_profiles(id) on delete cascade,
  injury_info text,
  consent_trainer_access boolean not null default false,
  updated_at timestamptz not null default now()
);
create table public.trainer_profiles (
  id uuid primary key references public.profiles(id) on delete cascade,
  qualifications text, certifications text, experience_years int check (experience_years >= 0),
  specialization text, bio text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid, action text not null, entity text, entity_id uuid, details jsonb,
  created_at timestamptz not null default now()
);

-- ───────────── Memberships ─────────────
create table public.membership_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  price_inr numeric(10,2) not null check (price_inr >= 0),
  duration_days int not null check (duration_days > 0),
  benefits jsonb not null default '[]', facilities jsonb not null default '[]',
  trainer_access boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.client_profiles add foreign key (preferred_plan_id) references public.membership_plans(id);
create table public.client_memberships (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id),
  plan_id uuid not null references public.membership_plans(id),
  starts_on date not null, ends_on date not null check (ends_on >= starts_on),
  status text not null default 'active' check (status in ('active','expired','cancelled')),
  created_at timestamptz not null default now()
);
create index on public.client_memberships(client_id, ends_on);

-- ───────────── Trainer assignment and handover ─────────────
create table public.trainer_requests (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id),
  trainer_id uuid not null references public.profiles(id),
  status text not null default 'pending' check (status in ('pending','accepted','rejected','cancelled')),
  created_at timestamptz not null default now(), responded_at timestamptz,
  check (client_id <> trainer_id)
);
create unique index one_pending_request_per_client on public.trainer_requests(client_id) where status = 'pending';

create table public.trainer_assignments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id),
  trainer_id uuid not null references public.profiles(id),
  status text not null check (status in ('active','transferring','pending_handover','ended')),
  previous_assignment_id uuid references public.trainer_assignments(id),
  started_at timestamptz, ended_at timestamptz,
  created_at timestamptz not null default now(),
  check (client_id <> trainer_id)
);
-- one current trainer and at most one incoming trainer per client; history rows stay forever
create unique index one_current_trainer on public.trainer_assignments(client_id) where status in ('active','transferring');
create unique index one_incoming_trainer on public.trainer_assignments(client_id) where status = 'pending_handover';

create table public.trainer_handover_reports (
  id uuid primary key default gen_random_uuid(),
  new_assignment_id uuid not null unique references public.trainer_assignments(id),
  client_id uuid not null references public.profiles(id),
  from_trainer uuid not null references public.profiles(id),
  to_trainer uuid not null references public.profiles(id),
  report jsonb not null,
  submitted_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  override_reason text, overridden_by uuid references public.profiles(id)
);

-- ───────────── Role helpers (security definer, so they bypass RLS safely) ─────────────
create function public.is_approved() returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.profiles where id = auth.uid() and approval_status = 'approved') $$;
create function public.my_role() returns public.app_role language sql stable security definer set search_path = public as $$
  select r.role from public.user_roles r join public.profiles p on p.id = r.user_id
  where r.user_id = auth.uid() and p.approval_status = 'approved' $$;
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false) $$;
-- read access: current trainer (also while a transfer is pending, so they can write the handover)
create function public.is_my_client(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'trainer', false) and exists(
    select 1 from public.trainer_assignments a
    where a.client_id = c and a.trainer_id = auth.uid() and a.status in ('active','transferring')) $$;
-- write access (workouts, meal plans, sessions): ONLY a fully active trainer, never the incoming trainer before handover
create function public.can_train(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'trainer', false) and exists(
    select 1 from public.trainer_assignments a
    where a.client_id = c and a.trainer_id = auth.uid() and a.status = 'active') $$;

create function public._audit(p_action text, p_entity text, p_id uuid, p_details jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_logs(actor_id, action, entity, entity_id, details) values (auth.uid(), p_action, p_entity, p_id, p_details) $$;

-- ───────────── Notifications ─────────────
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null, title text not null, body text, payload jsonb,
  dedupe_key text, read_at timestamptz, created_at timestamptz not null default now()
);
create unique index notif_dedupe on public.notifications(user_id, dedupe_key) where dedupe_key is not null;
create table public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  email boolean not null default true, whatsapp boolean not null default false,
  reminders jsonb not null default '{}', updated_at timestamptz not null default now()
);
create table public.notification_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  channel text not null check (channel in ('email','whatsapp')),
  status text not null default 'queued' check (status in ('queued','sent','failed')),
  attempts int not null default 0, last_error text, provider_message_id text,
  created_at timestamptz not null default now(), sent_at timestamptz
);
create function public._notify(p_user uuid, p_type text, p_title text, p_body text default null, p_payload jsonb default null)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, type, title, body, payload) values (p_user, p_type, p_title, p_body, p_payload) $$;

-- ───────────── Signup: profile always starts PENDING; role is never taken from metadata ─────────────
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'); rr public.app_role;
begin
  rr := case when m->>'requested_role' = 'trainer' then 'trainer'::public.app_role else 'client'::public.app_role end;
  insert into public.profiles(id, full_name, phone, requested_role)
    values (new.id, coalesce(nullif(trim(m->>'full_name'), ''), 'New user'), nullif(m->>'phone', ''), rr);
  if rr = 'client' then
    insert into public.client_profiles(id, age, fitness_goal, preferred_plan_id)
      values (new.id, case when m->>'age' ~ '^\d{1,3}$' then (m->>'age')::int end, nullif(m->>'fitness_goal', ''),
              (select mp.id from public.membership_plans mp where mp.id::text = m->>'preferred_plan' and mp.is_active));
  else
    insert into public.trainer_profiles(id, qualifications, certifications, experience_years, specialization)
      values (new.id, nullif(m->>'qualifications', ''), nullif(m->>'certifications', ''),
              case when m->>'experience_years' ~ '^\d{1,2}$' then (m->>'experience_years')::int end, nullif(m->>'specialization', ''));
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create function public.guard_profile_update() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() and (
       new.id <> old.id or new.approval_status is distinct from old.approval_status
       or new.rejection_reason is distinct from old.rejection_reason or new.requested_role is distinct from old.requested_role)
  then raise exception 'Not allowed to change approval, role or id'; end if;
  return new;
end $$;
create trigger guard_profile before update on public.profiles for each row execute function public.guard_profile_update();

create function public.review_account(p_user uuid, p_status public.approval_status, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare rr public.app_role;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if p_status = 'pending' then raise exception 'Invalid target status'; end if;
  if p_status = 'rejected' and coalesce(trim(p_reason), '') = '' then raise exception 'Rejection reason required'; end if;
  update public.profiles set approval_status = p_status, rejection_reason = case when p_status = 'rejected' then p_reason end where id = p_user
    returning requested_role into rr;
  if not found then raise exception 'User not found'; end if;
  if p_status = 'approved' then
    insert into public.user_roles(user_id, role) values (p_user, rr) on conflict (user_id) do nothing;
  end if;
  perform public._audit('review_account', 'profiles', p_user, jsonb_build_object('status', p_status, 'reason', p_reason));
  perform public._notify(p_user, 'account_' || p_status, 'Your account is ' || p_status, p_reason);
end $$;

-- ───────────── Trainer request, transfer and handover workflow ─────────────
create function public.request_trainer(p_trainer uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if public.my_role() <> 'client' then raise exception 'Clients only'; end if;
  if not exists(select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
                where r.user_id = p_trainer and r.role = 'trainer' and p.approval_status = 'approved') then
    raise exception 'Trainer not available'; end if;
  insert into public.trainer_requests(client_id, trainer_id) values (auth.uid(), p_trainer) returning id into rid;
  perform public._notify(p_trainer, 'trainer_request', 'New client request', null, jsonb_build_object('request_id', rid));
  return rid;
end $$;

create function public.respond_trainer_request(p_request uuid, p_accept boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.trainer_requests; cur public.trainer_assignments; new_id uuid;
begin
  select * into r from public.trainer_requests where id = p_request and trainer_id = auth.uid() and status = 'pending' for update;
  if not found then raise exception 'Request not found'; end if;
  if not p_accept then
    update public.trainer_requests set status = 'rejected', responded_at = now() where id = p_request;
    perform public._notify(r.client_id, 'trainer_rejected', 'Trainer request declined'); return null;
  end if;
  update public.trainer_requests set status = 'accepted', responded_at = now() where id = p_request;
  select * into cur from public.trainer_assignments where client_id = r.client_id and status in ('active','transferring');
  if not found then
    insert into public.trainer_assignments(client_id, trainer_id, status, started_at)
      values (r.client_id, auth.uid(), 'active', now()) returning id into new_id;
    perform public._notify(r.client_id, 'trainer_accepted', 'Trainer accepted your request');
  else
    if cur.status = 'transferring' then raise exception 'A transfer is already in progress'; end if;
    update public.trainer_assignments set status = 'transferring' where id = cur.id;
    insert into public.trainer_assignments(client_id, trainer_id, status, previous_assignment_id)
      values (r.client_id, auth.uid(), 'pending_handover', cur.id) returning id into new_id;
    perform public._notify(cur.trainer_id, 'handover_required', 'Submit a handover report', null, jsonb_build_object('assignment_id', new_id));
    perform public._notify(r.client_id, 'trainer_transfer', 'Trainer change started');
  end if;
  return new_id;
end $$;

create function public._complete_handover(p_new uuid) returns void language plpgsql security definer set search_path = public as $$
declare na public.trainer_assignments;
begin
  select * into na from public.trainer_assignments where id = p_new and status = 'pending_handover' for update;
  if not found then raise exception 'No pending handover'; end if;
  update public.trainer_assignments set status = 'ended', ended_at = now() where id = na.previous_assignment_id;
  update public.trainer_assignments set status = 'active', started_at = now() where id = p_new;
  perform public._notify(na.client_id, 'trainer_active', 'Your new trainer is now active');
end $$;

create function public.submit_handover(p_new_assignment uuid, p_report jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare na public.trainer_assignments; oa public.trainer_assignments; k text;
begin
  select * into na from public.trainer_assignments where id = p_new_assignment and status = 'pending_handover';
  if not found then raise exception 'No pending handover'; end if;
  select * into oa from public.trainer_assignments where id = na.previous_assignment_id and trainer_id = auth.uid() and status = 'transferring';
  if not found then raise exception 'Only the outgoing trainer can submit this report'; end if;
  foreach k in array array['client_summary','workout_history','current_performance','nutrition','limitations','recommendations'] loop
    if coalesce(trim(p_report->>k), '') = '' then raise exception 'Handover field missing: %', k; end if;
  end loop;
  insert into public.trainer_handover_reports(new_assignment_id, client_id, from_trainer, to_trainer, report)
    values (na.id, na.client_id, auth.uid(), na.trainer_id, p_report)
    on conflict (new_assignment_id) do update set report = excluded.report, submitted_at = now()
    where public.trainer_handover_reports.acknowledged_at is null;
  perform public._notify(na.trainer_id, 'handover_submitted', 'Handover report ready to review', null, jsonb_build_object('assignment_id', na.id));
end $$;

create function public.acknowledge_handover(p_new_assignment uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.trainer_handover_reports set acknowledged_at = now()
    where new_assignment_id = p_new_assignment and to_trainer = auth.uid() and acknowledged_at is null;
  if not found then raise exception 'No report to acknowledge'; end if;
  perform public._complete_handover(p_new_assignment);
end $$;

create function public.admin_override_handover(p_new_assignment uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Reason required'; end if;
  insert into public.trainer_handover_reports(new_assignment_id, client_id, from_trainer, to_trainer, report, acknowledged_at, override_reason, overridden_by)
    select a.id, a.client_id, o.trainer_id, a.trainer_id, '{}'::jsonb, now(), p_reason, auth.uid()
    from public.trainer_assignments a join public.trainer_assignments o on o.id = a.previous_assignment_id where a.id = p_new_assignment
    on conflict (new_assignment_id) do update set override_reason = p_reason, overridden_by = auth.uid(), acknowledged_at = now();
  perform public._audit('handover_override', 'trainer_assignments', p_new_assignment, jsonb_build_object('reason', p_reason));
  perform public._complete_handover(p_new_assignment);
end $$;

create function public.admin_assign_trainer(p_client uuid, p_trainer uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Reason required'; end if;
  update public.trainer_assignments set status = 'ended', ended_at = now() where client_id = p_client and status in ('active','transferring','pending_handover');
  insert into public.trainer_assignments(client_id, trainer_id, status, started_at) values (p_client, p_trainer, 'active', now());
  perform public._audit('admin_assign_trainer', 'profiles', p_client, jsonb_build_object('trainer', p_trainer, 'reason', p_reason));
end $$;

-- ───────────── Workouts ─────────────
create table public.exercise_categories (id uuid primary key default gen_random_uuid(), name text not null unique);
create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.exercise_categories(id),
  name text not null, muscle_group text, difficulty text check (difficulty in ('beginner','intermediate','advanced')),
  equipment text, instructions text, image_path text, video_path text, is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.workout_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id), trainer_id uuid not null references public.profiles(id),
  name text not null, category text, difficulty text, start_date date not null, end_date date,
  training_days int[] not null default '{}', notes text,
  status text not null default 'active' check (status in ('active','completed','archived')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create table public.workout_plan_exercises (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.workout_plans(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id), position int not null default 0,
  sets int check (sets > 0), reps int check (reps > 0), weight_kg numeric(6,2) check (weight_kg >= 0),
  duration_sec int check (duration_sec > 0), rest_sec int check (rest_sec >= 0), rounds int check (rounds > 0), instructions text
);
create table public.workout_completions (   -- actual performance, separate from prescribed values
  id uuid primary key default gen_random_uuid(),
  plan_exercise_id uuid not null references public.workout_plan_exercises(id) on delete cascade,
  client_id uuid not null references public.profiles(id),
  completed_on date not null default public.gym_today(),
  sets_done int check (sets_done >= 0), reps_done int check (reps_done >= 0), weight_done_kg numeric(6,2) check (weight_done_kg >= 0),
  completed boolean not null default true, feedback text, created_at timestamptz not null default now(),
  unique (plan_exercise_id, client_id, completed_on)
);

-- ───────────── Nutrition (values only from stored data; nothing is invented) ─────────────
create table public.food_items (
  id uuid primary key default gen_random_uuid(),
  name text not null, category text,
  kcal_per_100g numeric(7,2) not null check (kcal_per_100g >= 0), protein_g numeric(6,2) not null check (protein_g >= 0),
  carbs_g numeric(6,2) not null check (carbs_g >= 0), fat_g numeric(6,2) not null check (fat_g >= 0), fibre_g numeric(6,2) not null check (fibre_g >= 0),
  grams_per_serving numeric(8,2) check (grams_per_serving > 0),   -- required for 'serving' units
  density_g_per_ml numeric(5,3) check (density_g_per_ml > 0),     -- required for 'ml' units
  image_path text, is_verified boolean not null default false, created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id), trainer_id uuid not null references public.profiles(id),
  name text not null, valid_from date not null, valid_to date, notes text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.meal_plan_items (
  id uuid primary key default gen_random_uuid(),
  meal_plan_id uuid not null references public.meal_plans(id) on delete cascade,
  meal_type text not null check (meal_type in ('breakfast','morning_snack','lunch','evening_snack','dinner','pre_workout','post_workout')),
  food_id uuid not null references public.food_items(id),
  serving_qty numeric(8,2) not null check (serving_qty > 0), serving_unit text not null check (serving_unit in ('g','ml','serving')),
  quantity_g numeric(8,2) not null, meal_time time, instructions text
);
create function public.set_item_grams() returns trigger language plpgsql as $$
declare f public.food_items;
begin
  select * into f from public.food_items where id = new.food_id;
  new.quantity_g := case new.serving_unit
    when 'g' then new.serving_qty
    when 'ml' then new.serving_qty * f.density_g_per_ml
    else new.serving_qty * f.grams_per_serving end;
  if new.quantity_g is null then raise exception 'No serving conversion defined for food %', f.name; end if;
  return new;
end $$;
create trigger item_grams before insert or update on public.meal_plan_items for each row execute function public.set_item_grams();
-- Nutrient = per-100g value x grams / 100
create view public.meal_plan_item_nutrition with (security_invoker = true) as
select i.id as item_id, i.meal_plan_id, i.meal_type, i.food_id, f.name, f.is_verified, i.quantity_g,
  round(f.kcal_per_100g * i.quantity_g / 100, 1) as kcal, round(f.protein_g * i.quantity_g / 100, 1) as protein_g,
  round(f.carbs_g * i.quantity_g / 100, 1) as carbs_g, round(f.fat_g * i.quantity_g / 100, 1) as fat_g,
  round(f.fibre_g * i.quantity_g / 100, 1) as fibre_g
from public.meal_plan_items i join public.food_items f on f.id = i.food_id;
create view public.meal_plan_totals with (security_invoker = true) as
select meal_plan_id, meal_type, sum(kcal) as kcal, sum(protein_g) as protein_g, sum(carbs_g) as carbs_g, sum(fat_g) as fat_g, sum(fibre_g) as fibre_g
from public.meal_plan_item_nutrition group by grouping sets ((meal_plan_id, meal_type), (meal_plan_id));  -- meal_type null = daily total
create table public.meal_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id),
  meal_plan_item_id uuid not null references public.meal_plan_items(id) on delete cascade,
  logged_on date not null default public.gym_today(), completed boolean not null default true,
  unique (meal_plan_item_id, client_id, logged_on)
);

-- ───────────── Client trackers ─────────────
create table public.water_targets (client_id uuid primary key references public.profiles(id) on delete cascade, target_ml int not null check (target_ml between 500 and 10000),
  reminder_every_min int check (reminder_every_min > 0), set_by uuid references public.profiles(id), updated_at timestamptz not null default now());
create table public.water_logs (id uuid primary key default gen_random_uuid(), client_id uuid not null references public.profiles(id) on delete cascade,
  logged_at timestamptz not null default now(), amount_ml int not null check (amount_ml between 1 and 5000));
create table public.sleep_logs (id uuid primary key default gen_random_uuid(), client_id uuid not null references public.profiles(id) on delete cascade,
  sleep_date date not null, bedtime timestamptz not null, wake_time timestamptz not null, duration_min int,
  check (wake_time > bedtime), unique (client_id, sleep_date));
create function public.set_sleep_duration() returns trigger language plpgsql as $$
begin new.duration_min := round(extract(epoch from (new.wake_time - new.bedtime)) / 60); return new; end $$;
create trigger sleep_duration before insert or update on public.sleep_logs for each row execute function public.set_sleep_duration();
create table public.weight_logs (id uuid primary key default gen_random_uuid(), client_id uuid not null references public.profiles(id) on delete cascade,
  logged_on date not null default public.gym_today(), weight_kg numeric(5,2) not null check (weight_kg between 20 and 400),
  height_cm numeric(5,1) check (height_cm between 80 and 250), body_fat_pct numeric(4,1) check (body_fat_pct between 2 and 70), unique (client_id, logged_on));
create table public.body_measurements (id uuid primary key default gen_random_uuid(), client_id uuid not null references public.profiles(id) on delete cascade,
  logged_on date not null default public.gym_today(), waist_cm numeric(5,1), chest_cm numeric(5,1), arms_cm numeric(5,1), thighs_cm numeric(5,1), unique (client_id, logged_on));
create table public.step_logs (id uuid primary key default gen_random_uuid(), client_id uuid not null references public.profiles(id) on delete cascade,
  logged_on date not null default public.gym_today(), steps int not null check (steps between 0 and 200000), source text not null default 'manual', unique (client_id, logged_on));
create table public.trainer_notes (id uuid primary key default gen_random_uuid(), client_id uuid not null references public.profiles(id),
  trainer_id uuid not null references public.profiles(id) default auth.uid(), kind text not null default 'observation',
  note text not null check (char_length(note) between 1 and 4000), is_private boolean not null default true, created_at timestamptz not null default now());

-- ───────────── Calendar ─────────────
create table public.gym_events (id uuid primary key default gen_random_uuid(), title text not null, kind text not null default 'event' check (kind in ('event','class','holiday','program')),
  starts_at timestamptz not null, ends_at timestamptz not null check (ends_at > starts_at), trainer_id uuid references public.profiles(id), description text,
  created_at timestamptz not null default now());
create table public.training_sessions (id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references public.profiles(id), client_id uuid not null references public.profiles(id),
  starts_at timestamptz not null, ends_at timestamptz not null check (ends_at > starts_at),
  status text not null default 'scheduled' check (status in ('scheduled','completed','cancelled')), created_at timestamptz not null default now(),
  exclude using gist (trainer_id with =, tstzrange(starts_at, ends_at) with &&) where (status <> 'cancelled'));

-- ───────────── QR attendance ─────────────
create table public.qr_attendance_tokens (id uuid primary key default gen_random_uuid(), jti uuid not null unique default gen_random_uuid(),
  trainer_id uuid not null references public.profiles(id), gym_date date not null, expires_at timestamptz not null,
  created_at timestamptz not null default now(), unique (trainer_id, gym_date));
create table public.attendance_records (id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id), trainer_id uuid not null references public.profiles(id),
  gym_date date not null, check_in_at timestamptz not null default now(), check_out_at timestamptz,
  corrected_by uuid references public.profiles(id), correction_reason text, created_at timestamptz not null default now(),
  check (check_out_at is null or check_out_at >= check_in_at));
create unique index one_open_session on public.attendance_records(client_id) where check_out_at is null;
create index on public.attendance_records(gym_date, trainer_id);

create function public.issue_qr_token() returns setof public.qr_attendance_tokens language plpgsql security definer set search_path = public as $$
declare d date := public.gym_today();
begin
  if public.my_role() <> 'trainer' then raise exception 'Trainers only'; end if;
  insert into public.qr_attendance_tokens(trainer_id, gym_date, expires_at)
    values (auth.uid(), d, ((d + 1)::timestamp at time zone 'Asia/Kolkata')) on conflict (trainer_id, gym_date) do nothing;
  return query select * from public.qr_attendance_tokens where trainer_id = auth.uid() and gym_date = d;
end $$;

-- Called ONLY by the Edge Function (service role) after it verifies the QR's HMAC signature and the user's JWT.
create function public.scan_attendance(p_client uuid, p_trainer uuid, p_jti uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tok public.qr_attendance_tokens; o public.attendance_records;
begin
  select * into tok from public.qr_attendance_tokens where jti = p_jti and trainer_id = p_trainer;
  if not found or tok.expires_at <= now() or tok.gym_date <> public.gym_today() then raise exception 'invalid_or_expired_qr'; end if;
  if not exists(select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
                where r.user_id = p_client and r.role = 'client' and p.approval_status = 'approved') then raise exception 'client_not_approved'; end if;
  if not exists(select 1 from public.trainer_assignments where client_id = p_client and trainer_id = p_trainer and status = 'active') then raise exception 'wrong_trainer'; end if;
  select * into o from public.attendance_records where client_id = p_client and check_out_at is null for update;
  if found then
    if o.trainer_id <> p_trainer then raise exception 'wrong_trainer'; end if;
    if now() - o.check_in_at < interval '5 minutes' then raise exception 'duplicate_scan'; end if;
    update public.attendance_records set check_out_at = now() where id = o.id;
    return jsonb_build_object('action', 'check_out', 'at', now());
  end if;
  insert into public.attendance_records(client_id, trainer_id, gym_date) values (p_client, p_trainer, public.gym_today());
  return jsonb_build_object('action', 'check_in', 'at', now());
end $$;

create function public.correct_attendance(p_id uuid, p_in timestamptz, p_out timestamptz, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Reason required'; end if;
  update public.attendance_records set check_in_at = p_in, check_out_at = p_out, corrected_by = auth.uid(), correction_reason = p_reason where id = p_id;
  perform public._audit('correct_attendance', 'attendance_records', p_id, jsonb_build_object('in', p_in, 'out', p_out, 'reason', p_reason));
end $$;

-- ───────────── Reports and enquiries ─────────────
create table public.daily_reports (id uuid primary key default gen_random_uuid(), client_id uuid not null references public.profiles(id) on delete cascade,
  report_date date not null, data jsonb not null, created_at timestamptz not null default now(), unique (client_id, report_date));
create table public.contact_enquiries (id uuid primary key default gen_random_uuid(), name text not null, email text not null, phone text, message text not null, created_at timestamptz not null default now());

create function public.generate_daily_report(p_client uuid, p_date date) returns void language sql security definer set search_path = public as $$
  insert into public.daily_reports(client_id, report_date, data)
  select p_client, p_date, jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('in', a.check_in_at, 'out', a.check_out_at)) from public.attendance_records a where a.client_id = p_client and a.gym_date = p_date), '[]'),
    'exercises_completed', (select count(*) from public.workout_completions c where c.client_id = p_client and c.completed_on = p_date and c.completed),
    'water_ml', (select coalesce(sum(w.amount_ml), 0) from public.water_logs w where w.client_id = p_client and (w.logged_at at time zone 'Asia/Kolkata')::date = p_date),
    'sleep_min', (select s.duration_min from public.sleep_logs s where s.client_id = p_client and s.sleep_date = p_date),
    'steps', (select st.steps from public.step_logs st where st.client_id = p_client and st.logged_on = p_date),
    'weight_kg', (select wl.weight_kg from public.weight_logs wl where wl.client_id = p_client and wl.logged_on = p_date),
    'kcal_consumed', (select coalesce(sum(n.kcal), 0) from public.meal_logs ml join public.meal_plan_item_nutrition n on n.item_id = ml.meal_plan_item_id where ml.client_id = p_client and ml.logged_on = p_date and ml.completed),
    'protein_g_consumed', (select coalesce(sum(n.protein_g), 0) from public.meal_logs ml join public.meal_plan_item_nutrition n on n.item_id = ml.meal_plan_item_id where ml.client_id = p_client and ml.logged_on = p_date and ml.completed))
  on conflict (client_id, report_date) do update set data = excluded.data $$;

-- ───────────── Trainer directory (limited columns, approved trainers only) ─────────────
create view public.trainer_directory as
select p.id, p.full_name, t.specialization, t.experience_years, t.certifications, t.bio
from public.profiles p join public.trainer_profiles t on t.id = p.id join public.user_roles r on r.user_id = p.id and r.role = 'trainer'
where p.approval_status = 'approved';

-- ───────────── Row Level Security ─────────────
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  for t in select table_name from information_schema.columns where table_schema = 'public' and column_name = 'updated_at'
           and table_name in (select tablename from pg_tables where schemaname = 'public') loop
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- identity
create policy profiles_read on public.profiles for select using (id = auth.uid() or public.is_admin() or public.is_my_client(id));
create policy profiles_update_own on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy roles_read on public.user_roles for select using (user_id = auth.uid() or public.is_admin());
create policy cp_read on public.client_profiles for select using (id = auth.uid() or public.is_admin() or public.is_my_client(id));
create policy cp_update on public.client_profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy cm_read on public.client_medical for select using (client_id = auth.uid() or public.is_admin()
  or (consent_trainer_access and public.is_my_client(client_id)));
create policy cm_write on public.client_medical for all using (client_id = auth.uid() and public.is_approved()) with check (client_id = auth.uid() and public.is_approved());
create policy tp_read on public.trainer_profiles for select using (id = auth.uid() or public.is_admin());
create policy tp_update on public.trainer_profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy audit_read on public.audit_logs for select using (public.is_admin());

-- memberships (plans are public so the marketing site can list them)
create policy plans_read on public.membership_plans for select using (is_active or public.is_admin());
create policy plans_admin on public.membership_plans for all using (public.is_admin()) with check (public.is_admin());
create policy mem_read on public.client_memberships for select using (client_id = auth.uid() or public.is_admin() or public.is_my_client(client_id));
create policy mem_admin on public.client_memberships for all using (public.is_admin()) with check (public.is_admin());

-- assignment workflow (writes happen only through the functions above)
create policy req_read on public.trainer_requests for select using (client_id = auth.uid() or trainer_id = auth.uid() or public.is_admin());
create policy asg_read on public.trainer_assignments for select using (client_id = auth.uid() or trainer_id = auth.uid() or public.is_admin());
create policy ho_read on public.trainer_handover_reports for select using (from_trainer = auth.uid() or to_trainer = auth.uid() or public.is_admin());

-- exercise library
create policy ex_read on public.exercises for select using (public.is_approved());
create policy ex_admin on public.exercises for all using (public.is_admin()) with check (public.is_admin());
create policy exc_read on public.exercise_categories for select using (public.is_approved());
create policy exc_admin on public.exercise_categories for all using (public.is_admin()) with check (public.is_admin());

-- workouts: trainers write only for clients they can actively train (incoming trainers are blocked until handover completes)
create policy wp_read on public.workout_plans for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());
create policy wp_ins on public.workout_plans for insert with check (trainer_id = auth.uid() and public.can_train(client_id));
create policy wp_upd on public.workout_plans for update using (trainer_id = auth.uid() and public.can_train(client_id)) with check (trainer_id = auth.uid() and public.can_train(client_id));
create policy wp_admin on public.workout_plans for all using (public.is_admin()) with check (public.is_admin());
create policy wpe_read on public.workout_plan_exercises for select using (exists(select 1 from public.workout_plans p where p.id = plan_id
  and (p.client_id = auth.uid() or public.is_my_client(p.client_id) or public.is_admin())));
create policy wpe_write on public.workout_plan_exercises for all
  using (exists(select 1 from public.workout_plans p where p.id = plan_id and p.trainer_id = auth.uid() and public.can_train(p.client_id)))
  with check (exists(select 1 from public.workout_plans p where p.id = plan_id and p.trainer_id = auth.uid() and public.can_train(p.client_id)));
create policy wc_read on public.workout_completions for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());
create policy wc_write on public.workout_completions for all
  using (client_id = auth.uid() and public.is_approved())
  with check (client_id = auth.uid() and exists(select 1 from public.workout_plan_exercises e join public.workout_plans p on p.id = e.plan_id
                                               where e.id = plan_exercise_id and p.client_id = auth.uid()));

-- nutrition
create policy food_read on public.food_items for select using (public.is_approved());
create policy food_ins on public.food_items for insert with check (created_by = auth.uid() and (public.my_role() = 'trainer' and not is_verified or public.is_admin()));
create policy food_upd on public.food_items for update using ((created_by = auth.uid() and not is_verified and public.my_role() = 'trainer') or public.is_admin())
  with check ((created_by = auth.uid() and not is_verified) or public.is_admin());
create policy food_del on public.food_items for delete using (public.is_admin());
create policy mp_read on public.meal_plans for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());
create policy mp_write on public.meal_plans for all using (trainer_id = auth.uid() and public.can_train(client_id)) with check (trainer_id = auth.uid() and public.can_train(client_id));
create policy mp_admin on public.meal_plans for all using (public.is_admin()) with check (public.is_admin());
create policy mpi_read on public.meal_plan_items for select using (exists(select 1 from public.meal_plans m where m.id = meal_plan_id
  and (m.client_id = auth.uid() or public.is_my_client(m.client_id) or public.is_admin())));
create policy mpi_write on public.meal_plan_items for all
  using (exists(select 1 from public.meal_plans m where m.id = meal_plan_id and m.trainer_id = auth.uid() and public.can_train(m.client_id)))
  with check (exists(select 1 from public.meal_plans m where m.id = meal_plan_id and m.trainer_id = auth.uid() and public.can_train(m.client_id)));
create policy ml_read on public.meal_logs for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());
create policy ml_write on public.meal_logs for all using (client_id = auth.uid() and public.is_approved())
  with check (client_id = auth.uid() and exists(select 1 from public.meal_plan_items i join public.meal_plans m on m.id = i.meal_plan_id where i.id = meal_plan_item_id and m.client_id = auth.uid()));

-- client-owned trackers: client writes own rows; assigned trainer and admin can read
do $$ declare t text; begin
  foreach t in array array['water_logs','sleep_logs','weight_logs','body_measurements','step_logs'] loop
    execute format('create policy %1$s_read on public.%1$I for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin())', t);
    execute format('create policy %1$s_write on public.%1$I for all using (client_id = auth.uid() and public.is_approved()) with check (client_id = auth.uid() and public.is_approved())', t);
  end loop;
end $$;
create policy wt_read on public.water_targets for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());
create policy wt_write on public.water_targets for all using (public.can_train(client_id) or public.is_admin()) with check (public.can_train(client_id) or public.is_admin());
create policy tn_read on public.trainer_notes for select using (trainer_id = auth.uid() or public.is_admin() or (client_id = auth.uid() and not is_private));
create policy tn_ins on public.trainer_notes for insert with check (trainer_id = auth.uid() and public.can_train(client_id));

-- calendar
create policy ev_read on public.gym_events for select using (public.is_approved());
create policy ev_admin on public.gym_events for all using (public.is_admin()) with check (public.is_admin());
create policy ts_read on public.training_sessions for select using (trainer_id = auth.uid() or client_id = auth.uid() or public.is_admin());
create policy ts_write on public.training_sessions for all using (trainer_id = auth.uid() and public.can_train(client_id)) with check (trainer_id = auth.uid() and public.can_train(client_id));
create policy ts_admin on public.training_sessions for all using (public.is_admin()) with check (public.is_admin());

-- attendance: read-only for users; writes only via scan_attendance / correct_attendance
create policy qr_read on public.qr_attendance_tokens for select using (trainer_id = auth.uid() or public.is_admin());
create policy att_read on public.attendance_records for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());

-- notifications and reports
create policy n_read on public.notifications for select using (user_id = auth.uid());
create policy n_mark on public.notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy np_all on public.notification_preferences for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy ndl_read on public.notification_delivery_logs for select using (public.is_admin());
create policy dr_read on public.daily_reports for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());
create policy ce_insert on public.contact_enquiries for insert to anon, authenticated
  with check (char_length(name) between 1 and 100 and char_length(message) between 5 and 2000 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
create policy ce_read on public.contact_enquiries for select using (public.is_admin());

-- ───────────── Function privileges ─────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.gym_today() to anon, authenticated;
-- policies on public tables call these helpers for anonymous visitors too (they return false when not signed in)
grant execute on function public.is_approved(), public.my_role(), public.is_admin(), public.is_my_client(uuid), public.can_train(uuid) to anon;
grant execute on function public.is_approved(), public.my_role(), public.is_admin(), public.is_my_client(uuid), public.can_train(uuid),
  public.review_account(uuid, public.approval_status, text), public.request_trainer(uuid), public.respond_trainer_request(uuid, boolean),
  public.submit_handover(uuid, jsonb), public.acknowledge_handover(uuid), public.admin_override_handover(uuid, text),
  public.admin_assign_trainer(uuid, uuid, text), public.issue_qr_token(), public.correct_attendance(uuid, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.scan_attendance(uuid, uuid, uuid), public.generate_daily_report(uuid, date) to service_role;
grant select on public.trainer_directory to authenticated;
