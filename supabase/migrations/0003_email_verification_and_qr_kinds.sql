-- FORGE FITNESS part 3 (incremental on 0001 + 0002):
--   * email + verification status on profiles (admins can only approve verified emails)
--   * separate CHECK-IN and CHECK-OUT QR codes, stale-session handling, code regeneration
-- Safe to run once on a database that already has 0001 and 0002.

-- ───────────── Email verification mirrored onto profiles ─────────────
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists email_verified boolean not null default false;
update public.profiles p set email = u.email, email_verified = (u.email_confirmed_at is not null) from auth.users u where u.id = p.id;

create or replace function public.sync_profile_email() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set email = new.email, email_verified = (new.email_confirmed_at is not null) where id = new.id;
  return new;
end $$;
drop trigger if exists on_auth_user_email on auth.users;
create trigger on_auth_user_email after update of email, email_confirmed_at on auth.users for each row execute function public.sync_profile_email();

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'); rr public.app_role;
begin
  rr := case when m->>'requested_role' = 'trainer' then 'trainer'::public.app_role else 'client'::public.app_role end;
  insert into public.profiles(id, full_name, phone, requested_role, email, email_verified)
    values (new.id, coalesce(nullif(trim(m->>'full_name'), ''), 'New user'), nullif(m->>'phone', ''), rr, new.email, new.email_confirmed_at is not null);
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

create or replace function public.guard_profile_update() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() and (
       new.id <> old.id or new.approval_status is distinct from old.approval_status
       or new.rejection_reason is distinct from old.rejection_reason or new.requested_role is distinct from old.requested_role
       or new.email is distinct from old.email or new.email_verified is distinct from old.email_verified)
  then raise exception 'Not allowed to change approval, role, or email verification'; end if;
  return new;
end $$;

create or replace function public.review_account(p_user uuid, p_status public.approval_status, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare rr public.app_role;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if p_status = 'pending' then raise exception 'Invalid target status'; end if;
  if p_status = 'rejected' and coalesce(trim(p_reason), '') = '' then raise exception 'Rejection reason required'; end if;
  if p_status = 'approved' and not coalesce((select email_verified from public.profiles where id = p_user), false) then
    raise exception 'The email address has not been verified yet'; end if;
  update public.profiles set approval_status = p_status, rejection_reason = case when p_status = 'rejected' then p_reason end where id = p_user
    returning requested_role into rr;
  if not found then raise exception 'User not found'; end if;
  if p_status = 'approved' then
    insert into public.user_roles(user_id, role) values (p_user, rr) on conflict (user_id) do nothing;
  end if;
  perform public._audit('review_account', 'profiles', p_user, jsonb_build_object('status', p_status, 'reason', p_reason));
  perform public._notify(p_user, 'account_' || p_status, 'Your account is ' || p_status, p_reason);
end $$;

-- ───────────── QR codes: one for check-in, one for check-out, per trainer per day ─────────────
alter table public.qr_attendance_tokens add column if not exists kind text not null default 'in' check (kind in ('in','out'));
alter table public.qr_attendance_tokens drop constraint if exists qr_attendance_tokens_trainer_id_gym_date_key;
create unique index if not exists qr_one_per_kind on public.qr_attendance_tokens(trainer_id, gym_date, kind);
create policy qr_admin_delete on public.qr_attendance_tokens for delete using (public.is_admin());

-- A forgotten check-out must not block tomorrow's check-in: such rows are flagged `missed` and stay visible to admins.
alter table public.attendance_records add column if not exists missed boolean not null default false;
drop index if exists public.one_open_session;
create unique index one_open_session on public.attendance_records(client_id) where check_out_at is null and not missed;

drop function if exists public.issue_qr_token();
create function public.issue_qr_token(p_kind text default 'in') returns setof public.qr_attendance_tokens language plpgsql security definer set search_path = public as $$
declare d date := public.gym_today();
begin
  if public.my_role() <> 'trainer' then raise exception 'Trainers only'; end if;
  if p_kind not in ('in','out') then raise exception 'Invalid code type'; end if;
  insert into public.qr_attendance_tokens(trainer_id, gym_date, kind, expires_at)
    values (auth.uid(), d, p_kind, ((d + 1)::timestamp at time zone 'Asia/Kolkata')) on conflict (trainer_id, gym_date, kind) do nothing;
  return query select * from public.qr_attendance_tokens where trainer_id = auth.uid() and gym_date = d and kind = p_kind;
end $$;

-- Invalidates today's code of that type (for example if a photo of it leaked) and issues a fresh one.
create function public.rotate_qr_token(p_kind text) returns setof public.qr_attendance_tokens language plpgsql security definer set search_path = public as $$
declare d date := public.gym_today();
begin
  if public.my_role() <> 'trainer' then raise exception 'Trainers only'; end if;
  if p_kind not in ('in','out') then raise exception 'Invalid code type'; end if;
  delete from public.qr_attendance_tokens where trainer_id = auth.uid() and gym_date = d and kind = p_kind;
  perform public._audit('rotate_qr', 'qr_attendance_tokens', auth.uid(), jsonb_build_object('kind', p_kind));
  insert into public.qr_attendance_tokens(trainer_id, gym_date, kind, expires_at) values (auth.uid(), d, p_kind, ((d + 1)::timestamp at time zone 'Asia/Kolkata'));
  return query select * from public.qr_attendance_tokens where trainer_id = auth.uid() and gym_date = d and kind = p_kind;
end $$;

-- Service-role only (called by the scan-attendance Edge Function after it verifies the signature and the user).
-- The action is decided by the TYPE of code scanned, so a check-in code can never check someone out and vice versa.
create or replace function public.scan_attendance(p_client uuid, p_trainer uuid, p_jti uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tok public.qr_attendance_tokens; o public.attendance_records;
begin
  select * into tok from public.qr_attendance_tokens where jti = p_jti and trainer_id = p_trainer;
  if not found or tok.expires_at <= now() or tok.gym_date <> public.gym_today() then raise exception 'invalid_or_expired_qr'; end if;
  if not exists(select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
                where r.user_id = p_client and r.role = 'client' and p.approval_status = 'approved') then raise exception 'client_not_approved'; end if;
  if not exists(select 1 from public.trainer_assignments where client_id = p_client and trainer_id = p_trainer and status = 'active') then raise exception 'wrong_trainer'; end if;

  update public.attendance_records set missed = true where client_id = p_client and check_out_at is null and not missed and gym_date < public.gym_today();
  select * into o from public.attendance_records where client_id = p_client and check_out_at is null and not missed for update;

  if tok.kind = 'in' then
    if found then raise exception 'already_checked_in'; end if;
    insert into public.attendance_records(client_id, trainer_id, gym_date) values (p_client, p_trainer, public.gym_today());
    return jsonb_build_object('action', 'check_in', 'at', now());
  end if;

  if not found then raise exception 'not_checked_in'; end if;
  if o.trainer_id <> p_trainer then raise exception 'wrong_trainer'; end if;
  if now() - o.check_in_at < interval '1 minute' then raise exception 'too_soon'; end if;
  update public.attendance_records set check_out_at = now() where id = o.id;
  return jsonb_build_object('action', 'check_out', 'at', now(), 'minutes', round(extract(epoch from (now() - o.check_in_at)) / 60));
end $$;

revoke execute on function public.issue_qr_token(text), public.rotate_qr_token(text) from public, anon;
grant execute on function public.issue_qr_token(text), public.rotate_qr_token(text) to authenticated;
revoke execute on function public.sync_profile_email() from public, anon, authenticated;
