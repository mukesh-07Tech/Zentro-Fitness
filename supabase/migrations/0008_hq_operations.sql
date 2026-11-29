-- FORGE FITNESS 0008: FORGE HQ operations (platform layer, part 3 of 3). Requires 0006 and 0007.
-- Every state change is a SECURITY DEFINER function that (1) checks the caller's platform permission or gym role, (2) writes history and an audit entry.
-- STATUS: written but NOT executed (no Postgres was available when authored).

alter table public.saas_invoices add column billing_cycle text, add column plan_id uuid references public.plans(id);

-- ───────────── Internal helpers (not granted to any client role) ─────────────
create function public._need(p_area text, p_write boolean default true) returns void language plpgsql stable security definer set search_path = public as $$
begin if not public.platform_can(p_area, p_write) then raise exception 'Not allowed' using errcode = '42501'; end if; end $$;

create function public._setting(p_key text) returns jsonb language sql stable security definer set search_path = public as $$
  select value from public.platform_settings where key = p_key $$;

create function public._hist(p_gym uuid, p_sub uuid, p_event text, p_from_plan uuid, p_to_plan uuid, p_from_status text, p_to_status text, p_details jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  insert into public.subscription_history(gym_id, subscription_id, event, from_plan_id, to_plan_id, from_status, to_status, details, actor_id)
  values (p_gym, p_sub, p_event, p_from_plan, p_to_plan, p_from_status, p_to_status, coalesce(p_details, '{}'), auth.uid()) $$;

create function public._notify_gym_admins(p_gym uuid, p_type text, p_title text, p_body text default null, p_key text default null) returns void
language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, type, title, body, dedupe_key)
  select ur.user_id, p_type, p_title, p_body, case when p_key is null then null else p_key || ':' || ur.user_id end
  from public.user_roles ur where ur.gym_id = p_gym and ur.role = 'admin'
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing $$;
create function public._notify_platform(p_type text, p_title text, p_body text, p_roles text[] default '{owner,support}') returns void
language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, type, title, body)
  select u.user_id, p_type, p_title, p_body from public.platform_users u where u.is_active and u.role = any(p_roles) $$;

-- Provisioning flag: lets the onboarding functions attach a gym-less account to a gym. Transaction-local.
create function public._prov_on() returns void language sql as $$ select set_config('forge.provisioning', 'on', true) $$;
create or replace function public.guard_profile_update() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_platform() and coalesce(current_setting('forge.provisioning', true), '') <> 'on' then
    if new.gym_id is distinct from old.gym_id then raise exception 'Not allowed to change the gym of an account'; end if;
    if not public.admin_in(old.gym_id) and (
         new.id <> old.id or new.approval_status is distinct from old.approval_status
         or new.rejection_reason is distinct from old.rejection_reason or new.requested_role is distinct from old.requested_role
         or new.email is distinct from old.email or new.email_verified is distinct from old.email_verified)
    then raise exception 'Not allowed to change approval, role, or email verification'; end if;
  end if;
  return new;
end $$;
-- The first admin of a gym is always allowed (a gym may start before its subscription is paid); every further admin counts against the plan.
create or replace function public.enforce_role_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'admin' and not exists(select 1 from public.user_roles where gym_id = new.gym_id and role = 'admin') then return new; end if;
  perform public.check_limit(new.gym_id, case new.role when 'client' then 'clients' when 'trainer' then 'trainers' else 'admins' end, 1);
  return new;
end $$;

-- ───────────── Pricing and invoicing ─────────────
create function public._plan_price(pl public.plans, cyc text) returns numeric language sql stable as $$
  select round((case cyc
    when 'annual' then case when pl.promo_annual_price is not null and (pl.promo_starts_on is null or pl.promo_starts_on <= current_date) and (pl.promo_ends_on is null or pl.promo_ends_on >= current_date)
                            then pl.promo_annual_price else pl.annual_price end
    when 'custom' then pl.monthly_price * coalesce(pl.custom_billing_months, 1)
    else case when pl.promo_monthly_price is not null and (pl.promo_starts_on is null or pl.promo_starts_on <= current_date) and (pl.promo_ends_on is null or pl.promo_ends_on >= current_date)
              then pl.promo_monthly_price else pl.monthly_price end end) * (1 - pl.discount_pct / 100), 2) $$;
create function public._period_end(p_start timestamptz, cyc text, pl public.plans) returns timestamptz language sql stable as $$
  select p_start + case cyc when 'annual' then interval '1 year' when 'custom' then make_interval(months => coalesce(pl.custom_billing_months, 1)) else interval '1 month' end $$;

