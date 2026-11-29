-- 0009: Tighten permissions and timestamp monotonicity
-- 1. attendance_records is mutated solely through SECURITY DEFINER RPCs (scan_attendance / admin_correct_attendance).
--    Explicitly revoke direct write operations from authenticated and anon.
revoke insert, update, delete on public.attendance_records from authenticated, anon;

-- 2. platform_users is mutated solely through SECURITY DEFINER RPCs (hq_set_platform_user / hq_grant_platform_role) or bootstrap scripts.
--    Explicitly revoke direct write operations from authenticated and anon.
revoke insert, update, delete on public.platform_users from authenticated, anon;

-- 3. audit_logs created_at uses clock_timestamp() so sequential inserts within the same transaction receive monotonic timestamps.
alter table public.audit_logs alter column created_at set default clock_timestamp();

-- 4. Library items (categories, exercises, food) visible to their gym members as well as platform staff.
drop policy if exists exc_read on public.exercise_categories;
create policy exc_read on public.exercise_categories for select using ((gym_id = public.my_gym() and public.is_approved()) or public.is_platform());

drop policy if exists ex_read on public.exercises;
create policy ex_read on public.exercises for select using ((gym_id = public.my_gym() and public.is_approved()) or public.is_platform());

drop policy if exists food_read on public.food_items;
create policy food_read on public.food_items for select using ((gym_id = public.my_gym() and public.is_approved()) or public.is_platform());

-- 5. Grant Supabase auth daemon (supabase_auth_admin) access to user management trigger routines.
grant usage on schema public to supabase_auth_admin;
grant execute on function public.handle_new_user() to supabase_auth_admin;
grant execute on function public.sync_profile_email() to supabase_auth_admin;

