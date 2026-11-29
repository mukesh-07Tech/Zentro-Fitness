-- FORGE FITNESS part 2: extra tables, policies, storage, notification triggers, reminder/report jobs, analytics RPCs.
-- STATUS: written but NOT executed (no Postgres available when authored). Apply after 0001.

-- ───────────── Targets: extend water_targets into the per-client targets table ─────────────
alter table public.water_targets add column if not exists sleep_target_min int not null default 480 check (sleep_target_min between 240 and 720);
alter table public.water_targets add column if not exists step_goal int not null default 8000 check (step_goal between 1000 and 100000);

-- ───────────── New tables ─────────────
create table public.reminder_schedules (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('water','breakfast','lunch','dinner','snack','gym','sleep','meal')),
  local_time time not null, label text, enabled boolean not null default true,
  set_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create index on public.reminder_schedules(client_id);
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id),
  amount_inr numeric(10,2) not null check (amount_inr > 0),
  method text not null check (method in ('cash','upi','card','bank','other')),
  paid_at timestamptz not null default now(), note text,
  recorded_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create table public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles(id) on delete cascade,
  plan_id uuid not null references public.workout_plans(id) on delete cascade,
  started_at timestamptz not null default now(), finished_at timestamptz
);
create unique index one_open_workout_session on public.workout_sessions(client_id) where finished_at is null;
create table public.api_rate_limits (key text not null, window_start timestamptz not null, hits int not null default 1, primary key (key, window_start));

alter table public.reminder_schedules enable row level security;
alter table public.payments enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.api_rate_limits enable row level security;   -- no policies: service role only

-- a client cannot be double-booked either
alter table public.training_sessions add constraint client_no_overlap
  exclude using gist (client_id with =, tstzrange(starts_at, ends_at) with &&) where (status <> 'cancelled');

-- ───────────── Extra policies ─────────────
create policy profiles_admin_update on public.profiles for update using (public.is_admin()) with check (public.is_admin());
create policy cp_admin_update on public.client_profiles for update using (public.is_admin()) with check (public.is_admin());
create policy tp_admin_update on public.trainer_profiles for update using (public.is_admin()) with check (public.is_admin());
-- a trainer may see the basic profile of a client who has requested them, or who is being handed over to them
create policy profiles_request_read on public.profiles for select using (
  exists(select 1 from public.trainer_requests r where r.trainer_id = auth.uid() and r.client_id = profiles.id and r.status = 'pending')
  or exists(select 1 from public.trainer_assignments a where a.trainer_id = auth.uid() and a.client_id = profiles.id and a.status = 'pending_handover'));
create policy cp_request_read on public.client_profiles for select using (
  exists(select 1 from public.trainer_requests r where r.trainer_id = auth.uid() and r.client_id = client_profiles.id and r.status = 'pending'));
create policy ndl_admin_update on public.notification_delivery_logs for update using (public.is_admin()) with check (public.is_admin());
create policy rs_read on public.reminder_schedules for select using (client_id = auth.uid() or public.is_my_client(client_id) or public.is_admin());
create policy rs_write on public.reminder_schedules for all using (public.can_train(client_id) or public.is_admin()) with check (public.can_train(client_id) or public.is_admin());
create policy pay_admin on public.payments for all using (public.is_admin()) with check (public.is_admin());
create policy pay_own on public.payments for select using (client_id = auth.uid());
create policy ws_client on public.workout_sessions for all using (client_id = auth.uid() and public.is_approved()) with check (client_id = auth.uid() and public.is_approved());
create policy ws_read on public.workout_sessions for select using (public.is_my_client(client_id) or public.is_admin());

-- ───────────── Rate limiting (called by Edge Functions with the service role) ─────────────
create function public.hit_rate_limit(p_key text, p_max int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); h int;
begin
  insert into public.api_rate_limits(key, window_start) values (p_key, w)
    on conflict (key, window_start) do update set hits = public.api_rate_limits.hits + 1 returning hits into h;
  delete from public.api_rate_limits where window_start < now() - interval '1 day';
  return h <= p_max;
end $$;

