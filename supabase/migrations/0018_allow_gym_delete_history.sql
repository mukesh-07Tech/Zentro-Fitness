-- Allow hq_delete_gym (transaction-local app.deleting_gym = 'true') to clean up subscription_history
-- while keeping subscription_history strictly append-only for all normal operations.

create or replace function public.block_history_edit()
returns trigger language plpgsql as $$
begin
  if TG_OP = 'DELETE' and current_setting('app.deleting_gym', true) = 'true' then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name;
end $$;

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

  -- Authorize transaction-local cleanup of append-only subscription_history
  perform set_config('app.deleting_gym', 'true', true);

  -- Safe cascade delete of all tenant data in strict reverse-dependency order:
  delete from public.support_ticket_messages
    where gym_id = p_gym
       or ticket_id in (select id from public.support_tickets where gym_id = p_gym);
  delete from public.support_tickets where gym_id = p_gym;
  delete from public.notification_delivery_logs where gym_id = p_gym;

  -- SaaS billing & subscriptions (child -> parent order)
  delete from public.saas_refunds where gym_id = p_gym;
  delete from public.billing_adjustments where gym_id = p_gym;
  delete from public.saas_payments where gym_id = p_gym;
  delete from public.saas_invoices where gym_id = p_gym;
  delete from public.subscription_history where gym_id = p_gym;
  delete from public.subscription_requests where gym_id = p_gym;
  delete from public.subscriptions where gym_id = p_gym;

  -- Entitlements, usage, invites
  delete from public.gym_addons where gym_id = p_gym;
  delete from public.gym_feature_overrides where gym_id = p_gym;
  delete from public.gym_limit_overrides where gym_id = p_gym;
  delete from public.gym_usage where gym_id = p_gym;
  delete from public.usage_events where gym_id = p_gym;
  delete from public.gym_entitlement_version where gym_id = p_gym;
  delete from public.gym_invites where gym_id = p_gym;

  -- Operations, attendance, schedule, payments
  delete from public.payments where gym_id = p_gym;
  delete from public.attendance_records where gym_id = p_gym;
  delete from public.qr_attendance_tokens where gym_id = p_gym;
  delete from public.daily_reports where gym_id = p_gym;
  delete from public.reminder_schedules where gym_id = p_gym;
  delete from public.training_sessions where gym_id = p_gym;
  delete from public.gym_events where gym_id = p_gym;
  delete from public.trainer_notes where gym_id = p_gym;

  -- Client tracking & nutrition (meal_plans before food_items)
  delete from public.step_logs where gym_id = p_gym;
  delete from public.body_measurements where gym_id = p_gym;
  delete from public.weight_logs where gym_id = p_gym;
  delete from public.sleep_logs where gym_id = p_gym;
  delete from public.water_logs where gym_id = p_gym;
  delete from public.water_targets where gym_id = p_gym;
  delete from public.meal_logs where gym_id = p_gym;
  delete from public.meal_plans where gym_id = p_gym;
  delete from public.food_items where gym_id = p_gym;

  -- Workouts & exercises (workout_plans before exercises before exercise_categories)
  delete from public.workout_completions where gym_id = p_gym;
  delete from public.workout_plans where gym_id = p_gym;
  delete from public.workout_sessions where gym_id = p_gym;
  delete from public.exercises where gym_id = p_gym;
  delete from public.exercise_categories where gym_id = p_gym;

  -- Trainer relationships (handover_reports before assignments; clear self-FK first)
  delete from public.trainer_handover_reports where gym_id = p_gym;
  update public.trainer_assignments set previous_assignment_id = null where gym_id = p_gym;
  delete from public.trainer_assignments where gym_id = p_gym;
  delete from public.trainer_requests where gym_id = p_gym;

  -- Memberships & member/trainer profiles (client_memberships & client_profiles before membership_plans)
  delete from public.client_memberships where gym_id = p_gym;
  delete from public.client_medical where gym_id = p_gym;
  delete from public.client_profiles where gym_id = p_gym;
  delete from public.trainer_profiles where gym_id = p_gym;
  delete from public.membership_plans where gym_id = p_gym;

  -- Applications, roles, enquiries, audit logs
  delete from public.gym_applications where gym_id = p_gym or (users_count > 0 and applicant_id = any(uids));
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

grant execute on function public.hq_delete_gym(uuid) to authenticated;