-- Creates an invoice from [{description, amount}] lines: gym-level discount, then unapplied credits, then tax. A zero total is paid immediately.
create function public._make_invoice(p_gym uuid, p_sub uuid, p_kind text, p_lines jsonb, p_ps date, p_pe date, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; pl public.plans; inv uuid; gross numeric; pct numeric := 0; disc numeric; taxable numeric; credit numeric := 0; use_amt numeric; rate numeric; tx numeric; adj record; cyc text; due int;
begin
  select * into s from public.subscriptions where id = p_sub;
  if found then select * into pl from public.plans where id = s.plan_id; pct := s.discount_pct; cyc := s.billing_cycle; end if;
  select coalesce(sum((l ->> 'amount')::numeric), 0) into gross from jsonb_array_elements(p_lines) l;
  disc := round(gross * coalesce(pct, 0) / 100, 2);
  taxable := gross - disc;
  rate := coalesce(pl.tax_rate_pct, (public._setting('tax_rate_pct') #>> '{}')::numeric, 0);
  due := coalesce((public._setting('past_due_days') #>> '{}')::int, 0);
  insert into public.saas_invoices(gym_id, subscription_id, kind, period_start, period_end, currency, subtotal, discount, tax, total, status, due_on, lines, notes, created_by, billing_cycle, plan_id)
    values (p_gym, p_sub, p_kind, p_ps, p_pe, coalesce(pl.currency, 'INR'), gross, disc, 0, 0, 'open', current_date + due, p_lines, p_notes, auth.uid(), cyc, pl.id) returning id into inv;
  for adj in select * from public.billing_adjustments where gym_id = p_gym and amount < 0 and applied_invoice_id is null order by created_at for update loop
    exit when taxable - credit <= 0;
    use_amt := least(-adj.amount, taxable - credit);
    if use_amt = -adj.amount then update public.billing_adjustments set applied_invoice_id = inv where id = adj.id;
    else
      update public.billing_adjustments set amount = adj.amount + use_amt where id = adj.id;
      insert into public.billing_adjustments(gym_id, subscription_id, invoice_id, kind, amount, reason, applied_invoice_id, created_by)
        values (p_gym, p_sub, adj.invoice_id, adj.kind, -use_amt, 'Applied part of credit', inv, auth.uid());
    end if;
    credit := credit + use_amt;
  end loop;
  tx := round((taxable - credit) * rate / 100, 2);
  update public.saas_invoices set tax = tx, total = taxable - credit + tx, discount = disc + credit where id = inv;
  if taxable - credit + tx = 0 then perform public._apply_paid_invoice(inv); end if;
  return inv;
end $$;

create function public._renewal_invoice(p_sub uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; pl public.plans; cyc text; ps timestamptz; pe timestamptz; lines jsonb := '[]'; amt numeric; a record; first_one boolean;
begin
  select * into s from public.subscriptions where id = p_sub;
  select * into pl from public.plans where id = case when s.pending_plan_id is not null and s.pending_change_at <= coalesce(s.current_period_end, now()) then s.pending_plan_id else s.plan_id end;
  cyc := case when s.pending_cycle is not null and s.pending_change_at <= coalesce(s.current_period_end, now()) then s.pending_cycle else s.billing_cycle end;
  ps := case when s.current_period_end is null or s.current_period_end < now() then now() else s.current_period_end end;
  pe := public._period_end(ps, cyc, pl);
  amt := public._plan_price(pl, cyc);
  lines := lines || jsonb_build_array(jsonb_build_object('description', pl.name || ' plan (' || cyc || ')', 'amount', amt));
  first_one := not exists(select 1 from public.saas_invoices where subscription_id = s.id and kind = 'subscription' and status = 'paid');
  if first_one and pl.setup_fee > 0 then lines := lines || jsonb_build_array(jsonb_build_object('description', 'Setup fee', 'amount', pl.setup_fee)); end if;
  for a in select ga.*, ad.name from public.gym_addons ga join public.addons ad on ad.id = ga.addon_id
           where ga.gym_id = s.gym_id and ga.status = 'active' and (ga.expires_at is null or ga.expires_at > ps) and ga.price > 0 loop
    lines := lines || jsonb_build_array(jsonb_build_object('description', 'Add-on: ' || a.name, 'amount', a.price));
  end loop;
  return public._make_invoice(s.gym_id, s.id, 'subscription', lines, ps::date, pe::date);
end $$;

-- A paid subscription invoice extends the "paid through" date and restores access. Early payment extends from the current end, never loses time.
create function public._apply_paid_invoice(p_inv uuid) returns void language plpgsql security definer set search_path = public as $$
declare i public.saas_invoices; s public.subscriptions; pl public.plans; base timestamptz; was text;
begin
  select * into i from public.saas_invoices where id = p_inv for update;
  if not found or i.status = 'paid' then return; end if;
  update public.saas_invoices set status = 'paid', paid_at = now() where id = p_inv;
  if i.kind = 'subscription' and i.subscription_id is not null then
    select * into s from public.subscriptions where id = i.subscription_id for update;
    select * into pl from public.plans where id = s.plan_id;
    was := s.status;
    if s.status in ('trial','pending_payment','payment_failed','past_due','grace_period','expired','active') then
      base := case when s.current_period_end is null or s.current_period_end < now() then now() else s.current_period_end end;
      update public.subscriptions set status = 'active', current_period_start = case when s.current_period_end is null or s.current_period_end < now() then now() else s.current_period_start end,
        current_period_end = public._period_end(base, s.billing_cycle, pl), grace_ends_at = null, last_failed_at = null where id = s.id;
      perform public._hist(s.gym_id, s.id, case when was = 'trial' or (exists(select 1 from public.subscription_history h where h.subscription_id = s.id and h.event = 'trial_started')
          and not exists(select 1 from public.subscription_history h where h.subscription_id = s.id and h.event in ('payment_applied','trial_converted'))) then 'trial_converted' else 'payment_applied' end, s.plan_id, s.plan_id, was, 'active', jsonb_build_object('invoice', i.number, 'total', i.total));
    end if;
    perform public._notify_gym_admins(s.gym_id, 'billing_paid', 'Payment received', 'Invoice ' || i.number || ' is paid. Thank you.');
  end if;
end $$;

-- ───────────── Gym provisioning and onboarding ─────────────
create function public._slug(p_name text) returns text language plpgsql security definer set search_path = public as $$
declare base text := trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g')); cand text; n int := 1;
begin
  if char_length(base) < 3 then base := 'gym-' || base; end if;
  base := trim(both '-' from left(base, 40)); cand := base;
  while exists(select 1 from public.gyms where slug = cand) loop n := n + 1; cand := left(base, 36) || '-' || n; end loop;
  return cand;
end $$;

create function public._copy_library(p_from uuid, p_to uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.exercise_categories(gym_id, name) select p_to, name from public.exercise_categories where gym_id = p_from on conflict do nothing;
  insert into public.exercises(gym_id, category_id, name, muscle_group, difficulty, equipment, instructions, image_path, video_path, is_active)
    select p_to, (select c2.id from public.exercise_categories c2 where c2.gym_id = p_to and lower(c2.name) = lower(c1.name)), e.name, e.muscle_group, e.difficulty, e.equipment, e.instructions, e.image_path, e.video_path, e.is_active
    from public.exercises e left join public.exercise_categories c1 on c1.id = e.category_id where e.gym_id = p_from;
  insert into public.food_items(gym_id, name, category, kcal_per_100g, protein_g, carbs_g, fat_g, fibre_g, grams_per_serving, density_g_per_ml, image_path, is_verified)
    select p_to, name, category, kcal_per_100g, protein_g, carbs_g, fat_g, fibre_g, grams_per_serving, density_g_per_ml, image_path, true from public.food_items where gym_id = p_from and is_verified;
end $$;

create function public._create_gym(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  insert into public.gyms(name, slug, status, legal_name, owner_name, owner_email, owner_phone, address, city, state, country, postal_code, gst_number, website, approved_at, created_by)
  values (trim(p ->> 'name'), public._slug(coalesce(nullif(p ->> 'slug', ''), p ->> 'name')), 'active', p ->> 'legal_name', p ->> 'owner_name', p ->> 'owner_email', p ->> 'owner_phone',
          p ->> 'address', p ->> 'city', p ->> 'state', coalesce(nullif(p ->> 'country', ''), 'India'), p ->> 'postal_code', p ->> 'gst_number', p ->> 'website', now(), auth.uid())
  returning id into g;
  insert into public.exercise_categories(gym_id, name) values (g, 'Strength'), (g, 'Cardio'), (g, 'Mobility'), (g, 'Functional'), (g, 'HIIT');
  insert into public.gym_entitlement_version(gym_id) values (g) on conflict do nothing;
  return g;
end $$;

-- mode: trial | active (complimentary, optionally invoiced) | pending_payment
create function public._start_subscription(p_gym uuid, p_plan uuid, p_cycle text, p_mode text, p_trial_days int, p_invoice boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare pl public.plans; sid uuid; st text; te timestamptz; ps timestamptz; pe timestamptz; days int;
begin
  select * into pl from public.plans where id = p_plan;
  if not found or pl.status = 'archived' then raise exception 'Plan not available'; end if;
  days := coalesce(p_trial_days, nullif(pl.trial_days, 0), (public._setting('default_trial_days') #>> '{}')::int, 14);
  if p_mode = 'trial' then st := 'trial'; te := now() + make_interval(days => days);
  elsif p_mode = 'active' then st := 'active'; ps := now(); pe := public._period_end(now(), p_cycle, pl);
  else st := 'pending_payment'; end if;
  insert into public.subscriptions(gym_id, plan_id, status, billing_cycle, trial_ends_at, current_period_start, current_period_end, auto_renew, grace_ends_at)
    values (p_gym, p_plan, st, p_cycle, te, ps, pe, pl.renewal_rule = 'auto',
            case when st = 'pending_payment' then now() + make_interval(days => coalesce((public._setting('past_due_days') #>> '{}')::int, 0) + coalesce((public._setting('grace_days') #>> '{}')::int, 0)) end)
    returning id into sid;
  perform public._hist(p_gym, sid, case when st = 'trial' then 'trial_started' else 'subscription_started' end, null, p_plan, null, st, jsonb_build_object('cycle', p_cycle, 'trial_days', case when st = 'trial' then days end));
  if st = 'pending_payment' or (st = 'active' and p_invoice) then perform public._renewal_invoice(sid); end if;
  return sid;
end $$;

create function public.submit_gym_application(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; aid uuid; pid uuid := nullif(p ->> 'plan_id', '')::uuid; cyc text := coalesce(nullif(p ->> 'billing_cycle', ''), 'monthly');
begin
  select * into me from public.profiles where id = auth.uid();
  if not found or me.gym_id is not null or public.is_platform() then raise exception 'This account cannot apply for a gym'; end if;
  if not coalesce(me.email_verified, false) then raise exception 'Verify your email address first'; end if;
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

create function public._approve_application(p_app uuid, p_plan uuid, p_cycle text, p_trial int, p_copy boolean, p_self boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.gym_applications; g uuid; pid uuid; cyc text; mode text; first_plan uuid;
begin
  select * into a from public.gym_applications where id = p_app for update;
  if not found or a.status <> 'pending' then raise exception 'Application is not pending'; end if;
  select id into first_plan from public.plans where status = 'active' and is_public order by display_order limit 1;
  pid := coalesce(p_plan, a.plan_id, first_plan);
  if pid is null then raise exception 'No plan available to assign'; end if;
  cyc := coalesce(p_cycle, a.billing_cycle);
  mode := case when (public._setting('onboarding_mode') #>> '{}') = 'payment' then 'pending_payment' else 'trial' end;
  perform public._prov_on();
  g := public._create_gym(jsonb_build_object('name', a.gym_name, 'slug', a.desired_slug, 'legal_name', a.legal_name, 'owner_name', a.owner_name, 'owner_email', a.owner_email, 'owner_phone', a.owner_phone,
        'address', a.address, 'city', a.city, 'state', a.state, 'country', a.country, 'postal_code', a.postal_code, 'gst_number', a.gst_number, 'website', a.website));
  perform public._start_subscription(g, pid, cyc, mode, p_trial);
  update public.profiles set gym_id = g, approval_status = 'approved' where id = a.applicant_id;
  insert into public.user_roles(user_id, role) values (a.applicant_id, 'admin');
  if p_copy then perform public._copy_library(public.primary_gym_id(), g); end if;
  update public.gym_applications set status = 'approved', gym_id = g, reviewed_by = case when p_self then null else auth.uid() end, reviewed_at = now() where id = p_app;
  perform public._audit_platform('gym_application_approved', 'gyms', g, jsonb_build_object('application', p_app, 'plan', pid, 'mode', mode), g);
  perform public._notify(a.applicant_id, 'gym_approved', 'Your gym is approved', 'You can now sign in to ' || a.gym_name || '.');
  return g;
end $$;

create function public.hq_review_application(p_app uuid, p_decision text, p_reason text default null, p_plan uuid default null, p_cycle text default null, p_trial_days int default null, p_copy_library boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.gym_applications;
begin
  perform public._need('gyms');
  if p_decision = 'approve' then return public._approve_application(p_app, p_plan, p_cycle, p_trial_days, p_copy_library);
  elsif p_decision = 'reject' then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A rejection reason is required'; end if;
    update public.gym_applications set status = 'rejected', rejection_reason = p_reason, reviewed_by = auth.uid(), reviewed_at = now() where id = p_app and status = 'pending' returning * into a;
    if not found then raise exception 'Application is not pending'; end if;
    perform public._audit_platform('gym_application_rejected', 'gym_applications', p_app, jsonb_build_object('reason', p_reason));
    perform public._notify(a.applicant_id, 'gym_rejected', 'Your gym application was not approved', p_reason);
    return null;
  end if;
  raise exception 'Decision must be approve or reject';
end $$;

-- HQ registers a gym directly. The owner then signs up (Gym owner sign-up) and redeems the invite code to become its first admin.
create function public.hq_create_gym(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare g uuid; code text; pid uuid := nullif(p ->> 'plan_id', '')::uuid; mode text := coalesce(nullif(p ->> 'mode', ''), 'trial');
begin
  perform public._need('gyms');
  if coalesce(trim(p ->> 'name'), '') = '' or coalesce(trim(p ->> 'owner_email'), '') = '' then raise exception 'Gym name and owner email are required'; end if;
  if pid is null or mode not in ('trial','active','pending_payment') then raise exception 'Plan and a valid start mode are required'; end if;
  g := public._create_gym(p);
  perform public._start_subscription(g, pid, coalesce(nullif(p ->> 'billing_cycle', ''), 'monthly'), mode, nullif(p ->> 'trial_days', '')::int, coalesce((p ->> 'invoice')::boolean, false));
  if coalesce((p ->> 'copy_library')::boolean, false) then perform public._copy_library(public.primary_gym_id(), g); end if;
  code := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.gym_invites(gym_id, email, code, expires_at, created_by) values (g, lower(trim(p ->> 'owner_email')), code, now() + interval '14 days', auth.uid());
  perform public._audit_platform('gym_created', 'gyms', g, jsonb_build_object('plan', pid, 'mode', mode), g);
  return jsonb_build_object('gym_id', g, 'invite_code', code);
end $$;

create function public.redeem_gym_invite(p_code text) returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; inv public.gym_invites;
begin
  select * into me from public.profiles where id = auth.uid();
  if not found or me.gym_id is not null or public.is_platform() then raise exception 'This account cannot redeem an invite'; end if;
  if not coalesce(me.email_verified, false) then raise exception 'Verify your email address first'; end if;
  select * into inv from public.gym_invites where code = trim(p_code) and used_at is null and expires_at > now() for update;
  if not found or lower(inv.email) <> lower(me.email) then raise exception 'Invalid or expired invite code'; end if;
  perform public._prov_on();
  update public.profiles set gym_id = inv.gym_id, approval_status = 'approved' where id = me.id;
  insert into public.user_roles(user_id, role) values (me.id, 'admin');
  update public.gym_invites set used_at = now(), used_by = me.id where id = inv.id;
  perform public._audit_platform('gym_invite_redeemed', 'gyms', inv.gym_id, jsonb_build_object('user', me.id), inv.gym_id);
  return inv.gym_id;
end $$;

create function public.hq_set_gym_status(p_gym uuid, p_status text, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare old text;
begin
  perform public._need('gyms');
  if p_status not in ('active','suspended','archived') then raise exception 'Invalid status'; end if;
  if p_status <> 'active' and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  if p_gym = public.primary_gym_id() and p_status = 'archived' then raise exception 'The first tenant cannot be archived'; end if;
  select status into old from public.gyms where id = p_gym for update;
  if not found then raise exception 'Gym not found'; end if;
  update public.gyms set status = p_status, suspended_reason = case when p_status = 'active' then null else p_reason end, suspended_at = case when p_status = 'active' then null else now() end where id = p_gym;
  perform public._audit_platform('gym_status', 'gyms', p_gym, jsonb_build_object('from', old, 'to', p_status, 'reason', p_reason), p_gym);
end $$;

create function public.hq_update_gym(p_gym uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need('gyms');
  update public.gyms set name = coalesce(nullif(trim(p ->> 'name'), ''), name), legal_name = coalesce(p ->> 'legal_name', legal_name), owner_name = coalesce(p ->> 'owner_name', owner_name),
    owner_email = coalesce(p ->> 'owner_email', owner_email), owner_phone = coalesce(p ->> 'owner_phone', owner_phone), address = coalesce(p ->> 'address', address), city = coalesce(p ->> 'city', city),
    state = coalesce(p ->> 'state', state), country = coalesce(p ->> 'country', country), postal_code = coalesce(p ->> 'postal_code', postal_code), gst_number = coalesce(p ->> 'gst_number', gst_number),
    website = coalesce(p ->> 'website', website) where id = p_gym;
  if not found then raise exception 'Gym not found'; end if;
  perform public._audit_platform('gym_updated', 'gyms', p_gym, p, p_gym);
end $$;

create function public.hq_set_account_status(p_user uuid, p_status public.approval_status, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare t public.profiles;
begin
  perform public._need('users');
  if p_status not in ('approved','suspended') then raise exception 'Platform staff may only activate or suspend accounts'; end if;
  select * into t from public.profiles where id = p_user;
  if not found or t.gym_id is null or not exists(select 1 from public.user_roles where user_id = p_user) then raise exception 'Account not found'; end if;
  update public.profiles set approval_status = p_status where id = p_user;
  perform public._audit_platform('account_status', 'profiles', p_user, jsonb_build_object('to', p_status, 'reason', p_reason), t.gym_id);
end $$;

-- ───────────── Subscription operations ─────────────
create function public._sub_lock(p_gym uuid) returns public.subscriptions language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  select * into s from public.subscriptions where gym_id = p_gym for update;
  if not found then raise exception 'This gym has no subscription'; end if;
  return s;
end $$;

create function public.hq_assign_plan(p_gym uuid, p_plan uuid, p_cycle text default 'monthly', p_mode text default 'trial', p_trial_days int default null, p_invoice boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  perform public._need('subscriptions');
  if exists(select 1 from public.subscriptions where gym_id = p_gym) then raise exception 'This gym already has a subscription. Use Change plan.'; end if;
  if p_mode not in ('trial','active','pending_payment') or p_cycle not in ('monthly','annual') then raise exception 'Invalid mode or billing cycle'; end if;
  sid := public._start_subscription(p_gym, p_plan, p_cycle, p_mode, p_trial_days, p_invoice);
  perform public._audit_platform('subscription_assigned', 'subscriptions', sid, jsonb_build_object('plan', p_plan, 'mode', p_mode), p_gym);
  return sid;
end $$;

-- What a plan change would do. Nothing is changed here. Used by the HQ screen AND enforced by hq_change_plan.
create function public.preview_plan_change(p_gym uuid, p_plan uuid, p_cycle text default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.subscriptions; cur public.plans; nw public.plans; cyc text; lost jsonb; gained jsonb; exceeded jsonb; pol text; oldp numeric; newp numeric; frac numeric := 0; adj numeric := 0; dir text;
begin
  perform public._need('subscriptions', false);
  select * into s from public.subscriptions where gym_id = p_gym;
  if not found then raise exception 'This gym has no subscription'; end if;
  select * into cur from public.plans where id = s.plan_id;
  select * into nw from public.plans where id = p_plan;
  if not found then raise exception 'Plan not found'; end if;
  cyc := coalesce(p_cycle, s.billing_cycle);
  select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name)), '[]') into lost
    from public.gym_effective_features(p_gym) e join public.features f on f.key = e.feature_key
    where e.source = 'plan' and not exists(select 1 from public.plan_features pf where pf.plan_id = p_plan and pf.feature_id = f.id and pf.enabled)
      and not exists(select 1 from public.gym_addons ga join public.addon_features af on af.addon_id = ga.addon_id where ga.gym_id = p_gym and ga.status = 'active' and af.feature_id = f.id);
  select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name)), '[]') into gained
    from public.plan_features pf join public.features f on f.id = pf.feature_id
    where pf.plan_id = p_plan and pf.enabled and not f.is_core and not public.gym_has_feature(p_gym, f.key);
  select coalesce(jsonb_agg(jsonb_build_object('resource', r.key, 'name', r.name, 'used', u.used, 'new_limit', nl.limit_value + coalesce(ex.extra, 0))), '[]') into exceeded
    from public.limit_resources r
    join public.plan_limits nl on nl.plan_id = p_plan and nl.resource_key = r.key and not nl.is_unlimited
    cross join lateral (select public.gym_used(p_gym, r.key) as used) u
    left join lateral (select sum(a.extra_value) as extra from public.gym_addons ga join public.addon_limit_grants a on a.addon_id = ga.addon_id where ga.gym_id = p_gym and ga.status = 'active' and a.resource_key = r.key) ex on true
    where u.used > nl.limit_value + coalesce(ex.extra, 0);
  pol := public._setting('proration_policy') #>> '{}';
  oldp := public._plan_price(cur, s.billing_cycle); newp := public._plan_price(nw, cyc);
  dir := case when newp > oldp then 'upgrade' when newp < oldp then 'downgrade' else 'change' end;
  if pol = 'prorate' and s.current_period_end is not null and s.current_period_start is not null and s.current_period_end > now() and s.status = 'active' then
    frac := greatest(0, extract(epoch from (s.current_period_end - now())) / nullif(extract(epoch from (s.current_period_end - s.current_period_start)), 0));
    adj := round((newp - oldp) * frac, 2);
  elsif pol = 'full' and s.status = 'active' then adj := newp;
  end if;
  return jsonb_build_object('direction', dir, 'current_plan', cur.name, 'new_plan', nw.name, 'cycle', cyc, 'old_price', oldp, 'new_price', newp, 'policy', pol, 'adjustment', adj,
    'features_lost', lost, 'features_gained', gained, 'limits_exceeded', exceeded,
    'effective_default', case when dir = 'downgrade' then public._setting('downgrade_effective') #>> '{}' else public._setting('upgrade_effective') #>> '{}' end,
    'requires_acknowledgement', (jsonb_array_length(lost) > 0 or jsonb_array_length(exceeded) > 0));
end $$;

create function public.hq_change_plan(p_gym uuid, p_plan uuid, p_cycle text default null, p_effective text default null, p_reason text default null, p_ack boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; nw public.plans; pv jsonb; cyc text; eff text; adj numeric; inv uuid; lines jsonb; dir text;
begin
  perform public._need('subscriptions');
  s := public._sub_lock(p_gym);
  select * into nw from public.plans where id = p_plan;
  if not found or nw.status = 'archived' then raise exception 'Plan not available'; end if;
  cyc := coalesce(p_cycle, s.billing_cycle);
  if cyc not in ('monthly','annual','custom') or (cyc <> 'custom' and not (cyc = any(nw.billing_cycles))) or (cyc = 'custom' and nw.custom_billing_months is null) then raise exception 'That plan does not offer this billing cycle'; end if;
  if p_plan = s.plan_id and cyc = s.billing_cycle then raise exception 'Nothing to change'; end if;
  pv := public.preview_plan_change(p_gym, p_plan, cyc);
  if (pv ->> 'requires_acknowledgement')::boolean and not p_ack then raise exception 'impact_requires_acknowledgement'; end if;
  dir := pv ->> 'direction'; adj := (pv ->> 'adjustment')::numeric;
  eff := coalesce(p_effective, pv ->> 'effective_default');
  if eff not in ('immediate','next_cycle') then raise exception 'Effective date must be immediate or next_cycle'; end if;
  if eff = 'next_cycle' and s.current_period_end is not null and s.current_period_end > now() then
    update public.subscriptions set pending_plan_id = p_plan, pending_cycle = cyc, pending_change_at = s.current_period_end where id = s.id;
    perform public._hist(p_gym, s.id, 'plan_change_scheduled', s.plan_id, p_plan, s.status, s.status, jsonb_build_object('direction', dir, 'effective', s.current_period_end, 'reason', p_reason, 'preview', pv));
    perform public._notify_gym_admins(p_gym, 'plan_change_scheduled', 'Plan change scheduled', 'Your plan changes to ' || nw.name || ' on ' || to_char(s.current_period_end, 'DD Mon YYYY') || '.');
  else
    update public.subscriptions set plan_id = p_plan, billing_cycle = cyc, pending_plan_id = null, pending_cycle = null, pending_change_at = null,
      current_period_start = case when (public._setting('proration_policy') #>> '{}') = 'full' and status = 'active' then now() else current_period_start end,
      current_period_end = case when (public._setting('proration_policy') #>> '{}') = 'full' and status = 'active' then public._period_end(now(), cyc, nw) else current_period_end end
      where id = s.id;
    if adj > 0 then
      lines := jsonb_build_array(jsonb_build_object('description', 'Plan change to ' || nw.name || ' (' || (pv ->> 'policy') || ')', 'amount', adj));
      inv := public._make_invoice(p_gym, s.id, 'plan_change', lines, current_date, null);
    elsif adj < 0 then
      insert into public.billing_adjustments(gym_id, subscription_id, kind, amount, reason, created_by) values (p_gym, s.id, 'proration_credit', adj, 'Credit for plan change to ' || nw.name, auth.uid());
    end if;
    perform public._hist(p_gym, s.id, 'plan_changed', s.plan_id, p_plan, s.status, s.status, jsonb_build_object('direction', dir, 'reason', p_reason, 'adjustment', adj, 'invoice', inv, 'preview', pv));
    perform public._notify_gym_admins(p_gym, 'plan_changed', 'Your plan was changed to ' || nw.name,
      case when jsonb_array_length(pv -> 'features_lost') > 0 then 'Some features are no longer included. Existing data is kept.' else 'New features are now available.' end);
  end if;
  perform public._audit_platform('plan_change', 'subscriptions', s.id, jsonb_build_object('to', p_plan, 'effective', eff, 'direction', dir, 'reason', p_reason), p_gym);
  return jsonb_build_object('effective', eff, 'direction', dir, 'invoice_id', inv, 'preview', pv);
end $$;

create function public.hq_extend_subscription(p_gym uuid, p_days int, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  perform public._need('subscriptions');
  if p_days is null or p_days = 0 or abs(p_days) > 3650 then raise exception 'Enter a number of days'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  s := public._sub_lock(p_gym);
  if s.status = 'trial' then update public.subscriptions set trial_ends_at = coalesce(trial_ends_at, now()) + make_interval(days => p_days) where id = s.id;
  elsif s.current_period_end is null then raise exception 'This subscription has no end date';
  else
    update public.subscriptions set current_period_end = current_period_end + make_interval(days => p_days),
      status = case when status in ('expired','past_due','grace_period','payment_failed') and current_period_end + make_interval(days => p_days) > now() then 'active' else status end,
      grace_ends_at = case when current_period_end + make_interval(days => p_days) > now() then null else grace_ends_at end where id = s.id;
  end if;
  perform public._hist(p_gym, s.id, 'extended', s.plan_id, s.plan_id, s.status, s.status, jsonb_build_object('days', p_days, 'reason', p_reason));
  perform public._audit_platform('subscription_extended', 'subscriptions', s.id, jsonb_build_object('days', p_days, 'reason', p_reason), p_gym);
end $$;

-- Renew: issue the renewal invoice now. p_mark_paid records a VERIFIED manual payment (for example a bank transfer you have confirmed).
create function public.hq_renew_subscription(p_gym uuid, p_mark_paid boolean default false, p_reference text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; inv uuid;
begin
  perform public._need('subscriptions');
  s := public._sub_lock(p_gym);
  if s.status in ('cancelled','suspended') then raise exception 'Reactivate the subscription first'; end if;
  select id into inv from public.saas_invoices where subscription_id = s.id and kind = 'subscription' and status = 'open' order by issued_at desc limit 1;
  if inv is null then inv := public._renewal_invoice(s.id); end if;
  if p_mark_paid and exists(select 1 from public.saas_invoices where id = inv and status = 'open') then
    if coalesce(trim(p_reference), '') = '' then raise exception 'A payment reference is required to mark an invoice paid'; end if;
    perform public._record_payment(inv, null, 'bank_transfer', 'manual', null, p_reference, true, 'Recorded by FORGE HQ');
  end if;
  perform public._hist(p_gym, s.id, 'renewal_invoiced', s.plan_id, s.plan_id, s.status, s.status, jsonb_build_object('invoice', inv, 'paid', p_mark_paid));
  perform public._audit_platform('subscription_renewed', 'subscriptions', s.id, jsonb_build_object('invoice', inv, 'paid', p_mark_paid), p_gym);
  return inv;
end $$;

create function public.hq_cancel_subscription(p_gym uuid, p_reason text, p_at_period_end boolean default true) returns void language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  perform public._need('subscriptions');
  if coalesce(trim(p_reason), '') = '' then raise exception 'A cancellation reason is required'; end if;
  s := public._sub_lock(p_gym);
  if s.status = 'cancelled' then raise exception 'Already cancelled'; end if;
  if p_at_period_end and s.current_period_end is not null and s.current_period_end > now() and s.status = 'active' then
    update public.subscriptions set cancel_at_period_end = true, auto_renew = false, cancellation_reason = p_reason where id = s.id;
    perform public._hist(p_gym, s.id, 'cancel_scheduled', s.plan_id, s.plan_id, s.status, s.status, jsonb_build_object('reason', p_reason, 'ends', s.current_period_end));
  else
    update public.subscriptions set status = 'cancelled', cancelled_at = now(), cancellation_reason = p_reason, auto_renew = false, cancel_at_period_end = false where id = s.id;
    update public.saas_invoices set status = 'void' where subscription_id = s.id and status = 'open';
    perform public._hist(p_gym, s.id, 'cancelled', s.plan_id, s.plan_id, s.status, 'cancelled', jsonb_build_object('reason', p_reason));
  end if;
  perform public._notify_gym_admins(p_gym, 'subscription_cancelled', 'Subscription cancellation', p_reason);
  perform public._audit_platform('subscription_cancelled', 'subscriptions', s.id, jsonb_build_object('reason', p_reason, 'at_period_end', p_at_period_end), p_gym);
end $$;

create function public.hq_suspend_subscription(p_gym uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  perform public._need('subscriptions');
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  s := public._sub_lock(p_gym);
  update public.subscriptions set status = 'suspended', suspended_at = now(), suspended_reason = p_reason where id = s.id;
  perform public._hist(p_gym, s.id, 'suspended', s.plan_id, s.plan_id, s.status, 'suspended', jsonb_build_object('reason', p_reason));
  perform public._notify_gym_admins(p_gym, 'subscription_suspended', 'Subscription suspended', p_reason);
  perform public._audit_platform('subscription_suspended', 'subscriptions', s.id, jsonb_build_object('reason', p_reason), p_gym);
end $$;

create function public.hq_reactivate_subscription(p_gym uuid, p_note text default null) returns text language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; ns text;
begin
  perform public._need('subscriptions');
  s := public._sub_lock(p_gym);
  if s.status not in ('suspended','cancelled','expired') then raise exception 'Only suspended, cancelled or expired subscriptions can be reactivated'; end if;
  if s.current_period_end is null or s.current_period_end > now() then
    ns := 'active';
    update public.subscriptions set status = 'active', suspended_at = null, suspended_reason = null, cancelled_at = null, cancel_at_period_end = false, auto_renew = true, grace_ends_at = null where id = s.id;
  else
    ns := 'pending_payment';
    update public.subscriptions set status = 'pending_payment', suspended_at = null, suspended_reason = null, cancelled_at = null, cancel_at_period_end = false, auto_renew = true,
      grace_ends_at = now() + make_interval(days => coalesce((public._setting('past_due_days') #>> '{}')::int, 0) + coalesce((public._setting('grace_days') #>> '{}')::int, 0)) where id = s.id;
    perform public._renewal_invoice(s.id);
  end if;
  perform public._hist(p_gym, s.id, 'reactivated', s.plan_id, s.plan_id, s.status, ns, jsonb_build_object('note', p_note));
  perform public._notify_gym_admins(p_gym, 'subscription_reactivated', 'Subscription reactivated');
  perform public._audit_platform('subscription_reactivated', 'subscriptions', s.id, jsonb_build_object('to', ns), p_gym);
  return ns;
end $$;

create function public.hq_assign_trial(p_gym uuid, p_plan uuid, p_days int) returns void language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  perform public._need('subscriptions');
  if p_days is null or p_days < 1 or p_days > 365 then raise exception 'Trial length must be 1 to 365 days'; end if;
  if not exists(select 1 from public.subscriptions where gym_id = p_gym) then perform public._start_subscription(p_gym, p_plan, 'monthly', 'trial', p_days); return; end if;
  s := public._sub_lock(p_gym);
  update public.subscriptions set plan_id = p_plan, status = 'trial', trial_ends_at = now() + make_interval(days => p_days), grace_ends_at = null, suspended_at = null, suspended_reason = null,
    cancelled_at = null, cancel_at_period_end = false where id = s.id;
  perform public._hist(p_gym, s.id, 'trial_started', s.plan_id, p_plan, s.status, 'trial', jsonb_build_object('days', p_days));
  perform public._audit_platform('trial_assigned', 'subscriptions', s.id, jsonb_build_object('plan', p_plan, 'days', p_days), p_gym);
end $$;

create function public.hq_set_billing_cycle(p_gym uuid, p_cycle text) returns void language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; pl public.plans;
begin
  perform public._need('subscriptions');
  s := public._sub_lock(p_gym);
  select * into pl from public.plans where id = s.plan_id;
  if p_cycle not in ('monthly','annual') or not (p_cycle = any(pl.billing_cycles)) then raise exception 'This plan does not offer that billing cycle'; end if;
  if p_cycle = s.billing_cycle then raise exception 'Already on that cycle'; end if;
  if s.current_period_end is null or s.current_period_end <= now() then update public.subscriptions set billing_cycle = p_cycle where id = s.id;
  else update public.subscriptions set pending_cycle = p_cycle, pending_change_at = s.current_period_end where id = s.id; end if;
  perform public._hist(p_gym, s.id, 'billing_cycle_changed', s.plan_id, s.plan_id, s.status, s.status, jsonb_build_object('to', p_cycle));
  perform public._audit_platform('billing_cycle', 'subscriptions', s.id, jsonb_build_object('to', p_cycle), p_gym);
end $$;

create function public.hq_apply_discount(p_gym uuid, p_pct numeric, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; cap numeric := coalesce((public._setting('max_discount_pct_staff') #>> '{}')::numeric, 0);
begin
  perform public._need('subscriptions');
  if p_pct is null or p_pct < 0 or p_pct > 100 then raise exception 'Discount must be between 0 and 100'; end if;
  if public.platform_role() <> 'owner' and p_pct > cap then raise exception 'Discounts above % percent need the Platform Owner', cap; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  s := public._sub_lock(p_gym);
  update public.subscriptions set discount_pct = p_pct, discount_reason = p_reason where id = s.id;
  perform public._hist(p_gym, s.id, 'discount_applied', s.plan_id, s.plan_id, s.status, s.status, jsonb_build_object('from', s.discount_pct, 'to', p_pct, 'reason', p_reason));
  perform public._audit_platform('discount', 'subscriptions', s.id, jsonb_build_object('from', s.discount_pct, 'to', p_pct, 'reason', p_reason), p_gym);
end $$;

-- ───────────── Gym-initiated requests ─────────────
create function public.request_subscription_change(p_kind text, p_plan uuid default null, p_addon uuid default null, p_cycle text default null, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid; g uuid := public.my_gym();
begin
  if not public.is_admin() then raise exception 'Only a gym admin can request subscription changes'; end if;
  if p_kind not in ('upgrade','downgrade','change_plan','addon','cancel','other') then raise exception 'Invalid request type'; end if;
  if p_kind in ('upgrade','downgrade','change_plan') and not exists(select 1 from public.plans where id = p_plan and status = 'active') then raise exception 'Choose a plan'; end if;
  if p_kind = 'addon' and not exists(select 1 from public.addons where id = p_addon and status = 'active') then raise exception 'Choose an add-on'; end if;
  if exists(select 1 from public.subscription_requests where gym_id = g and status = 'pending' and kind = p_kind) then raise exception 'You already have a pending request of this type'; end if;
  insert into public.subscription_requests(gym_id, kind, target_plan_id, target_addon_id, billing_cycle, note, requested_by) values (g, p_kind, p_plan, p_addon, p_cycle, p_note, auth.uid()) returning id into rid;
  perform public._notify_platform('subscription_request', 'Subscription request', (select name from public.gyms where id = g) || ': ' || p_kind, '{owner,finance,support}');
  return rid;
end $$;

create function public.hq_handle_request(p_id uuid, p_approve boolean, p_response text default null, p_ack boolean default false) returns void language plpgsql security definer set search_path = public as $$
declare r public.subscription_requests;
begin
  perform public._need('subscriptions');
  select * into r from public.subscription_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Request not found or already handled'; end if;
  if p_approve then
    if r.kind in ('upgrade','downgrade','change_plan') then perform public.hq_change_plan(r.gym_id, r.target_plan_id, r.billing_cycle, null, 'Requested by the gym', p_ack);
    elsif r.kind = 'addon' then perform public.hq_assign_addon(r.gym_id, r.target_addon_id, coalesce(r.billing_cycle, 'monthly'));
    elsif r.kind = 'cancel' then perform public.hq_cancel_subscription(r.gym_id, coalesce(nullif(r.note, ''), 'Requested by the gym'), true);
    end if;
  elsif coalesce(trim(p_response), '') = '' then raise exception 'Give a reason when declining'; end if;
  update public.subscription_requests set status = case when p_approve then 'approved' else 'rejected' end, handled_by = auth.uid(), handled_at = now(), response = p_response where id = p_id;
  perform public._notify_gym_admins(r.gym_id, 'subscription_request_' || case when p_approve then 'approved' else 'rejected' end, 'Your subscription request was ' || case when p_approve then 'approved' else 'declined' end, p_response);
end $$;

-- ───────────── Payments, refunds, invoices ─────────────
create function public._record_payment(p_inv uuid, p_amount numeric, p_method text, p_gateway text, p_order text, p_pay_id text, p_verified boolean, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare i public.saas_invoices; pid uuid; paid numeric;
begin
  select * into i from public.saas_invoices where id = p_inv for update;
  if not found then raise exception 'Invoice not found'; end if;
  if i.status not in ('open','draft') then raise exception 'Invoice is %', i.status; end if;
  insert into public.saas_payments(gym_id, invoice_id, amount, currency, status, method, gateway, gateway_order_id, gateway_payment_id, verified, verified_at, verified_by, note, recorded_by)
    values (i.gym_id, i.id, coalesce(p_amount, i.total), i.currency, case when p_verified then 'succeeded' else 'pending' end, p_method, p_gateway, p_order, p_pay_id,
            p_verified, case when p_verified then now() end, case when p_verified then auth.uid() end, p_note, auth.uid()) returning id into pid;
  if p_verified then
    select coalesce(sum(amount - refunded_amount), 0) into paid from public.saas_payments where invoice_id = i.id and verified and status in ('succeeded','partially_refunded');
    if paid >= i.total then perform public._apply_paid_invoice(i.id); end if;
  end if;
  return pid;
end $$;

create function public.hq_record_payment(p_invoice uuid, p_amount numeric, p_method text, p_reference text, p_note text default null) returns uuid language plpgsql security definer set search_path = public as $$
begin
  perform public._need('billing');
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount received'; end if;
  if p_method not in ('bank_transfer','upi','cash','other') then raise exception 'Invalid method'; end if;
  if coalesce(trim(p_reference), '') = '' then raise exception 'A payment reference is required'; end if;
  perform public._audit_platform('payment_recorded', 'saas_invoices', p_invoice, jsonb_build_object('amount', p_amount, 'method', p_method, 'reference', p_reference));
  return public._record_payment(p_invoice, p_amount, p_method, 'manual', null, p_reference, true, p_note);
end $$;

-- Called ONLY by the billing-webhook Edge Function, after it has verified the gateway signature. Idempotent per (provider, event_id).
create function public.record_gateway_payment(p_provider text, p_event_id text, p_event_type text, p_invoice uuid, p_amount numeric, p_gateway_payment_id text, p_gateway_order_id text,
  p_success boolean, p_failure_reason text, p_payload jsonb) returns text language plpgsql security definer set search_path = public as $$
declare i public.saas_invoices; res text; s public.subscriptions; pid uuid;
begin
  insert into public.billing_events(provider, event_id, event_type, payload) values (p_provider, p_event_id, p_event_type, p_payload) on conflict (provider, event_id) do nothing;
  if not found then return 'duplicate'; end if;
  select * into i from public.saas_invoices where id = p_invoice for update;
  if not found then res := 'unknown_invoice';
  elsif p_success then
    if i.status <> 'open' then res := 'invoice_not_open';
    elsif p_amount is distinct from i.total then
      insert into public.saas_payments(gym_id, invoice_id, amount, currency, status, method, gateway, gateway_order_id, gateway_payment_id, verified, note)
        values (i.gym_id, i.id, p_amount, i.currency, 'pending', 'gateway', p_provider, p_gateway_order_id, p_gateway_payment_id, false, 'Amount does not match the invoice: needs manual review');
      res := 'amount_mismatch';
    else
      perform public._record_payment(i.id, p_amount, 'gateway', p_provider, p_gateway_order_id, p_gateway_payment_id, true, 'Verified by gateway webhook');
      res := 'paid';
    end if;
  else
    insert into public.saas_payments(gym_id, invoice_id, amount, currency, status, method, gateway, gateway_order_id, gateway_payment_id, verified, failure_reason)
      values (i.gym_id, i.id, coalesce(nullif(p_amount, 0), i.total), i.currency, 'failed', 'gateway', p_provider, p_gateway_order_id, p_gateway_payment_id, false, p_failure_reason);
    select * into s from public.subscriptions where id = i.subscription_id for update;
    if found and s.status in ('active','past_due','grace_period','pending_payment') then
      update public.subscriptions set status = 'payment_failed', last_failed_at = now(),
        grace_ends_at = now() + make_interval(days => coalesce((public._setting('grace_days') #>> '{}')::int, 0)) where id = s.id;
      perform public._hist(s.gym_id, s.id, 'payment_failed', s.plan_id, s.plan_id, s.status, 'payment_failed', jsonb_build_object('invoice', i.number, 'reason', p_failure_reason));
      perform public._notify_gym_admins(s.gym_id, 'payment_failed', 'Payment failed', 'We could not collect invoice ' || i.number || '. Please retry or contact support.');
    end if;
    res := 'failed';
  end if;
  update public.billing_events set result = res where provider = p_provider and event_id = p_event_id;
  return res;
end $$;

create function public.hq_refund_payment(p_payment uuid, p_amount numeric, p_reason text) returns uuid language plpgsql security definer set search_path = public as $$
declare p public.saas_payments; rid uuid;
begin
  perform public._need('billing');
  if coalesce(trim(p_reason), '') = '' then raise exception 'A refund reason is required'; end if;
  select * into p from public.saas_payments where id = p_payment for update;
  if not found or not p.verified or p.status not in ('succeeded','partially_refunded') then raise exception 'Only a collected payment can be refunded'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > p.amount - p.refunded_amount then raise exception 'Refund must be between 0 and the refundable balance'; end if;
  insert into public.saas_refunds(payment_id, gym_id, amount, reason, created_by) values (p.id, p.gym_id, p_amount, p_reason, auth.uid()) returning id into rid;
  update public.saas_payments set refunded_amount = refunded_amount + p_amount, status = case when refunded_amount + p_amount >= amount then 'refunded' else 'partially_refunded' end where id = p.id;
  perform public._audit_platform('refund_recorded', 'saas_payments', p.id, jsonb_build_object('amount', p_amount, 'reason', p_reason), p.gym_id);
  return rid;
end $$;

create function public.hq_void_invoice(p_invoice uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare i public.saas_invoices;
begin
  perform public._need('billing');
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  update public.saas_invoices set status = 'void', notes = coalesce(notes || E'\n', '') || 'Voided: ' || p_reason where id = p_invoice and status in ('open','draft') returning * into i;
  if not found then raise exception 'Only open invoices can be voided'; end if;
  perform public._audit_platform('invoice_voided', 'saas_invoices', p_invoice, jsonb_build_object('reason', p_reason), i.gym_id);
end $$;

-- ───────────── Scheduled lifecycle job (run every 15 to 60 minutes with pg_cron; see README) ─────────────
create function public.run_subscription_jobs() returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; pl public.plans; n_trial int := 0; n_pend int := 0; n_inv int := 0; n_due int := 0; n_exp int := 0; n_add int := 0;
  pdd int := coalesce((public._setting('past_due_days') #>> '{}')::int, 0); gd int := coalesce((public._setting('grace_days') #>> '{}')::int, 0); rid int := coalesce((public._setting('renewal_invoice_days') #>> '{}')::int, 7);
  dl int; bucket int; inv uuid;
begin
  -- 1. trials that ended
  for s in select * from public.subscriptions where status = 'trial' and trial_ends_at is not null and trial_ends_at <= now() for update loop
    select * into pl from public.plans where id = s.plan_id;
    if public._plan_price(pl, s.billing_cycle) = 0 then
      update public.subscriptions set status = 'active', current_period_start = now(), current_period_end = null where id = s.id;
    else
      update public.subscriptions set status = 'pending_payment', grace_ends_at = now() + make_interval(days => pdd + gd) where id = s.id;
      perform public._renewal_invoice(s.id);
    end if;
    perform public._hist(s.gym_id, s.id, 'trial_ended', s.plan_id, s.plan_id, 'trial', 'pending_payment', '{}');
    perform public._notify_gym_admins(s.gym_id, 'trial_ended', 'Your trial has ended', 'Pay the invoice to keep your plan features.');
    n_trial := n_trial + 1;
  end loop;
  -- 2. scheduled plan / cycle changes that are now due
  for s in select * from public.subscriptions where pending_change_at is not null and pending_change_at <= now() for update loop
    update public.subscriptions set plan_id = coalesce(pending_plan_id, plan_id), billing_cycle = coalesce(pending_cycle, billing_cycle), pending_plan_id = null, pending_cycle = null, pending_change_at = null where id = s.id;
    perform public._hist(s.gym_id, s.id, 'plan_changed', s.plan_id, coalesce(s.pending_plan_id, s.plan_id), s.status, s.status, jsonb_build_object('scheduled', true));
    perform public._notify_gym_admins(s.gym_id, 'plan_changed', 'Your scheduled plan change is now in effect');
    n_pend := n_pend + 1;
  end loop;
  -- 3. renewal invoices and reminders
  for s in select * from public.subscriptions where status = 'active' and current_period_end is not null and current_period_end <= now() + make_interval(days => rid) and current_period_end > now() for update loop
    dl := ceil(extract(epoch from (s.current_period_end - now())) / 86400)::int;
    bucket := case when dl <= 1 then 1 when dl <= 3 then 3 else 7 end;
    if s.auto_renew and not s.cancel_at_period_end and not exists(select 1 from public.saas_invoices where subscription_id = s.id and kind = 'subscription' and status = 'open') then
      perform public._renewal_invoice(s.id); n_inv := n_inv + 1;
    end if;
    perform public._notify_gym_admins(s.gym_id, 'renewal_reminder', case when s.cancel_at_period_end then 'Your subscription ends soon' else 'Your subscription renews soon' end,
      'Current period ends on ' || to_char(s.current_period_end, 'DD Mon YYYY'), 'renew:' || s.id || ':' || s.current_period_end::date || ':' || bucket);
  end loop;
  -- 4. period ended
  for s in select * from public.subscriptions where status = 'active' and current_period_end is not null and current_period_end <= now() for update loop
    if s.cancel_at_period_end then
      update public.subscriptions set status = 'cancelled', cancelled_at = now() where id = s.id;
      perform public._hist(s.gym_id, s.id, 'cancelled', s.plan_id, s.plan_id, 'active', 'cancelled', '{"at_period_end":true}');
    elsif not s.auto_renew then
      update public.subscriptions set status = 'expired' where id = s.id;
      perform public._hist(s.gym_id, s.id, 'expired', s.plan_id, s.plan_id, 'active', 'expired', '{}');
      perform public._notify_gym_admins(s.gym_id, 'subscription_expired', 'Your subscription has expired', 'Renew to restore plan features. Your data is safe.');
      n_exp := n_exp + 1;
    else
      update public.subscriptions set status = 'past_due', grace_ends_at = current_period_end + make_interval(days => pdd + gd) where id = s.id;
      if not exists(select 1 from public.saas_invoices where subscription_id = s.id and kind = 'subscription' and status = 'open') then perform public._renewal_invoice(s.id); end if;
      perform public._hist(s.gym_id, s.id, 'past_due', s.plan_id, s.plan_id, 'active', 'past_due', '{}');
      perform public._notify_gym_admins(s.gym_id, 'payment_due', 'Payment is overdue', 'Pay your invoice to avoid losing plan features.');
      n_due := n_due + 1;
    end if;
  end loop;
  -- 5. past due -> grace period -> expired
  for s in select * from public.subscriptions where status = 'past_due' and current_period_end + make_interval(days => pdd) <= now() and (grace_ends_at is null or grace_ends_at > now()) for update loop
    update public.subscriptions set status = 'grace_period' where id = s.id;
    perform public._hist(s.gym_id, s.id, 'grace_period', s.plan_id, s.plan_id, 'past_due', 'grace_period', jsonb_build_object('ends', s.grace_ends_at));
    perform public._notify_gym_admins(s.gym_id, 'grace_period', 'Grace period started', 'Plan features will be restricted on ' || to_char(s.grace_ends_at, 'DD Mon YYYY') || ' unless payment is received.');
  end loop;
  for s in select * from public.subscriptions where status in ('past_due','grace_period','pending_payment','payment_failed') and grace_ends_at is not null and grace_ends_at <= now() for update loop
    update public.subscriptions set status = 'expired' where id = s.id;
    perform public._hist(s.gym_id, s.id, 'expired', s.plan_id, s.plan_id, s.status, 'expired', '{}');
    perform public._notify_gym_admins(s.gym_id, 'subscription_expired', 'Your subscription has expired', 'Plan features are restricted. Your data is safe. Renew to restore access.');
    n_exp := n_exp + 1;
  end loop;
  -- 6. add-ons that ran out
  update public.gym_addons set status = 'expired' where status = 'active' and expires_at is not null and expires_at <= now();
  get diagnostics n_add = row_count;
  perform public.refresh_all_gym_usage();
  return jsonb_build_object('trials_ended', n_trial, 'plan_changes_applied', n_pend, 'renewal_invoices', n_inv, 'past_due', n_due, 'expired', n_exp, 'addons_expired', n_add);
end $$;

-- ───────────── Plans and features ─────────────
create function public.hq_save_plan(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid := nullif(p ->> 'id', '')::uuid; old public.plans; r record; lim jsonb; cycles text[]; missing text[]; n_old numeric; changes jsonb;
begin
  perform public._need('plans');
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Plan name is required'; end if;
  if jsonb_typeof(p -> 'billing_cycles') = 'array' then
    cycles := array(select jsonb_array_elements_text(p -> 'billing_cycles'));
    if cardinality(cycles) = 0 or exists(select 1 from unnest(cycles) c where c not in ('monthly','annual')) then raise exception 'Billing cycles must be monthly and/or annual'; end if;
  end if;
  if pid is null then
    insert into public.plans(key, name, description, category, display_order, is_recommended, is_public, status, currency, monthly_price, annual_price, billing_cycles, custom_billing_months, trial_days, setup_fee,
      discount_pct, promo_monthly_price, promo_annual_price, promo_starts_on, promo_ends_on, tax_rate_pct, renewal_rule, support_level, created_by)
    values (lower(trim(p ->> 'key')), trim(p ->> 'name'), p ->> 'description', coalesce(nullif(p ->> 'category', ''), 'standard'), coalesce(nullif(p ->> 'display_order', '')::int, 0),
      coalesce((p ->> 'is_recommended')::boolean, false), coalesce((p ->> 'is_public')::boolean, true), coalesce(nullif(p ->> 'status', ''), 'active'), coalesce(nullif(p ->> 'currency', ''), 'INR'),
      coalesce(nullif(p ->> 'monthly_price', '')::numeric, 0), coalesce(nullif(p ->> 'annual_price', '')::numeric, 0), coalesce(cycles, '{monthly,annual}'), nullif(p ->> 'custom_billing_months', '')::int,
      coalesce(nullif(p ->> 'trial_days', '')::int, 0), coalesce(nullif(p ->> 'setup_fee', '')::numeric, 0), coalesce(nullif(p ->> 'discount_pct', '')::numeric, 0),
      nullif(p ->> 'promo_monthly_price', '')::numeric, nullif(p ->> 'promo_annual_price', '')::numeric, nullif(p ->> 'promo_starts_on', '')::date, nullif(p ->> 'promo_ends_on', '')::date,
      nullif(p ->> 'tax_rate_pct', '')::numeric, coalesce(nullif(p ->> 'renewal_rule', ''), 'auto'), coalesce(nullif(p ->> 'support_level', ''), 'standard'), auth.uid())
    returning id into pid;
    changes := jsonb_build_object('created', true);
  else
    select * into old from public.plans where id = pid for update;
    if not found then raise exception 'Plan not found'; end if;
    update public.plans set name = trim(p ->> 'name'), description = p ->> 'description', category = coalesce(nullif(p ->> 'category', ''), category),
      display_order = coalesce(nullif(p ->> 'display_order', '')::int, display_order), is_recommended = coalesce((p ->> 'is_recommended')::boolean, is_recommended),
      is_public = coalesce((p ->> 'is_public')::boolean, is_public), status = coalesce(nullif(p ->> 'status', ''), status), currency = coalesce(nullif(p ->> 'currency', ''), currency),
      monthly_price = coalesce(nullif(p ->> 'monthly_price', '')::numeric, monthly_price), annual_price = coalesce(nullif(p ->> 'annual_price', '')::numeric, annual_price),
      billing_cycles = coalesce(cycles, billing_cycles), custom_billing_months = nullif(p ->> 'custom_billing_months', '')::int, trial_days = coalesce(nullif(p ->> 'trial_days', '')::int, trial_days),
      setup_fee = coalesce(nullif(p ->> 'setup_fee', '')::numeric, setup_fee), discount_pct = coalesce(nullif(p ->> 'discount_pct', '')::numeric, discount_pct),
      promo_monthly_price = nullif(p ->> 'promo_monthly_price', '')::numeric, promo_annual_price = nullif(p ->> 'promo_annual_price', '')::numeric,
      promo_starts_on = nullif(p ->> 'promo_starts_on', '')::date, promo_ends_on = nullif(p ->> 'promo_ends_on', '')::date, tax_rate_pct = nullif(p ->> 'tax_rate_pct', '')::numeric,
      renewal_rule = coalesce(nullif(p ->> 'renewal_rule', ''), renewal_rule), support_level = coalesce(nullif(p ->> 'support_level', ''), support_level) where id = pid;
    changes := jsonb_build_object('monthly_price', jsonb_build_array(old.monthly_price, nullif(p ->> 'monthly_price', '')::numeric), 'annual_price', jsonb_build_array(old.annual_price, nullif(p ->> 'annual_price', '')::numeric), 'status', jsonb_build_array(old.status, p ->> 'status'));
  end if;
  if coalesce((p ->> 'is_recommended')::boolean, false) then update public.plans set is_recommended = false where id <> pid and is_recommended; end if;
  if jsonb_typeof(p -> 'features') = 'array' then
    select array_agg(k) into missing from jsonb_array_elements_text(p -> 'features') k where k not in (select key from public.features);
    if missing is not null then raise exception 'Unknown feature keys: %', array_to_string(missing, ', '); end if;
    delete from public.plan_features where plan_id = pid;
    insert into public.plan_features(plan_id, feature_id) select pid, f.id from public.features f where f.key in (select jsonb_array_elements_text(p -> 'features')) and not f.is_core;
    changes := changes || jsonb_build_object('feature_count', (select count(*) from public.plan_features where plan_id = pid));
  end if;
  for r in select key from public.limit_resources loop
    lim := case when jsonb_typeof(p -> 'limits') = 'object' then p -> 'limits' -> r.key end;
    if lim is not null then
      if not coalesce((lim ->> 'unlimited')::boolean, false) and (nullif(lim ->> 'limit', '') is null or (lim ->> 'limit')::bigint < 0) then raise exception 'Set a limit or mark % unlimited', r.key; end if;
      insert into public.plan_limits(plan_id, resource_key, limit_value, is_unlimited) values (pid, r.key, case when coalesce((lim ->> 'unlimited')::boolean, false) then null else (lim ->> 'limit')::bigint end, coalesce((lim ->> 'unlimited')::boolean, false))
        on conflict (plan_id, resource_key) do update set limit_value = excluded.limit_value, is_unlimited = excluded.is_unlimited;
    else
      insert into public.plan_limits(plan_id, resource_key, limit_value, is_unlimited) values (pid, r.key, 0, false) on conflict do nothing;
    end if;
  end loop;
  perform public._audit_platform('plan_saved', 'plans', pid, changes);
  return pid;
end $$;

create function public.hq_duplicate_plan(p_plan uuid, p_name text, p_key text) returns uuid language plpgsql security definer set search_path = public as $$
declare nid uuid;
begin
  perform public._need('plans');
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_key), '') = '' then raise exception 'Name and identifier are required'; end if;
  insert into public.plans(key, name, description, category, display_order, is_recommended, is_public, status, currency, monthly_price, annual_price, billing_cycles, custom_billing_months, trial_days, setup_fee,
    discount_pct, promo_monthly_price, promo_annual_price, promo_starts_on, promo_ends_on, tax_rate_pct, renewal_rule, support_level, created_by)
  select lower(trim(p_key)), trim(p_name), description, category, display_order + 1, false, false, 'inactive', currency, monthly_price, annual_price, billing_cycles, custom_billing_months, trial_days, setup_fee,
    discount_pct, promo_monthly_price, promo_annual_price, promo_starts_on, promo_ends_on, tax_rate_pct, renewal_rule, support_level, auth.uid() from public.plans where id = p_plan returning id into nid;
  if nid is null then raise exception 'Plan not found'; end if;
  insert into public.plan_features(plan_id, feature_id, enabled) select nid, feature_id, enabled from public.plan_features where plan_id = p_plan;
  insert into public.plan_limits(plan_id, resource_key, limit_value, is_unlimited) select nid, resource_key, limit_value, is_unlimited from public.plan_limits where plan_id = p_plan;
  perform public._audit_platform('plan_duplicated', 'plans', nid, jsonb_build_object('from', p_plan));
  return nid;
end $$;

create function public.hq_set_plan_status(p_plan uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare old text;
begin
  perform public._need('plans');
  if p_status not in ('active','inactive','archived') then raise exception 'Invalid status'; end if;
  select status into old from public.plans where id = p_plan for update;
  if not found then raise exception 'Plan not found'; end if;
  update public.plans set status = p_status where id = p_plan;   -- gyms already on the plan keep it; the plan just cannot be newly assigned
  perform public._audit_platform('plan_status', 'plans', p_plan, jsonb_build_object('from', old, 'to', p_status));
end $$;

create function public.hq_save_feature(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid := nullif(p ->> 'id', '')::uuid; cat uuid;
begin
  perform public._need('features');
  select id into cat from public.feature_categories where key = coalesce(nullif(p ->> 'category', ''), (select c.key from public.features f join public.feature_categories c on c.id = f.category_id where f.id = fid));
  if fid is null then
    if cat is null then raise exception 'Choose a category'; end if;
    insert into public.features(key, name, description, category_id, is_core, is_globally_enabled, public_listing, is_internal, sort)
    values (lower(trim(p ->> 'key')), trim(p ->> 'name'), p ->> 'description', cat, coalesce((p ->> 'is_core')::boolean, false), coalesce((p ->> 'is_globally_enabled')::boolean, true),
            coalesce((p ->> 'public_listing')::boolean, true), coalesce((p ->> 'is_internal')::boolean, false), coalesce(nullif(p ->> 'sort', '')::int, 0)) returning id into fid;
  else
    update public.features set name = coalesce(nullif(trim(p ->> 'name'), ''), name), description = coalesce(p ->> 'description', description), category_id = coalesce(cat, category_id),
      is_core = coalesce((p ->> 'is_core')::boolean, is_core), is_globally_enabled = coalesce((p ->> 'is_globally_enabled')::boolean, is_globally_enabled),
      public_listing = coalesce((p ->> 'public_listing')::boolean, public_listing), is_internal = coalesce((p ->> 'is_internal')::boolean, is_internal), sort = coalesce(nullif(p ->> 'sort', '')::int, sort) where id = fid;
    if not found then raise exception 'Feature not found'; end if;
  end if;
  perform public._audit_platform('feature_saved', 'features', fid, p - 'id');
  return fid;
end $$;

-- ───────────── Gym-specific overrides and limits ─────────────
create function public.hq_set_feature_override(p_gym uuid, p_feature uuid, p_enabled boolean, p_reason text, p_starts timestamptz default null, p_expires timestamptz default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  perform public._need('features');
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  if p_expires is not null and p_expires <= coalesce(p_starts, now()) then raise exception 'Expiry must be after the start'; end if;
  if exists(select 1 from public.features where id = p_feature and is_core) then raise exception 'Core features are always available and cannot be overridden'; end if;
  update public.gym_feature_overrides set revoked_at = now(), revoked_by = auth.uid() where gym_id = p_gym and feature_id = p_feature and revoked_at is null;
  insert into public.gym_feature_overrides(gym_id, feature_id, enabled, reason, starts_at, expires_at, created_by) values (p_gym, p_feature, p_enabled, trim(p_reason), coalesce(p_starts, now()), p_expires, auth.uid()) returning id into oid;
  perform public._audit_platform('feature_override', 'gym_feature_overrides', oid, jsonb_build_object('feature', p_feature, 'enabled', p_enabled, 'reason', p_reason, 'expires', p_expires), p_gym);
  return oid;
end $$;
create function public.hq_extend_feature_override(p_id uuid, p_expires timestamptz) returns void language plpgsql security definer set search_path = public as $$
declare o public.gym_feature_overrides;
begin
  perform public._need('features');
  update public.gym_feature_overrides set expires_at = p_expires where id = p_id and revoked_at is null and (p_expires is null or p_expires > starts_at) returning * into o;
  if not found then raise exception 'Override not found or the new expiry is invalid'; end if;
  perform public._audit_platform('feature_override_extended', 'gym_feature_overrides', p_id, jsonb_build_object('expires', p_expires), o.gym_id);
end $$;
create function public.hq_restore_feature_defaults(p_gym uuid, p_feature uuid default null) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public._need('features');
  update public.gym_feature_overrides set revoked_at = now(), revoked_by = auth.uid() where gym_id = p_gym and revoked_at is null and (p_feature is null or feature_id = p_feature);
  get diagnostics n = row_count;
  perform public._audit_platform('feature_defaults_restored', 'gyms', p_gym, jsonb_build_object('feature', p_feature, 'overrides_revoked', n), p_gym);
  return n;
end $$;
create function public.hq_set_limit_override(p_gym uuid, p_resource text, p_limit bigint, p_unlimited boolean, p_reason text, p_expires timestamptz default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare oid uuid;
begin
  perform public._need('features');
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  if not p_unlimited and (p_limit is null or p_limit < 0) then raise exception 'Set a limit or choose unlimited'; end if;
  update public.gym_limit_overrides set revoked_at = now() where gym_id = p_gym and resource_key = p_resource and revoked_at is null;
  insert into public.gym_limit_overrides(gym_id, resource_key, limit_value, is_unlimited, reason, expires_at, created_by)
    values (p_gym, p_resource, case when p_unlimited then null else p_limit end, p_unlimited, trim(p_reason), p_expires, auth.uid()) returning id into oid;
  perform public._audit_platform('limit_override', 'gym_limit_overrides', oid, jsonb_build_object('resource', p_resource, 'limit', p_limit, 'unlimited', p_unlimited, 'reason', p_reason), p_gym);
  return oid;
end $$;
create function public.hq_revoke_limit_override(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare o public.gym_limit_overrides;
begin
  perform public._need('features');
  update public.gym_limit_overrides set revoked_at = now() where id = p_id and revoked_at is null returning * into o;
  if not found then raise exception 'Override not found'; end if;
  perform public._audit_platform('limit_override_revoked', 'gym_limit_overrides', p_id, '{}', o.gym_id);
end $$;

-- ───────────── Add-ons ─────────────
create function public.hq_save_addon(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare aid uuid := nullif(p ->> 'id', '')::uuid; r record;
begin
  perform public._need('plans');
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Add-on name is required'; end if;
  if aid is null then
    insert into public.addons(key, name, description, monthly_price, annual_price, status)
    values (lower(trim(p ->> 'key')), trim(p ->> 'name'), p ->> 'description', coalesce(nullif(p ->> 'monthly_price', '')::numeric, 0), coalesce(nullif(p ->> 'annual_price', '')::numeric, 0), coalesce(nullif(p ->> 'status', ''), 'active')) returning id into aid;
  else
    update public.addons set name = trim(p ->> 'name'), description = case when p ? 'description' then p ->> 'description' else description end, monthly_price = coalesce(nullif(p ->> 'monthly_price', '')::numeric, monthly_price),
      annual_price = coalesce(nullif(p ->> 'annual_price', '')::numeric, annual_price), status = coalesce(nullif(p ->> 'status', ''), status) where id = aid;
    if not found then raise exception 'Add-on not found'; end if;
  end if;
  if jsonb_typeof(p -> 'features') = 'array' then
    delete from public.addon_features where addon_id = aid;
    insert into public.addon_features(addon_id, feature_id) select aid, f.id from public.features f where f.key in (select jsonb_array_elements_text(p -> 'features'));
  end if;
  if jsonb_typeof(p -> 'plans') = 'array' then
    delete from public.addon_plans where addon_id = aid;
    insert into public.addon_plans(addon_id, plan_id) select aid, x::uuid from jsonb_array_elements_text(p -> 'plans') x;
  end if;
  if jsonb_typeof(p -> 'limits') = 'object' then
    delete from public.addon_limit_grants where addon_id = aid;
    for r in select key, value from jsonb_each_text(p -> 'limits') where nullif(value, '') is not null and value::bigint > 0 loop
      insert into public.addon_limit_grants(addon_id, resource_key, extra_value) values (aid, r.key, r.value::bigint);
    end loop;
  end if;
  perform public._audit_platform('addon_saved', 'addons', aid, p - 'id');
  return aid;
end $$;

-- The add-on is active at once; its price is invoiced now (kind addon) and then included in every renewal invoice until it is cancelled or expires.
create function public.hq_assign_addon(p_gym uuid, p_addon uuid, p_cycle text default 'monthly', p_expires timestamptz default null, p_price numeric default null, p_invoice boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.addons; s public.subscriptions; price numeric; gid uuid;
begin
  perform public._need('subscriptions');
  select * into a from public.addons where id = p_addon;
  if not found or a.status <> 'active' then raise exception 'Add-on not available'; end if;
  select * into s from public.subscriptions where gym_id = p_gym;
  if not found then raise exception 'This gym has no subscription'; end if;
  if not exists(select 1 from public.addon_plans where addon_id = p_addon and plan_id = s.plan_id) then raise exception 'This add-on is not available for the gym''s plan'; end if;
  if p_cycle not in ('monthly','annual') then raise exception 'Invalid billing cycle'; end if;
  if exists(select 1 from public.gym_addons where gym_id = p_gym and addon_id = p_addon and status = 'active') then raise exception 'This gym already has the add-on'; end if;
  price := coalesce(p_price, case p_cycle when 'annual' then a.annual_price else a.monthly_price end);
  insert into public.gym_addons(gym_id, addon_id, billing_cycle, price, expires_at, created_by) values (p_gym, p_addon, p_cycle, price, p_expires, auth.uid()) returning id into gid;
  if price > 0 and p_invoice then perform public._make_invoice(p_gym, s.id, 'addon', jsonb_build_array(jsonb_build_object('description', 'Add-on: ' || a.name || ' (' || p_cycle || ')', 'amount', price)), current_date, null); end if;
  perform public._hist(p_gym, s.id, 'addon_added', s.plan_id, s.plan_id, s.status, s.status, jsonb_build_object('addon', a.name, 'price', price));
  perform public._audit_platform('addon_assigned', 'gym_addons', gid, jsonb_build_object('addon', p_addon, 'price', price, 'expires', p_expires), p_gym);
  perform public._notify_gym_admins(p_gym, 'addon_added', 'Add-on activated: ' || a.name);
  return gid;
end $$;
create function public.hq_cancel_gym_addon(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare g public.gym_addons;
begin
  perform public._need('subscriptions');
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  update public.gym_addons set status = 'cancelled', cancelled_at = now() where id = p_id and status = 'active' returning * into g;
  if not found then raise exception 'Add-on not found'; end if;
  perform public._audit_platform('addon_cancelled', 'gym_addons', p_id, jsonb_build_object('reason', p_reason), g.gym_id);
end $$;

-- ───────────── Settings and staff ─────────────
create function public.hq_set_setting(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path = public as $$
declare old jsonb;
begin
  perform public._need('settings');
  if p_key = 'primary_gym_id' or not exists(select 1 from public.platform_settings where key = p_key) then raise exception 'Unknown or protected setting'; end if;
  if p_key = 'usage_thresholds' and not ((p_value ->> 'warning')::numeric > 0 and (p_value ->> 'warning')::numeric < (p_value ->> 'high')::numeric and (p_value ->> 'high')::numeric < (p_value ->> 'limit')::numeric and (p_value ->> 'limit')::numeric <= 100) then
    raise exception 'Thresholds must satisfy 0 < warning < high < limit <= 100'; end if;
  if p_key = 'onboarding_mode' and p_value #>> '{}' not in ('trial','payment') then raise exception 'onboarding_mode must be trial or payment'; end if;
  if p_key = 'proration_policy' and p_value #>> '{}' not in ('none','prorate','full') then raise exception 'proration_policy must be none, prorate or full'; end if;
  if p_key in ('upgrade_effective','downgrade_effective') and p_value #>> '{}' not in ('immediate','next_cycle') then raise exception 'Must be immediate or next_cycle'; end if;
  if p_key in ('past_due_days','grace_days','default_trial_days','renewal_invoice_days') and ((p_value #>> '{}')::int < 0 or (p_value #>> '{}')::int > 365) then raise exception 'Enter 0 to 365 days'; end if;
  if p_key in ('tax_rate_pct','max_discount_pct_staff') and ((p_value #>> '{}')::numeric < 0 or (p_value #>> '{}')::numeric > 100) then raise exception 'Enter a percentage from 0 to 100'; end if;
  select value into old from public.platform_settings where key = p_key;
  update public.platform_settings set value = p_value, updated_by = auth.uid(), updated_at = now() where key = p_key;
  perform public._audit_platform('setting_changed', 'platform_settings', null, jsonb_build_object('key', p_key, 'from', old, 'to', p_value));
end $$;

create function public.hq_grant_platform_role(p_email text, p_role text) returns void language plpgsql security definer set search_path = public as $$
declare u auth.users; pr public.profiles;
begin
  perform public._need('staff');
  if p_role not in ('owner','finance','support','analyst') then raise exception 'Invalid role'; end if;
  select * into u from auth.users where lower(email) = lower(trim(p_email));
  if not found or u.email_confirmed_at is null then raise exception 'That person must sign up and verify their email first'; end if;
  select * into pr from public.profiles where id = u.id;
  if pr.gym_id is not null then raise exception 'Accounts that belong to a gym cannot be platform staff'; end if;
  insert into public.platform_users(user_id, role, created_by) values (u.id, p_role, auth.uid()) on conflict (user_id) do update set role = excluded.role, is_active = true, updated_at = now();
  perform public._audit_platform('platform_role_granted', 'platform_users', u.id, jsonb_build_object('email', p_email, 'role', p_role));
end $$;
create function public.hq_set_platform_user(p_user uuid, p_role text, p_active boolean) returns void language plpgsql security definer set search_path = public as $$
declare t public.platform_users;
begin
  perform public._need('staff');
  select * into t from public.platform_users where user_id = p_user for update;
  if not found then raise exception 'Staff member not found'; end if;
  if p_role not in ('owner','finance','support','analyst') then raise exception 'Invalid role'; end if;
  if t.role = 'owner' and t.is_active and (p_role <> 'owner' or not p_active) and not exists(select 1 from public.platform_users where role = 'owner' and is_active and user_id <> p_user) then
    raise exception 'There must always be at least one active Platform Owner'; end if;
  update public.platform_users set role = p_role, is_active = p_active, updated_at = now() where user_id = p_user;
  perform public._audit_platform('platform_user_changed', 'platform_users', p_user, jsonb_build_object('role', p_role, 'active', p_active));
end $$;

-- ───────────── Analytics (all from real rows) ─────────────
-- MRR: for every subscription that is currently billable (active, past due, grace period, payment failed) in an ACTIVE gym:
-- plan price for its cycle (after plan discount and any live promo) / months in the cycle, x (1 - gym discount), plus active add-ons at their per-month price. Trials are excluded.
create function public._monthly_value(s public.subscriptions) returns numeric language sql stable security definer set search_path = public as $$
  select round(coalesce((select public._plan_price(p, s.billing_cycle) / case s.billing_cycle when 'annual' then 12 when 'custom' then coalesce(p.custom_billing_months, 1) else 1 end from public.plans p where p.id = s.plan_id), 0) * (1 - s.discount_pct / 100)
    + coalesce((select sum(ga.price / case ga.billing_cycle when 'annual' then 12 else 1 end) from public.gym_addons ga where ga.gym_id = s.gym_id and ga.status = 'active' and (ga.expires_at is null or ga.expires_at > now())), 0), 2) $$;

create function public.hq_dashboard() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare mrr numeric;
begin
  if not public.is_platform() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select coalesce(sum(public._monthly_value(s)), 0) into mrr from public.subscriptions s join public.gyms g on g.id = s.gym_id where g.status = 'active' and s.status in ('active','past_due','grace_period','payment_failed');
  return jsonb_build_object(
    'gyms', jsonb_build_object('total', (select count(*) from public.gyms where status <> 'archived'), 'active', (select count(*) from public.gyms where status = 'active'), 'suspended', (select count(*) from public.gyms where status = 'suspended'),
      'trial', (select count(*) from public.subscriptions s join public.gyms g on g.id = s.gym_id where s.status = 'trial' and g.status = 'active'), 'pending_applications', (select count(*) from public.gym_applications where status = 'pending')),
    'users', jsonb_build_object('clients', (select count(*) from public.user_roles where role = 'client'), 'trainers', (select count(*) from public.user_roles where role = 'trainer'), 'admins', (select count(*) from public.user_roles where role = 'admin')),
    'subscriptions_by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.subscriptions group by status) x), '{}'),
    'mrr', mrr, 'arr', mrr * 12,
    'pending_payments', jsonb_build_object('count', (select count(*) from public.saas_invoices where status = 'open'), 'total', coalesce((select sum(total) from public.saas_invoices where status = 'open'), 0)),
    'upcoming_renewals', coalesce((select jsonb_agg(x) from (select g.name as gym, g.id as gym_id, p.name as plan, s.current_period_end as renews_on, s.status from public.subscriptions s join public.gyms g on g.id = s.gym_id join public.plans p on p.id = s.plan_id
        where s.current_period_end is not null and s.current_period_end between now() and now() + interval '30 days' and s.status in ('active','past_due','grace_period') order by s.current_period_end limit 10) x), '[]'),
    'revenue_series', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'revenue', coalesce(r.v, 0)) order by m)
        from generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m
        left join (select date_trunc('month', verified_at) mm, sum(amount - refunded_amount) v from public.saas_payments where verified and status in ('succeeded','partially_refunded','refunded') group by 1) r on r.mm = m), '[]'),
    'gym_growth', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'total', (select count(*) from public.gyms where created_at < m + interval '1 month' and status <> 'archived'),
        'new', (select count(*) from public.gyms where created_at >= m and created_at < m + interval '1 month')) order by m)
        from generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m), '[]'),
    'plan_distribution', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'value', c.n) order by p.display_order) from public.plans p join (select plan_id, count(*) n from public.subscriptions group by plan_id) c on c.plan_id = p.id), '[]'),
    'recent_registrations', coalesce((select jsonb_agg(x) from (select g.id, g.name, g.created_at, g.status, p.name as plan from public.gyms g left join public.subscriptions s on s.gym_id = g.id left join public.plans p on p.id = s.plan_id order by g.created_at desc limit 8) x), '[]'),
    'recent_payments', coalesce((select jsonb_agg(x) from (select sp.id, g.name as gym, sp.amount, sp.status, sp.verified, sp.created_at from public.saas_payments sp join public.gyms g on g.id = sp.gym_id order by sp.created_at desc limit 8) x), '[]'),
    'recent_activity', coalesce((select jsonb_agg(x) from (select a.action, a.entity, a.created_at, g.name as gym from public.audit_logs a left join public.gyms g on g.id = a.gym_id where a.actor_id in (select user_id from public.platform_users) order by a.created_at desc limit 10) x), '[]'));
end $$;

create function public.hq_plan_analytics(p_from date, p_to date, p_plan uuid default null, p_gym uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._need('analytics', false);
  return jsonb_build_object(
    'per_plan', coalesce((select jsonb_agg(x order by x.display_order) from (
      select p.id, p.name, p.display_order,
        (select count(*) from public.subscriptions s where s.plan_id = p.id and (p_gym is null or s.gym_id = p_gym)) as gyms,
        (select count(*) from public.subscriptions s where s.plan_id = p.id and s.status = 'active' and (p_gym is null or s.gym_id = p_gym)) as active_subscriptions,
        (select coalesce(sum(public._monthly_value(s)), 0) from public.subscriptions s where s.plan_id = p.id and s.status in ('active','past_due','grace_period','payment_failed') and (p_gym is null or s.gym_id = p_gym)) as mrr,
        (select coalesce(sum(sp.amount - sp.refunded_amount), 0) from public.saas_payments sp join public.saas_invoices i on i.id = sp.invoice_id where i.plan_id = p.id and i.billing_cycle = 'monthly' and sp.verified and sp.verified_at::date between p_from and p_to and (p_gym is null or sp.gym_id = p_gym)) as revenue_monthly_billing,
        (select coalesce(sum(sp.amount - sp.refunded_amount), 0) from public.saas_payments sp join public.saas_invoices i on i.id = sp.invoice_id where i.plan_id = p.id and i.billing_cycle = 'annual' and sp.verified and sp.verified_at::date between p_from and p_to and (p_gym is null or sp.gym_id = p_gym)) as revenue_annual_billing
      from public.plans p where p_plan is null or p.id = p_plan) x), '[]'),
    'events', jsonb_build_object(
      'upgrades', (select count(*) from public.subscription_history h where h.event = 'plan_changed' and h.details ->> 'direction' = 'upgrade' and h.created_at::date between p_from and p_to and (p_gym is null or h.gym_id = p_gym) and (p_plan is null or h.to_plan_id = p_plan)),
      'downgrades', (select count(*) from public.subscription_history h where h.event = 'plan_changed' and h.details ->> 'direction' = 'downgrade' and h.created_at::date between p_from and p_to and (p_gym is null or h.gym_id = p_gym) and (p_plan is null or h.to_plan_id = p_plan)),
      'cancellations', (select count(*) from public.subscription_history h where h.event in ('cancelled','cancel_scheduled') and h.created_at::date between p_from and p_to and (p_gym is null or h.gym_id = p_gym) and (p_plan is null or h.from_plan_id = p_plan)),
      'trials_started', (select count(*) from public.subscription_history h where h.event = 'trial_started' and h.created_at::date between p_from and p_to and (p_gym is null or h.gym_id = p_gym) and (p_plan is null or h.to_plan_id = p_plan)),
      'trial_conversions', (select count(*) from public.subscription_history h where h.event = 'trial_converted' and h.created_at::date between p_from and p_to and (p_gym is null or h.gym_id = p_gym) and (p_plan is null or h.to_plan_id = p_plan)),
      'addon_subscriptions', (select count(*) from public.gym_addons ga where ga.created_at::date between p_from and p_to and (p_gym is null or ga.gym_id = p_gym)),
      'addon_revenue', (select coalesce(sum(sp.amount - sp.refunded_amount), 0) from public.saas_payments sp join public.saas_invoices i on i.id = sp.invoice_id where i.kind = 'addon' and sp.verified and sp.verified_at::date between p_from and p_to and (p_gym is null or sp.gym_id = p_gym))),
    'revenue_series', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'revenue', coalesce(r.v, 0)) order by m)
      from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') m
      left join (select date_trunc('month', sp.verified_at) mm, sum(sp.amount - sp.refunded_amount) v from public.saas_payments sp left join public.saas_invoices i on i.id = sp.invoice_id
                 where sp.verified and (p_gym is null or sp.gym_id = p_gym) and (p_plan is null or i.plan_id = p_plan) group by 1) r on r.mm = m), '[]'),
    'subscription_growth', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'new', coalesce(r.v, 0)) order by m)
      from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') m
      left join (select date_trunc('month', h.created_at) mm, count(*) v from public.subscription_history h where h.event in ('subscription_started','trial_started') and (p_gym is null or h.gym_id = p_gym) and (p_plan is null or h.to_plan_id = p_plan) group by 1) r on r.mm = m), '[]'));
end $$;

-- Adoption = gyms on a plan that ENABLE a feature vs gyms that have actually created data for it.
create function public.hq_feature_adoption() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare acc jsonb := '[]'; r record; m record; using_n int;
begin
  perform public._need('analytics', false);
  for r in select p.id as plan_id, p.name as plan_name, f.key, f.name as feature_name, (select count(*) from public.subscriptions s where s.plan_id = p.id and public.gym_has_feature(s.gym_id, f.key)) as enabled_n
           from public.plans p join public.plan_features pf on pf.plan_id = p.id and pf.enabled join public.features f on f.id = pf.feature_id where p.status <> 'archived' loop
    select * into m from (values
      ('tracking.water','water_logs'),('tracking.sleep','sleep_logs'),('tracking.steps','step_logs'),('tracking.weight','weight_logs'),('tracking.measurements','body_measurements'),
      ('workouts.plans','workout_plans'),('workouts.tracking','workout_completions'),('nutrition.plans','meal_plans'),('nutrition.meals','food_items'),('nutrition.food_logging','meal_logs'),
      ('attendance.qr_checkin','attendance_records'),('clients.history','trainer_notes'),('management.calendar','gym_events'),('management.payments','payments'),
      ('communication.reminders','reminder_schedules'),('reports.daily','daily_reports'),('clients.memberships','client_memberships')) as t(k, tbl) where t.k = r.key;
    using_n := null;
    if found then
      execute format('select count(distinct t.gym_id) from public.%I t join public.subscriptions s on s.gym_id = t.gym_id where s.plan_id = $1', m.tbl) into using_n using r.plan_id;
    end if;
    acc := acc || jsonb_build_object('plan', r.plan_name, 'feature', r.feature_name, 'key', r.key, 'gyms_enabled', r.enabled_n, 'gyms_using', using_n);
  end loop;
  return acc;
end $$;

create function public.hq_usage_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare th jsonb := public._setting('usage_thresholds'); acc jsonb := '[]'; g record; r record; lim record; used numeric; pct numeric;
begin
  perform public._need('analytics', false);
  for g in select gy.id, gy.name, p.name as plan from public.gyms gy left join public.subscriptions s on s.gym_id = gy.id left join public.plans p on p.id = s.plan_id where gy.status <> 'archived' order by gy.name loop
    for r in select key, name from public.limit_resources order by sort loop
      select * into lim from public.gym_limit(g.id, r.key);
      used := public.gym_used(g.id, r.key);
      pct := case when lim.is_unlimited then 0 when coalesce(lim.limit_value, 0) = 0 then case when used > 0 then 100 else 0 end else round(used * 100 / lim.limit_value, 1) end;
      acc := acc || jsonb_build_object('gym_id', g.id, 'gym', g.name, 'plan', g.plan, 'resource', r.key, 'resource_name', r.name, 'used', used, 'limit', lim.limit_value, 'unlimited', lim.is_unlimited, 'source', lim.source, 'pct', pct,
        'level', case when lim.is_unlimited then 'ok' when pct >= (th ->> 'limit')::numeric then 'limit' when pct >= (th ->> 'high')::numeric then 'high' when pct >= (th ->> 'warning')::numeric then 'warning' else 'ok' end);
    end loop;
  end loop;
  return acc;
end $$;

create function public.hq_gym_detail(p_gym uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._need('gyms', false);
  return jsonb_build_object(
    'gym', (select to_jsonb(g) from public.gyms g where g.id = p_gym),
    'subscription', (select to_jsonb(s) || jsonb_build_object('plan_name', p.name, 'plan_key', p.key, 'entitled', public.sub_entitled(p_gym)) from public.subscriptions s join public.plans p on p.id = s.plan_id where s.gym_id = p_gym),
    'addons', coalesce((select jsonb_agg(jsonb_build_object('id', ga.id, 'name', a.name, 'status', ga.status, 'price', ga.price, 'cycle', ga.billing_cycle, 'expires_at', ga.expires_at)) from public.gym_addons ga join public.addons a on a.id = ga.addon_id where ga.gym_id = p_gym), '[]'),
    'features', coalesce((select jsonb_object_agg(feature_key, source) from public.gym_effective_features(p_gym)), '{}'),
    'overrides', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'feature_id', o.feature_id, 'feature', f.name, 'enabled', o.enabled, 'reason', o.reason, 'starts_at', o.starts_at, 'expires_at', o.expires_at) order by o.created_at desc)
        from public.gym_feature_overrides o join public.features f on f.id = o.feature_id where o.gym_id = p_gym and o.revoked_at is null), '[]'),
    'limit_overrides', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'resource', o.resource_key, 'limit', o.limit_value, 'unlimited', o.is_unlimited, 'reason', o.reason, 'expires_at', o.expires_at)) from public.gym_limit_overrides o where o.gym_id = p_gym and o.revoked_at is null), '[]'),
    'usage', coalesce((select jsonb_object_agg(r.key, jsonb_build_object('used', public.gym_used(p_gym, r.key), 'limit', l.limit_value, 'unlimited', l.is_unlimited, 'source', l.source)) from public.limit_resources r cross join lateral public.gym_limit(p_gym, r.key) l), '{}'),
    'users', jsonb_build_object('admins', (select count(*) from public.user_roles where gym_id = p_gym and role = 'admin'), 'trainers', (select count(*) from public.user_roles where gym_id = p_gym and role = 'trainer'), 'clients', (select count(*) from public.user_roles where gym_id = p_gym and role = 'client')),
    'history', coalesce((select jsonb_agg(x) from (select event, from_status, to_status, details, created_at from public.subscription_history where gym_id = p_gym order by created_at desc limit 50) x), '[]'));
end $$;

-- ───────────── Grants ─────────────
-- Permission checks happen INSIDE each function (_need / is_admin), so granting EXECUTE to authenticated does not give anyone access.
grant execute on function
  public.hq_review_application(uuid, text, text, uuid, text, int, boolean), public.hq_create_gym(jsonb), public.hq_set_gym_status(uuid, text, text), public.hq_update_gym(uuid, jsonb),
  public.hq_set_account_status(uuid, public.approval_status, text), public.hq_assign_plan(uuid, uuid, text, text, int, boolean), public.preview_plan_change(uuid, uuid, text),
  public.hq_change_plan(uuid, uuid, text, text, text, boolean), public.hq_extend_subscription(uuid, int, text), public.hq_renew_subscription(uuid, boolean, text),
  public.hq_cancel_subscription(uuid, text, boolean), public.hq_suspend_subscription(uuid, text), public.hq_reactivate_subscription(uuid, text), public.hq_assign_trial(uuid, uuid, int),
  public.hq_set_billing_cycle(uuid, text), public.hq_apply_discount(uuid, numeric, text), public.hq_handle_request(uuid, boolean, text, boolean),
  public.hq_record_payment(uuid, numeric, text, text, text), public.hq_refund_payment(uuid, numeric, text), public.hq_void_invoice(uuid, text),
  public.hq_save_plan(jsonb), public.hq_duplicate_plan(uuid, text, text), public.hq_set_plan_status(uuid, text), public.hq_save_feature(jsonb),
  public.hq_set_feature_override(uuid, uuid, boolean, text, timestamptz, timestamptz), public.hq_extend_feature_override(uuid, timestamptz), public.hq_restore_feature_defaults(uuid, uuid),
  public.hq_set_limit_override(uuid, text, bigint, boolean, text, timestamptz), public.hq_revoke_limit_override(uuid), public.hq_save_addon(jsonb),
  public.hq_assign_addon(uuid, uuid, text, timestamptz, numeric, boolean), public.hq_cancel_gym_addon(uuid, text), public.hq_set_setting(text, jsonb),
  public.hq_grant_platform_role(text, text), public.hq_set_platform_user(uuid, text, boolean), public.hq_dashboard(), public.hq_plan_analytics(date, date, uuid, uuid),
  public.hq_feature_adoption(), public.hq_usage_overview(), public.hq_gym_detail(uuid),
  public.submit_gym_application(jsonb), public.redeem_gym_invite(text), public.request_subscription_change(text, uuid, uuid, text, text) to authenticated;
grant execute on function public.record_gateway_payment(text, text, text, uuid, numeric, text, text, boolean, text, jsonb), public.run_subscription_jobs() to service_role;

-- Revenue summary. "Collected" = verified AND succeeded payments, net of recorded refunds. Pending, unverified and failed payments are never counted.
create function public.hq_billing_summary() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.platform_can('billing') or public.platform_can('analytics')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'collected_total', coalesce((select sum(amount - refunded_amount) from public.saas_payments where verified and status in ('succeeded','partially_refunded','refunded')), 0),
    'collected_month', coalesce((select sum(amount - refunded_amount) from public.saas_payments where verified and status in ('succeeded','partially_refunded','refunded') and verified_at >= date_trunc('month', now())), 0),
    'refunded_total', coalesce((select sum(amount) from public.saas_refunds where status = 'processed'), 0),
    'outstanding', coalesce((select sum(total) from public.saas_invoices where status = 'open'), 0),
    'outstanding_count', (select count(*) from public.saas_invoices where status = 'open'),
    'overdue_count', (select count(*) from public.saas_invoices where status = 'open' and due_on < current_date),
    'failed_30d', (select count(*) from public.saas_payments where status = 'failed' and created_at > now() - interval '30 days'),
    'unverified_count', (select count(*) from public.saas_payments where status = 'pending' or (status = 'succeeded' and not verified)));
end $$;
grant execute on function public.hq_billing_summary() to authenticated;