-- ───────────── Workflow helpers ─────────────
create function public.cancel_trainer_request(p_request uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  update public.trainer_requests set status = 'cancelled', responded_at = now() where id = p_request and client_id = auth.uid() and status = 'pending';
  if not found then raise exception 'No pending request to cancel'; end if;
end $$;

create function public.apply_default_reminders(p_client uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.can_train(p_client) or public.is_admin()) then raise exception 'Not allowed'; end if;
  insert into public.reminder_schedules(client_id, kind, local_time, label, set_by)
  select p_client, v.kind, v.t::time, v.label, auth.uid() from (values
    ('water','06:00','Morning water'),('breakfast','07:00','Breakfast'),('gym','08:00','Gym session'),('lunch','12:30','Lunch'),
    ('water','16:00','Afternoon water'),('dinner','19:30','Dinner'),('sleep','22:00','Time to wind down')) as v(kind, t, label)
  where not exists(select 1 from public.reminder_schedules r where r.client_id = p_client and r.kind = v.kind and r.local_time = v.t::time);
end $$;

create function public.request_daily_report(p_client uuid, p_date date) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not (p_client = auth.uid() or public.is_my_client(p_client) or public.is_admin()) then raise exception 'Not allowed'; end if;
  perform public.generate_daily_report(p_client, p_date);
  return (select data from public.daily_reports where client_id = p_client and report_date = p_date);
end $$;

create function public.my_handovers() returns table(new_assignment_id uuid, client_id uuid, client_name text, from_trainer uuid, from_name text, to_trainer uuid, to_name text,
  direction text, report_submitted_at timestamptz, acknowledged_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  select n.id, n.client_id, c.full_name, o.trainer_id, fo.full_name, n.trainer_id, tn.full_name,
         case when o.trainer_id = auth.uid() then 'outgoing' when n.trainer_id = auth.uid() then 'incoming' else 'admin' end,
         h.submitted_at, h.acknowledged_at, n.status
  from public.trainer_assignments n
  join public.trainer_assignments o on o.id = n.previous_assignment_id
  join public.profiles c on c.id = n.client_id join public.profiles fo on fo.id = o.trainer_id join public.profiles tn on tn.id = n.trainer_id
  left join public.trainer_handover_reports h on h.new_assignment_id = n.id
  where o.trainer_id = auth.uid() or n.trainer_id = auth.uid() or public.is_admin()
  order by n.created_at desc $$;

-- ───────────── Admin analytics ─────────────
create function public.admin_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := public.gym_today();
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  return jsonb_build_object(
    'clients_total', (select count(*) from public.user_roles r join public.profiles p on p.id = r.user_id where r.role = 'client' and p.approval_status = 'approved'),
    'clients_active', (select count(distinct m.client_id) from public.client_memberships m join public.profiles p on p.id = m.client_id where p.approval_status = 'approved' and m.ends_on >= d and m.starts_on <= d and m.status = 'active'),
    'pending_clients', (select count(*) from public.profiles where requested_role = 'client' and approval_status = 'pending'),
    'trainers_total', (select count(*) from public.user_roles r join public.profiles p on p.id = r.user_id where r.role = 'trainer' and p.approval_status = 'approved'),
    'trainers_active', (select count(distinct trainer_id) from public.trainer_assignments where status in ('active','transferring')),
    'pending_trainers', (select count(*) from public.profiles where requested_role = 'trainer' and approval_status = 'pending'),
    'checkins_today', (select count(*) from public.attendance_records where gym_date = d),
    'checkouts_today', (select count(*) from public.attendance_records where gym_date = d and check_out_at is not null),
    'present_now', (select count(*) from public.attendance_records where check_out_at is null and gym_date = d),
    'expired_memberships', (select count(*) from (select client_id, max(ends_on) e from public.client_memberships group by client_id) x where x.e < d));
end $$;

create function public.admin_trainer_performance() returns table(trainer_id uuid, name text, clients int, sessions_completed int, checkins_30d int, workouts_assigned_30d int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  return query
  select p.id, p.full_name,
    (select count(*)::int from public.trainer_assignments a where a.trainer_id = p.id and a.status in ('active','transferring')),
    (select count(*)::int from public.training_sessions s where s.trainer_id = p.id and s.status = 'completed' and s.starts_at > now() - interval '30 days'),
    (select count(*)::int from public.attendance_records r where r.trainer_id = p.id and r.gym_date > public.gym_today() - 30),
    (select count(*)::int from public.workout_plans w where w.trainer_id = p.id and w.created_at > now() - interval '30 days')
  from public.profiles p join public.user_roles ur on ur.user_id = p.id and ur.role = 'trainer' where p.approval_status = 'approved' order by p.full_name;
end $$;

-- ───────────── Notifications: events and delivery queue ─────────────
create function public.notify_admins_registration() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications(user_id, type, title, body, payload)
  select ur.user_id, 'registration_' || new.requested_role, 'New ' || new.requested_role || ' registration', new.full_name, jsonb_build_object('user_id', new.id)
  from public.user_roles ur join public.profiles p on p.id = ur.user_id where ur.role = 'admin' and p.approval_status = 'approved';
  return new;
end $$;
create trigger on_profile_created after insert on public.profiles for each row execute function public.notify_admins_registration();

create function public.notify_change() returns trigger language plpgsql security definer set search_path = public as $$
declare ty text;
begin
  ty := case tg_table_name when 'workout_plans' then 'workout' when 'meal_plans' then 'diet' when 'training_sessions' then 'session' else 'membership' end
        || case tg_op when 'INSERT' then '_assigned' else '_updated' end;
  insert into public.notifications(user_id, type, title, payload) values (new.client_id, ty, initcap(replace(ty, '_', ' ')), jsonb_build_object('id', new.id));
  return new;
end $$;
create trigger notify_workout after insert or update on public.workout_plans for each row execute function public.notify_change();
create trigger notify_meal after insert or update on public.meal_plans for each row execute function public.notify_change();
create trigger notify_session after insert or update on public.training_sessions for each row execute function public.notify_change();
create trigger notify_membership after insert on public.client_memberships for each row execute function public.notify_change();

create function public.enqueue_deliveries() returns trigger language plpgsql security definer set search_path = public as $$
declare pref public.notification_preferences; ph text;
begin
  select * into pref from public.notification_preferences where user_id = new.user_id;
  select phone into ph from public.profiles where id = new.user_id;
  if new.type like 'reminder\_%' and coalesce(pref.reminders ->> new.type, 'true') = 'false' then return new; end if;
  if coalesce(pref.email, true) then insert into public.notification_delivery_logs(notification_id, channel) values (new.id, 'email'); end if;
  if coalesce(pref.whatsapp, false) and ph is not null then insert into public.notification_delivery_logs(notification_id, channel) values (new.id, 'whatsapp'); end if;
  return new;
end $$;
create trigger enqueue_after_notification after insert on public.notifications for each row execute function public.enqueue_deliveries();

-- ───────────── Scheduled jobs (run from pg_cron, see README) ─────────────
-- Reminders fire once per local day per schedule (dedupe key), in each client's own timezone.
create function public.run_due_reminders() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; r record; local_now timestamp; ins int;
begin
  for r in select s.*, p.timezone from public.reminder_schedules s join public.profiles p on p.id = s.client_id where s.enabled and p.approval_status = 'approved' loop
    local_now := now() at time zone r.timezone;
    if local_now::time >= r.local_time and local_now::time < r.local_time + interval '10 minutes' then
      insert into public.notifications(user_id, type, title, dedupe_key)
        values (r.client_id, 'reminder_' || r.kind, coalesce(r.label, initcap(r.kind) || ' reminder'), r.kind || ':' || r.local_time || ':' || local_now::date)
        on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
      get diagnostics ins = row_count; n := n + ins;
    end if;
  end loop;
  return n;
end $$;

create function public.run_daily_jobs() returns void language plpgsql security definer set search_path = public as $$
declare r record; local_now timestamp;
begin
  update public.client_memberships set status = 'expired' where status = 'active' and ends_on < public.gym_today();
  insert into public.notifications(user_id, type, title, body, dedupe_key)
    select m.client_id, 'membership_expiring', 'Your membership ends soon', 'Ends on ' || m.ends_on, 'exp3:' || m.id
    from public.client_memberships m where m.status = 'active' and m.ends_on = public.gym_today() + 3 on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  insert into public.notifications(user_id, type, title, body, dedupe_key)
    select m.client_id, 'membership_expired', 'Your membership has expired', 'Ended on ' || m.ends_on, 'exp0:' || m.id
    from public.client_memberships m where m.status = 'expired' and m.ends_on = public.gym_today() - 1 on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  for r in select ur.user_id, p.timezone from public.user_roles ur join public.profiles p on p.id = ur.user_id where ur.role = 'client' and p.approval_status = 'approved' loop
    local_now := now() at time zone r.timezone;
    if local_now::time >= time '22:30' then
      perform public.generate_daily_report(r.user_id, local_now::date);
      insert into public.notifications(user_id, type, title, body, dedupe_key)
        values (r.user_id, 'daily_report', 'Your daily progress report is ready', 'Open Daily reports to view or download it.', 'daily:' || local_now::date)
        on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end loop;
end $$;

-- ───────────── Storage buckets and policies ─────────────
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', false, 2097152, array['image/jpeg','image/png','image/webp']),
  ('exercise-media', 'exercise-media', false, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/webm']),
  ('food-images', 'food-images', false, 2097152, array['image/jpeg','image/png','image/webp']),
  ('handover-files', 'handover-files', false, 10485760, array['application/pdf','image/jpeg','image/png']),
  ('reports', 'reports', false, 10485760, array['application/pdf','text/csv'])
on conflict (id) do nothing;

create function public.folder_uuid(p_name text) returns uuid language sql immutable as $$
  select case when (storage.foldername(p_name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then ((storage.foldername(p_name))[1])::uuid end $$;
create function public.handover_folder_ok(p_name text, p_write boolean) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists(select 1 from public.trainer_assignments n join public.trainer_assignments o on o.id = n.previous_assignment_id
    where n.id = public.folder_uuid(p_name) and (o.trainer_id = auth.uid() or (not p_write and n.trainer_id = auth.uid()))) $$;

create policy st_avatar_read on storage.objects for select using (bucket_id = 'avatars' and (public.folder_uuid(name) = auth.uid() or public.is_admin() or public.is_my_client(public.folder_uuid(name))));
create policy st_avatar_write on storage.objects for insert with check (bucket_id = 'avatars' and public.folder_uuid(name) = auth.uid());
create policy st_avatar_update on storage.objects for update using (bucket_id = 'avatars' and public.folder_uuid(name) = auth.uid());
create policy st_avatar_delete on storage.objects for delete using (bucket_id = 'avatars' and public.folder_uuid(name) = auth.uid());
create policy st_media_read on storage.objects for select using (bucket_id in ('exercise-media','food-images') and public.is_approved());
create policy st_exercise_write on storage.objects for insert with check (bucket_id = 'exercise-media' and public.is_admin());
create policy st_exercise_update on storage.objects for update using (bucket_id = 'exercise-media' and public.is_admin());
create policy st_exercise_delete on storage.objects for delete using (bucket_id = 'exercise-media' and public.is_admin());
create policy st_food_write on storage.objects for insert with check (bucket_id = 'food-images' and (public.is_admin() or public.my_role() = 'trainer'));
create policy st_food_delete on storage.objects for delete using (bucket_id = 'food-images' and public.is_admin());
create policy st_handover_read on storage.objects for select using (bucket_id = 'handover-files' and public.handover_folder_ok(name, false));
create policy st_handover_write on storage.objects for insert with check (bucket_id = 'handover-files' and public.handover_folder_ok(name, true));
create policy st_reports_read on storage.objects for select using (bucket_id = 'reports' and (public.folder_uuid(name) = auth.uid() or public.is_admin() or public.is_my_client(public.folder_uuid(name))));
create policy st_reports_write on storage.objects for insert with check (bucket_id = 'reports' and (public.folder_uuid(name) = auth.uid() or public.is_admin() or public.is_my_client(public.folder_uuid(name))));

-- ───────────── Realtime ─────────────
alter publication supabase_realtime add table public.attendance_records, public.notifications;

-- ───────────── Function privileges for part 2 ─────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.gym_today() to anon, authenticated;
grant execute on function public.is_approved(), public.my_role(), public.is_admin(), public.is_my_client(uuid), public.can_train(uuid), public.folder_uuid(text) to anon, authenticated;
grant execute on function public.review_account(uuid, public.approval_status, text), public.request_trainer(uuid), public.respond_trainer_request(uuid, boolean),
  public.submit_handover(uuid, jsonb), public.acknowledge_handover(uuid), public.admin_override_handover(uuid, text), public.admin_assign_trainer(uuid, uuid, text),
  public.issue_qr_token(), public.correct_attendance(uuid, timestamptz, timestamptz, text), public.cancel_trainer_request(uuid), public.apply_default_reminders(uuid),
  public.request_daily_report(uuid, date), public.my_handovers(), public.admin_overview(), public.admin_trainer_performance(), public.handover_folder_ok(text, boolean) to authenticated;
grant execute on function public.scan_attendance(uuid, uuid, uuid), public.generate_daily_report(uuid, date), public.hit_rate_limit(text, int, int), public.run_due_reminders(), public.run_daily_jobs() to service_role;
