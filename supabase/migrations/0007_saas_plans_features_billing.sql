-- FORGE FITNESS 0007: plans, features, subscriptions, add-ons, billing, usage, support (FORGE HQ platform layer, part 2 of 3).
-- Requires 0006. STATUS: written but NOT executed (no Postgres was available when authored).
-- Plan names, prices and limits seeded here are PLACEHOLDER DEFAULTS so the system is usable on day one. Edit every one of them in FORGE HQ.
-- Nothing in the application hardcodes a plan, a price, a limit or a feature assignment: it is all rows in these tables.

-- ───────────── Platform configuration (all editable from FORGE HQ > Settings) ─────────────
insert into public.platform_settings(key, value) values
  ('onboarding_mode', '"trial"'),                 -- "trial" = new gyms start on a free trial; "payment" = they must pay first
  ('gym_approval_required', 'true'),              -- false = approved automatically on application
  ('default_trial_days', '14'),
  ('past_due_days', '3'),                         -- after a period ends unpaid: Past Due for this many days (access continues) ...
  ('grace_days', '7'),                            -- ... then Grace Period for this many days (access continues, warnings shown) ... then Expired
  ('usage_thresholds', '{"warning":75,"high":90,"limit":100}'),
  ('tax_rate_pct', '0'),                          -- platform default; a plan can override. Set your real GST/VAT rate here.
  ('tax_label', '"GST"'),
  ('currency', '"INR"'),
  ('renewal_invoice_days', '7'),                  -- renewal invoice is created this many days before the period ends
  ('proration_policy', '"none"'),                 -- none | prorate | full   (see hq_change_plan)
  ('upgrade_effective', '"immediate"'),           -- immediate | next_cycle
  ('downgrade_effective', '"next_cycle"'),
  ('max_discount_pct_staff', '20'),               -- non-owner staff may apply discounts up to this percentage
  ('entitled_statuses', '["trial","active","past_due","grace_period","payment_failed"]'),
  ('platform_info', '{"name":"FORGE FITNESS","support_email":"","payment_instructions":""}')
on conflict (key) do nothing;

-- ───────────── Feature catalog ─────────────
create table public.feature_categories (id uuid primary key default gen_random_uuid(), key text not null unique, name text not null, sort int not null default 0);
create table public.features (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z_]+\.[a-z0-9_]+$'),
  name text not null, description text,
  category_id uuid not null references public.feature_categories(id),
  is_core boolean not null default false,              -- core features are available to every active gym whatever the plan
  is_globally_enabled boolean not null default true,   -- master switch: off = unavailable to every gym, overrides included
  public_listing boolean not null default true,        -- may appear on the public pricing comparison
  is_internal boolean not null default false,          -- never shown outside FORGE HQ
  sort int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.limit_resources (key text primary key, name text not null, unit text not null default 'count', description text, sort int not null default 0);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$'),
  name text not null check (char_length(trim(name)) between 2 and 80),
  description text, category text not null default 'standard',
  display_order int not null default 0,
  is_recommended boolean not null default false,
  is_public boolean not null default true,
  status text not null default 'active' check (status in ('active','inactive','archived')),
  currency text not null default 'INR',
  monthly_price numeric(12,2) not null default 0 check (monthly_price >= 0),
  annual_price numeric(12,2) not null default 0 check (annual_price >= 0),
  billing_cycles text[] not null default '{monthly,annual}',
  custom_billing_months int check (custom_billing_months is null or custom_billing_months > 0),
  trial_days int not null default 0 check (trial_days >= 0),
  setup_fee numeric(12,2) not null default 0 check (setup_fee >= 0),
  discount_pct numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  promo_monthly_price numeric(12,2) check (promo_monthly_price is null or promo_monthly_price >= 0),
  promo_annual_price numeric(12,2) check (promo_annual_price is null or promo_annual_price >= 0),
  promo_starts_on date, promo_ends_on date,
  tax_rate_pct numeric(5,2) check (tax_rate_pct is null or tax_rate_pct between 0 and 100),   -- null = platform default
  renewal_rule text not null default 'auto' check (renewal_rule in ('auto','manual')),
  support_level text not null default 'standard',
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.plan_features (
  plan_id uuid not null references public.plans(id) on delete cascade,
  feature_id uuid not null references public.features(id) on delete cascade,
  enabled boolean not null default true,
  primary key (plan_id, feature_id)
);
create index plan_features_feature on public.plan_features(feature_id);
-- Unlimited is an explicit flag, never a big number. A plan with no row for a resource allows none of it.
create table public.plan_limits (
  plan_id uuid not null references public.plans(id) on delete cascade,
  resource_key text not null references public.limit_resources(key),
  limit_value bigint check (limit_value is null or limit_value >= 0),
  is_unlimited boolean not null default false,
  primary key (plan_id, resource_key),
  check (is_unlimited or limit_value is not null)
);

-- ───────────── Subscriptions (one current row per gym; every change is also appended to subscription_history) ─────────────
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null unique references public.gyms(id),
  plan_id uuid not null references public.plans(id),
  status text not null check (status in ('trial','active','pending_payment','payment_failed','past_due','grace_period','expired','suspended','cancelled')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly','annual','custom')),
  started_at timestamptz not null default now(),
  trial_ends_at timestamptz,
  current_period_start timestamptz, current_period_end timestamptz,   -- null period end = no end date (complimentary)
  grace_ends_at timestamptz,
  auto_renew boolean not null default true,
  cancel_at_period_end boolean not null default false,
  cancelled_at timestamptz, cancellation_reason text,
  suspended_at timestamptz, suspended_reason text,
  discount_pct numeric(5,2) not null default 0 check (discount_pct between 0 and 100), discount_reason text,
  pending_plan_id uuid references public.plans(id), pending_cycle text, pending_change_at timestamptz,
  last_failed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index subscriptions_plan on public.subscriptions(plan_id);
create index subscriptions_status_end on public.subscriptions(status, current_period_end);

create table public.subscription_history (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id),
  subscription_id uuid references public.subscriptions(id),
  event text not null,
  from_plan_id uuid references public.plans(id), to_plan_id uuid references public.plans(id),
  from_status text, to_status text,
  details jsonb not null default '{}',
  actor_id uuid, created_at timestamptz not null default now()
);
create index subscription_history_gym on public.subscription_history(gym_id, created_at desc);
create function public.block_history_edit() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name; end $$;
create trigger no_edit before update or delete on public.subscription_history for each row execute function public.block_history_edit();

-- ───────────── Gym-specific overrides, add-ons ─────────────
create table public.gym_feature_overrides (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  feature_id uuid not null references public.features(id) on delete cascade,
  enabled boolean not null,
  reason text not null check (char_length(trim(reason)) > 0),
  starts_at timestamptz not null default now(), expires_at timestamptz,
  created_by uuid, revoked_at timestamptz, revoked_by uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (expires_at is null or expires_at > starts_at)
);
create index gym_feature_overrides_lookup on public.gym_feature_overrides(gym_id, feature_id) where revoked_at is null;
create table public.gym_limit_overrides (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  resource_key text not null references public.limit_resources(key),
  limit_value bigint check (limit_value is null or limit_value >= 0), is_unlimited boolean not null default false,
  reason text not null check (char_length(trim(reason)) > 0),
  starts_at timestamptz not null default now(), expires_at timestamptz,
  created_by uuid, revoked_at timestamptz, created_at timestamptz not null default now(),
  check (is_unlimited or limit_value is not null)
);
create index gym_limit_overrides_lookup on public.gym_limit_overrides(gym_id, resource_key) where revoked_at is null;

create table public.addons (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$'),
  name text not null, description text,
  monthly_price numeric(12,2) not null default 0 check (monthly_price >= 0), annual_price numeric(12,2) not null default 0 check (annual_price >= 0),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.addon_plans (addon_id uuid not null references public.addons(id) on delete cascade, plan_id uuid not null references public.plans(id) on delete cascade, primary key (addon_id, plan_id));   -- eligibility
create table public.addon_features (addon_id uuid not null references public.addons(id) on delete cascade, feature_id uuid not null references public.features(id) on delete cascade, primary key (addon_id, feature_id));
create table public.addon_limit_grants (addon_id uuid not null references public.addons(id) on delete cascade, resource_key text not null references public.limit_resources(key), extra_value bigint not null check (extra_value > 0), primary key (addon_id, resource_key));
create table public.gym_addons (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  addon_id uuid not null references public.addons(id),
  status text not null default 'active' check (status in ('active','cancelled','expired')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly','annual')),
  price numeric(12,2) not null default 0 check (price >= 0),
  starts_at timestamptz not null default now(), expires_at timestamptz,
  created_by uuid, cancelled_at timestamptz, created_at timestamptz not null default now()
);
create unique index one_active_addon_per_gym on public.gym_addons(gym_id, addon_id) where status = 'active';

-- ───────────── SaaS billing (FORGE FITNESS revenue). Deliberately separate from public.payments, which holds a gym's OWN client payments. ─────────────
create sequence public.saas_invoice_seq start 1001;
create table public.saas_invoices (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id),
  subscription_id uuid references public.subscriptions(id),
  number text not null unique default ('INV-' || nextval('public.saas_invoice_seq')),
  kind text not null default 'subscription' check (kind in ('subscription','addon','plan_change','setup','other')),
  period_start date, period_end date,
  currency text not null default 'INR',
  subtotal numeric(12,2) not null default 0, discount numeric(12,2) not null default 0, tax numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0 check (total >= 0),
  status text not null default 'open' check (status in ('draft','open','paid','void','uncollectible')),
  due_on date, issued_at timestamptz not null default now(), paid_at timestamptz,
  lines jsonb not null default '[]', notes text, created_by uuid, created_at timestamptz not null default now()
);
create index saas_invoices_gym on public.saas_invoices(gym_id, issued_at desc);
create index saas_invoices_status on public.saas_invoices(status, due_on);
create table public.saas_payments (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id),
  invoice_id uuid references public.saas_invoices(id),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'INR',
  status text not null default 'pending' check (status in ('pending','succeeded','failed','refunded','partially_refunded')),
  method text not null default 'gateway' check (method in ('gateway','bank_transfer','upi','cash','other')),
  gateway text, gateway_order_id text, gateway_payment_id text,
  verified boolean not null default false, verified_at timestamptz, verified_by uuid,   -- ONLY verified + succeeded counts as collected revenue
  failure_reason text, refunded_amount numeric(12,2) not null default 0 check (refunded_amount >= 0),
  note text, recorded_by uuid, created_at timestamptz not null default now()
);
create unique index saas_payments_gateway_ref on public.saas_payments(gateway, gateway_payment_id) where gateway_payment_id is not null;
create index saas_payments_gym on public.saas_payments(gym_id, created_at desc);
create table public.saas_refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.saas_payments(id), gym_id uuid not null references public.gyms(id),
  amount numeric(12,2) not null check (amount > 0), reason text not null, gateway_refund_id text,
  status text not null default 'processed' check (status in ('pending','processed','failed')),
  created_by uuid, created_at timestamptz not null default now()
);
create table public.billing_events (          -- idempotency log for gateway webhooks
  id uuid primary key default gen_random_uuid(),
  provider text not null, event_id text not null, event_type text, payload jsonb, result text,
  created_at timestamptz not null default now(), unique (provider, event_id)
);
create table public.billing_adjustments (     -- positive = extra charge, negative = credit
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id), subscription_id uuid references public.subscriptions(id), invoice_id uuid references public.saas_invoices(id),
  kind text not null check (kind in ('proration_charge','proration_credit','discount','credit','setup_fee','manual')),
  amount numeric(12,2) not null, reason text, applied_invoice_id uuid references public.saas_invoices(id),
  created_by uuid, created_at timestamptz not null default now()
);

-- ───────────── Usage ─────────────
create table public.usage_events (id bigint generated always as identity primary key, gym_id uuid not null references public.gyms(id), resource_key text not null references public.limit_resources(key), qty int not null default 1, created_by uuid, created_at timestamptz not null default now());
create index usage_events_lookup on public.usage_events(gym_id, resource_key, created_at);
create table public.gym_usage (gym_id uuid not null references public.gyms(id) on delete cascade, resource_key text not null references public.limit_resources(key), used numeric(14,2) not null default 0, updated_at timestamptz not null default now(), primary key (gym_id, resource_key));
create table public.gym_entitlement_version (gym_id uuid primary key references public.gyms(id) on delete cascade, version bigint not null default 1, updated_at timestamptz not null default now());

-- ───────────── Requests, onboarding, support, announcements, security ─────────────
create table public.subscription_requests (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id),
  kind text not null check (kind in ('upgrade','downgrade','change_plan','addon','cancel','other')),
  target_plan_id uuid references public.plans(id), target_addon_id uuid references public.addons(id), billing_cycle text,
  note text, status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  requested_by uuid, handled_by uuid, handled_at timestamptz, response text, created_at timestamptz not null default now()
);
create table public.gym_applications (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.profiles(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  gym_name text not null, legal_name text, owner_name text not null, owner_email text not null, owner_phone text,
  address text, city text, state text, country text default 'India', postal_code text, gst_number text, website text,
  desired_slug text, plan_id uuid references public.plans(id), billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly','annual')),
  message text, reviewed_by uuid, reviewed_at timestamptz, rejection_reason text,
  gym_id uuid references public.gyms(id), created_at timestamptz not null default now()
);
create unique index one_pending_application on public.gym_applications(applicant_id) where status = 'pending';
create table public.gym_invites (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  email text not null, code text not null unique,
  expires_at timestamptz not null, used_at timestamptz, used_by uuid,
  created_by uuid, created_at timestamptz not null default now()
);
create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_no bigint generated always as identity,
  gym_id uuid not null references public.gyms(id),
  subject text not null check (char_length(trim(subject)) between 3 and 200),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'open' check (status in ('open','pending','resolved','closed')),
  assigned_to uuid, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), closed_at timestamptz
);
create index support_tickets_gym on public.support_tickets(gym_id, updated_at desc);
create table public.support_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  gym_id uuid not null references public.gyms(id),
  author_id uuid, is_staff boolean not null default false,
  body text not null check (char_length(trim(body)) between 1 and 5000),
  created_at timestamptz not null default now()
);
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 3 and 200), body text not null,
  audience text not null default 'all' check (audience in ('all','gyms','plans')),
  gym_ids uuid[] not null default '{}', plan_ids uuid[] not null default '{}',
  publish_at timestamptz not null default now(), expires_at timestamptz,
  status text not null default 'published' check (status in ('draft','published','archived')),
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.login_events (id bigint generated always as identity primary key, user_id uuid not null, gym_id uuid, role text, is_platform boolean not null default false, user_agent text, created_at timestamptz not null default now());
create index login_events_time on public.login_events(created_at desc);

do $$ declare t text; begin
  foreach t in array array['plans','features','addons','gym_feature_overrides','subscriptions','support_tickets','announcements'] loop
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
  for t in select tablename from pg_tables where schemaname = 'public' and tablename in (
    'feature_categories','features','limit_resources','plans','plan_features','plan_limits','subscriptions','subscription_history','gym_feature_overrides','gym_limit_overrides',
    'addons','addon_plans','addon_features','addon_limit_grants','gym_addons','saas_invoices','saas_payments','saas_refunds','billing_events','billing_adjustments',
    'usage_events','gym_usage','gym_entitlement_version','subscription_requests','gym_applications','gym_invites','support_tickets','support_ticket_messages','announcements','login_events') loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ───────────── Seed: feature catalog (every module that exists in the application today) ─────────────
insert into public.feature_categories(key, name, sort) values
  ('dashboard','Dashboard',10),('clients','Client management',20),('trainers','Trainer management',30),('attendance','Attendance',40),('workouts','Workout management',50),
  ('nutrition','Nutrition',60),('tracking','Fitness tracking',70),('reports','Reports',80),('communication','Communication',90),('management','Management',100),('platform','Platform',110);

insert into public.features(key, name, description, category_id, is_core, public_listing, sort)
select v.key, v.name, v.descr, (select id from public.feature_categories c where c.key = split_part(v.key, '.', 1)), v.core, not v.core, v.sort
from (values
  ('dashboard.main','Main dashboard','Role dashboards with the essential figures',true,10),
  ('dashboard.widgets_advanced','Advanced dashboard widgets','Trend charts and live panels on the admin dashboard',false,11),
  ('dashboard.business_analytics','Business analytics','Revenue analytics on the admin dashboard',false,12),
  ('clients.registration','Client registration and approvals','Client sign-up and the approval queue',false,20),
  ('clients.profiles','Client profiles','Client list, details and medical consent',false,21),
  ('clients.memberships','Client memberships','Membership plans and client membership records',false,22),
  ('clients.history','Client history','Trainer notes and the client activity history',false,23),
  ('clients.progress_tracking','Client progress tracking','Progress charts for clients and trainers',false,24),
  ('trainers.profiles','Trainer profiles','Trainer list, details and approvals',false,30),
  ('trainers.assignment','Trainer assignment','Client requests, assignments and "My clients"',false,31),
  ('trainers.transfer','Trainer transfer','Handover reports when a client changes trainer',false,32),
  ('trainers.performance','Trainer performance','Trainer performance reports',false,33),
  ('attendance.qr_checkin','QR check-in','Daily QR codes and client check-in',false,40),
  ('attendance.qr_checkout','QR check-out','Daily QR codes and client check-out',false,41),
  ('attendance.history','Attendance history','Attendance records and corrections',false,42),
  ('attendance.analytics','Attendance analytics','Attendance charts and trends',false,43),
  ('workouts.plans','Workout plans','Build and assign workout plans',false,50),
  ('workouts.exercise_library','Exercise library','Exercise catalogue',false,51),
  ('workouts.media','Exercise images and videos','Upload and view exercise media',false,52),
  ('workouts.tracking','Workout tracking','Clients log completed exercises',false,53),
  ('workouts.progress_reports','Workout progress reports','Workout completion reports',false,54),
  ('nutrition.plans','Nutrition plans','Build and assign meal plans',false,60),
  ('nutrition.meals','Meal management','Food database',false,61),
  ('nutrition.food_logging','Food logging','Clients tick off meals',false,62),
  ('nutrition.calories','Calories tracking','Calorie totals',false,63),
  ('nutrition.macros','Protein, carbohydrate and fat tracking','Macro totals',false,64),
  ('tracking.water','Water tracking','Water logs and targets',false,70),
  ('tracking.sleep','Sleep tracking','Sleep logs and targets',false,71),
  ('tracking.steps','Steps tracking','Step logs and goals',false,72),
  ('tracking.weight','Weight tracking','Weight and body-fat logs',false,73),
  ('tracking.measurements','Body measurements','Waist, chest, arms and thighs',false,74),
  ('tracking.progress_charts','Progress charts','Charts of tracked metrics',false,75),
  ('reports.basic','Basic reports','Essential admin reports',false,80),
  ('reports.advanced','Advanced reports','Trainer, progress, workout and nutrition reports',false,81),
  ('reports.daily','Daily progress reports','Automatic daily client reports',false,82),
  ('reports.pdf_export','PDF exports','Download reports as PDF',false,83),
  ('reports.csv_export','CSV exports','Download reports as CSV',false,84),
  ('communication.notifications','Notifications','In-app notifications',true,90),
  ('communication.email','Email notifications','Email delivery of notifications',false,91),
  ('communication.whatsapp','WhatsApp notifications','WhatsApp delivery of notifications',false,92),
  ('communication.reminders','Reminders','Scheduled client reminders',false,93),
  ('management.calendar','Calendar','Gym events and training sessions',false,100),
  ('management.payments','Client payments','Record and track client payments',false,101),
  ('management.enquiries','Enquiry management','Website enquiries',false,102),
  ('management.audit_history','Audit history','Who changed what',false,103),
  ('platform.subscription','Subscription and billing','View plan, usage and invoices',true,110),
  ('platform.support','Support','Contact FORGE HQ support',true,111)
) as v(key, name, descr, core, sort);

insert into public.limit_resources(key, name, unit, description, sort) values
  ('clients','Clients','count','Approved and suspended client accounts',1),
  ('trainers','Trainers','count','Approved and suspended trainer accounts',2),
  ('admins','Gym administrators','count','Gym admin accounts',3),
  ('storage_mb','Storage','MB','Files uploaded by the gym (refreshed periodically)',4),
  ('report_exports_month','Report exports per month','count','PDF and CSV downloads in the calendar month',5),
  ('notifications_month','Email and WhatsApp notifications per month','count','Queued external deliveries in the calendar month (in-app is never limited)',6);

-- Seed plans (placeholders). Growth/Professional/Enterprise feature sets are written out explicitly: nothing in code infers "everything in Starter".
insert into public.plans(key, name, description, display_order, is_recommended, monthly_price, annual_price, trial_days, support_level) values
  ('starter','Starter','Essential gym management for small gyms',10,false,999,9990,14,'Email'),
  ('growth','Growth','Advanced client management, nutrition and tracking for growing gyms',20,true,2499,24990,14,'Email and chat'),
  ('professional','Professional','Analytics, reporting and automation for established gyms',30,false,4999,49990,14,'Priority'),
  ('enterprise','Enterprise','Custom limits and advanced capabilities for large gyms',40,false,9999,99990,0,'Dedicated manager');

do $$
declare starter text[]; growth text[]; pro text[];
begin
  starter := array['clients.registration','clients.profiles','clients.memberships','trainers.profiles','trainers.assignment','attendance.qr_checkin','attendance.qr_checkout',
    'attendance.history','workouts.plans','workouts.exercise_library','workouts.tracking','reports.basic','management.payments'];
  growth := starter || array['clients.history','clients.progress_tracking','trainers.transfer','attendance.analytics','workouts.media','workouts.progress_reports',
    'nutrition.plans','nutrition.meals','nutrition.food_logging','nutrition.calories','nutrition.macros','tracking.water','tracking.sleep','tracking.steps','tracking.weight',
    'tracking.measurements','tracking.progress_charts','reports.daily','reports.csv_export','communication.email','communication.reminders','management.calendar'];
  pro := growth || array['dashboard.widgets_advanced','dashboard.business_analytics','trainers.performance','reports.advanced','reports.pdf_export','communication.whatsapp',
    'management.enquiries','management.audit_history'];
  insert into public.plan_features(plan_id, feature_id) select p.id, f.id from public.plans p join public.features f on f.key = any(starter) where p.key = 'starter';
  insert into public.plan_features(plan_id, feature_id) select p.id, f.id from public.plans p join public.features f on f.key = any(growth) where p.key = 'growth';
  insert into public.plan_features(plan_id, feature_id) select p.id, f.id from public.plans p join public.features f on f.key = any(pro) where p.key = 'professional';
  insert into public.plan_features(plan_id, feature_id) select p.id, f.id from public.plans p cross join public.features f where p.key = 'enterprise' and not f.is_core;
end $$;

insert into public.plan_limits(plan_id, resource_key, limit_value, is_unlimited)
select p.id, r.key, v.val, v.unl
from public.plans p join public.limit_resources r on true
join (values
  ('starter','clients',100,false),('starter','trainers',3,false),('starter','admins',1,false),('starter','storage_mb',1024,false),('starter','report_exports_month',50,false),('starter','notifications_month',1000,false),
  ('growth','clients',500,false),('growth','trainers',15,false),('growth','admins',3,false),('growth','storage_mb',5120,false),('growth','report_exports_month',500,false),('growth','notifications_month',10000,false),
  ('professional','clients',2000,false),('professional','trainers',50,false),('professional','admins',10,false),('professional','storage_mb',20480,false),('professional','report_exports_month',null,true),('professional','notifications_month',50000,false),
  ('enterprise','clients',null,true),('enterprise','trainers',null,true),('enterprise','admins',null,true),('enterprise','storage_mb',null,true),('enterprise','report_exports_month',null,true),('enterprise','notifications_month',null,true)
) as v(pkey, rkey, val, unl) on v.pkey = p.key and v.rkey = r.key;

insert into public.addons(key, name, description, monthly_price, annual_price) values
  ('advanced-analytics','Advanced analytics','Advanced dashboard widgets, business analytics and advanced reports',799,7990),
  ('extra-storage','Additional storage','5 GB of additional storage',299,2990),
  ('whatsapp-notifications','WhatsApp notifications','WhatsApp delivery of notifications',499,4990),
  ('extra-client-capacity','Additional client capacity','100 additional clients',499,4990);
insert into public.addon_features(addon_id, feature_id) select a.id, f.id from public.addons a join public.features f on
  (a.key = 'advanced-analytics' and f.key in ('dashboard.widgets_advanced','dashboard.business_analytics','reports.advanced')) or (a.key = 'whatsapp-notifications' and f.key = 'communication.whatsapp');
insert into public.addon_limit_grants(addon_id, resource_key, extra_value) select a.id, v.r, v.n from public.addons a join (values ('extra-storage','storage_mb',5120),('extra-client-capacity','clients',100)) v(k, r, n) on v.k = a.key;
insert into public.addon_plans(addon_id, plan_id) select a.id, p.id from public.addons a join public.plans p on
  (a.key in ('advanced-analytics','whatsapp-notifications') and p.key in ('starter','growth')) or (a.key in ('extra-storage','extra-client-capacity') and p.key in ('starter','growth','professional'));

-- ───────────── Existing gym becomes tenant #1 on the Enterprise plan ─────────────
-- Enterprise includes every feature with unlimited limits, so nothing the gym uses today disappears. It is recorded as complimentary:
-- 100% discount, no end date, no auto-renew. Change the plan in FORGE HQ whenever you decide.
insert into public.subscriptions(gym_id, plan_id, status, billing_cycle, current_period_start, current_period_end, auto_renew, discount_pct, discount_reason)
select g.id, (select id from public.plans where key = 'enterprise'), 'active', 'annual', now(), null, false, 100, 'Founding gym: complimentary'
from public.gyms g;
insert into public.subscription_history(gym_id, subscription_id, event, to_plan_id, to_status, details)
select s.gym_id, s.id, 'migrated_to_saas', s.plan_id, s.status, '{"note":"Existing gym became the first tenant"}' from public.subscriptions s;
insert into public.gym_entitlement_version(gym_id) select id from public.gyms;
insert into public.audit_logs(action, entity, entity_id, details, gym_id) select 'saas_migration', 'gyms', id, '{"plan":"enterprise"}', id from public.gyms;

-- ───────────── Entitlement service: THE single place where access is decided ─────────────
-- Precedence for a feature key k and gym g:
--   1. gym not active, or feature switched off globally           -> DENIED (nothing overrides this)
--   2. feature is core                                            -> ALLOWED
--   3. an active, unrevoked gym override (newest wins)            -> ITS VALUE (enabled or disabled)
--   4. subscription is in an entitled status AND (the plan enables it OR an active, unexpired add-on provides it) -> ALLOWED
--   5. otherwise                                                  -> DENIED
create function public.sub_entitled(g uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select s.status = any(array(select jsonb_array_elements_text(ps.value)))
                   from public.subscriptions s, public.platform_settings ps where s.gym_id = g and ps.key = 'entitled_statuses'), false) $$;

create or replace function public.gym_has_feature(g uuid, k text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when not f.is_globally_enabled then false
      when not public.gym_active(g) then false
      when f.is_core then true
      else coalesce(
        (select o.enabled from public.gym_feature_overrides o where o.gym_id = g and o.feature_id = f.id and o.revoked_at is null
           and o.starts_at <= now() and (o.expires_at is null or o.expires_at > now()) order by o.created_at desc limit 1),
        public.sub_entitled(g) and (
          exists(select 1 from public.subscriptions s join public.plan_features pf on pf.plan_id = s.plan_id and pf.enabled where s.gym_id = g and pf.feature_id = f.id)
          or exists(select 1 from public.gym_addons ga join public.addon_features af on af.addon_id = ga.addon_id
                    where ga.gym_id = g and ga.status = 'active' and (ga.expires_at is null or ga.expires_at > now()) and af.feature_id = f.id)),
        false)
    end
    from public.features f where f.key = k), false) $$;

create function public.has_any_feature(keys text[]) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(bool_or(public.has_feature(k)), false) from unnest(keys) k $$;
create function public.feature_gate(keys text[]) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_platform() or public.has_any_feature(keys) $$;

-- Allowed features of a gym with the reason they are allowed (for the UI and HQ). Uses gym_has_feature, so the two can never disagree.
create function public.gym_effective_features(g uuid) returns table(feature_key text, source text) language sql stable security definer set search_path = public as $$
  select f.key,
    case when f.is_core then 'core'
         when exists(select 1 from public.gym_feature_overrides o where o.gym_id = g and o.feature_id = f.id and o.revoked_at is null and o.enabled
                     and o.starts_at <= now() and (o.expires_at is null or o.expires_at > now())) then 'override'
         when exists(select 1 from public.subscriptions s join public.plan_features pf on pf.plan_id = s.plan_id and pf.enabled where s.gym_id = g and pf.feature_id = f.id) then 'plan'
         else 'addon' end
  from public.features f where public.gym_has_feature(g, f.key) $$;

-- ───────────── Limits ─────────────
-- Order: active gym limit override > plan limit (only while entitled) > nothing (0). Active add-on grants are added on top unless unlimited.
create function public.gym_limit(g uuid, r text) returns table(limit_value bigint, is_unlimited boolean, source text)
language plpgsql stable security definer set search_path = public as $$
declare o public.gym_limit_overrides; pl public.plan_limits; extra bigint; base bigint; unl boolean; src text;
begin
  select * into o from public.gym_limit_overrides x where x.gym_id = g and x.resource_key = r and x.revoked_at is null
    and x.starts_at <= now() and (x.expires_at is null or x.expires_at > now()) order by x.created_at desc limit 1;
  if found then base := o.limit_value; unl := o.is_unlimited; src := 'override';
  elsif public.sub_entitled(g) then
    select p2.* into pl from public.subscriptions s join public.plan_limits p2 on p2.plan_id = s.plan_id and p2.resource_key = r where s.gym_id = g;
    if found then base := pl.limit_value; unl := pl.is_unlimited; src := 'plan'; else base := 0; unl := false; src := 'none'; end if;
  else base := 0; unl := false; src := 'not_entitled'; end if;
  select coalesce(sum(a.extra_value), 0) into extra from public.gym_addons ga join public.addon_limit_grants a on a.addon_id = ga.addon_id
    where ga.gym_id = g and a.resource_key = r and ga.status = 'active' and (ga.expires_at is null or ga.expires_at > now());
  return query select case when unl then null::bigint else coalesce(base, 0) + extra end, unl, src;
end $$;

create function public.gym_used(g uuid, r text) returns numeric language plpgsql stable security definer set search_path = public as $$
begin
  return case r
    when 'clients' then (select count(*) from public.user_roles ur join public.profiles p on p.id = ur.user_id where ur.gym_id = g and ur.role = 'client' and p.approval_status <> 'rejected')
    when 'trainers' then (select count(*) from public.user_roles ur join public.profiles p on p.id = ur.user_id where ur.gym_id = g and ur.role = 'trainer' and p.approval_status <> 'rejected')
    when 'admins' then (select count(*) from public.user_roles ur join public.profiles p on p.id = ur.user_id where ur.gym_id = g and ur.role = 'admin' and p.approval_status <> 'rejected')
    when 'report_exports_month' then (select coalesce(sum(qty), 0) from public.usage_events where gym_id = g and resource_key = r and created_at >= date_trunc('month', now()))
    when 'notifications_month' then (select count(*) from public.notification_delivery_logs d where d.gym_id = g and d.created_at >= date_trunc('month', now()))
    else coalesce((select used from public.gym_usage where gym_id = g and resource_key = r), 0) end;
end $$;

-- deliveries carry their gym so monthly volume can be counted and limited
alter table public.notification_delivery_logs add column gym_id uuid references public.gyms(id);
update public.notification_delivery_logs d set gym_id = public.notification_gym(d.notification_id);
create index notification_delivery_logs_gym on public.notification_delivery_logs(gym_id, created_at);
create function public.set_delivery_gym() returns trigger language plpgsql security definer set search_path = public as $$
declare lim record;
begin
  new.gym_id := public.notification_gym(new.notification_id);
  if new.gym_id is null then return new; end if;
  select * into lim from public.gym_limit(new.gym_id, 'notifications_month');
  -- limit reached: skip the EXTERNAL delivery only. The in-app notification itself is never blocked.
  if not lim.is_unlimited and public.gym_used(new.gym_id, 'notifications_month') >= lim.limit_value then return null; end if;
  return new;
end $$;
create trigger a_delivery_gym before insert on public.notification_delivery_logs for each row execute function public.set_delivery_gym();

create function public.check_limit(g uuid, r text, add_qty int default 1) returns void language plpgsql stable security definer set search_path = public as $$
declare lim record; used numeric;
begin
  select * into lim from public.gym_limit(g, r);
  if lim.is_unlimited then return; end if;
  used := public.gym_used(g, r);
  if used + add_qty > lim.limit_value then
    raise exception 'Plan limit reached for %: % of % used. Upgrade the plan or ask FORGE HQ for more capacity.', r, used, lim.limit_value using errcode = 'P0001';
  end if;
end $$;

-- Only NEW additions are blocked, never existing data. Downgrading below current usage freezes growth but deletes nothing.
create function public.enforce_role_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.check_limit(new.gym_id, case new.role when 'client' then 'clients' when 'trainer' then 'trainers' else 'admins' end, 1);
  return new;
end $$;
create trigger c_role_limit before insert on public.user_roles for each row execute function public.enforce_role_limit();

create function public.refresh_gym_usage(g uuid) returns void language plpgsql security definer set search_path = public as $$
declare bytes numeric := 0; r record;
begin
  begin
    select coalesce(sum((o.metadata ->> 'size')::numeric), 0) into bytes from storage.objects o where
      (o.bucket_id in ('avatars','reports') and public.user_gym(public.folder_uuid(o.name)) = g)
      or (o.bucket_id = 'handover-files' and exists(select 1 from public.trainer_assignments a where a.id = public.folder_uuid(o.name) and a.gym_id = g))
      or (o.bucket_id = 'exercise-media' and exists(select 1 from public.exercises e where e.gym_id = g and (e.image_path = o.name or e.video_path = o.name)))
      or (o.bucket_id = 'food-images' and exists(select 1 from public.food_items f where f.gym_id = g and f.image_path = o.name));
  exception when others then bytes := 0;   -- storage schema unavailable (plain Postgres)
  end;
  insert into public.gym_usage(gym_id, resource_key, used) values (g, 'storage_mb', round(bytes / 1048576.0, 2))
    on conflict (gym_id, resource_key) do update set used = excluded.used, updated_at = now();
  for r in select key from public.limit_resources where key <> 'storage_mb' loop
    insert into public.gym_usage(gym_id, resource_key, used) values (g, r.key, public.gym_used(g, r.key))
      on conflict (gym_id, resource_key) do update set used = excluded.used, updated_at = now();
  end loop;
end $$;
create function public.refresh_all_gym_usage() returns void language plpgsql security definer set search_path = public as $$
declare g record;
begin for g in select id from public.gyms where status <> 'archived' loop perform public.refresh_gym_usage(g.id); end loop; end $$;

-- Storage quota check used by upload policies. It reads the cached storage figure (refreshed by cron and on demand), so enforcement can lag by one refresh interval.
create or replace function public.storage_allowed() returns boolean language plpgsql stable security definer set search_path = public as $$
declare g uuid := public.my_gym(); lim record;
begin
  if g is null then return false; end if;
  select * into lim from public.gym_limit(g, 'storage_mb');
  return lim.is_unlimited or public.gym_used(g, 'storage_mb') < lim.limit_value;
end $$;

create function public.consume_report_export(p_kind text) returns void language plpgsql security definer set search_path = public as $$
declare g uuid := public.my_gym();
begin
  if public.my_role() is null then raise exception 'Not allowed'; end if;
  if p_kind not in ('pdf','csv') then raise exception 'Invalid export type'; end if;
  perform public._require_feature(case p_kind when 'pdf' then 'reports.pdf_export' else 'reports.csv_export' end);
  perform public.check_limit(g, 'report_exports_month', 1);
  insert into public.usage_events(gym_id, resource_key, created_by) values (g, 'report_exports_month', auth.uid());
end $$;

-- ───────────── What the website needs after login (one cheap call) ─────────────
create function public.my_features() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g uuid := public.my_gym(); gy public.gyms; s public.subscriptions; p public.plans; feats jsonb; lims jsonb := '{}'; th jsonb; v bigint; r record; lim record; used numeric; pct numeric; lvl text;
begin
  if public.is_platform() then return jsonb_build_object('platform', true, 'platform_role', public.platform_role()); end if;
  if g is null then return jsonb_build_object('gym', null); end if;
  select * into gy from public.gyms where id = g;
  select * into s from public.subscriptions where gym_id = g;
  select * into p from public.plans where id = s.plan_id;
  select version into v from public.gym_entitlement_version where gym_id = g;
  select value into th from public.platform_settings where key = 'usage_thresholds';
  select coalesce(jsonb_object_agg(feature_key, source), '{}') into feats from public.gym_effective_features(g);
  for r in select key from public.limit_resources order by sort loop
    select * into lim from public.gym_limit(g, r.key);
    used := public.gym_used(g, r.key);
    pct := case when lim.is_unlimited then 0 when coalesce(lim.limit_value, 0) = 0 then 100 else round(used * 100 / lim.limit_value, 1) end;
    lvl := case when lim.is_unlimited then 'ok' when pct >= (th ->> 'limit')::numeric then 'limit' when pct >= (th ->> 'high')::numeric then 'high' when pct >= (th ->> 'warning')::numeric then 'warning' else 'ok' end;
    lims := lims || jsonb_build_object(r.key, jsonb_build_object('limit', lim.limit_value, 'unlimited', lim.is_unlimited, 'used', used, 'pct', pct, 'level', lvl));
  end loop;
  return jsonb_build_object(
    'gym', jsonb_build_object('id', gy.id, 'name', gy.name, 'slug', gy.slug, 'status', gy.status),
    'subscription', case when s.id is null then null else jsonb_build_object('status', s.status, 'plan_key', p.key, 'plan_name', p.name, 'billing_cycle', s.billing_cycle,
       'current_period_end', s.current_period_end, 'trial_ends_at', s.trial_ends_at, 'grace_ends_at', s.grace_ends_at, 'cancel_at_period_end', s.cancel_at_period_end,
       'entitled', public.sub_entitled(g)) end,
    'features', feats, 'limits', lims, 'thresholds', th, 'version', coalesce(v, 0),
    'platform', (select value from public.platform_settings where key = 'platform_info'));   -- support email and payment instructions for the gym's billing page
end $$;

-- Public pricing: ONLY public active plans and features flagged for public listing. No internal features, no gym data.
create function public.public_pricing() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'currency', (select value #>> '{}' from public.platform_settings where key = 'currency'),
    'onboarding_mode', (select value #>> '{}' from public.platform_settings where key = 'onboarding_mode'),
    'features', coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name, 'category', c.name, 'category_sort', c.sort, 'sort', f.sort) order by c.sort, f.sort)
      from public.features f join public.feature_categories c on c.id = f.category_id where f.public_listing and not f.is_internal and not f.is_core and f.is_globally_enabled), '[]'),
    'resources', coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name, 'unit', r.unit) order by r.sort) from public.limit_resources r), '[]'),
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'key', p.key, 'name', p.name, 'description', p.description, 'monthly_price', p.monthly_price, 'annual_price', p.annual_price,
        'trial_days', p.trial_days, 'is_recommended', p.is_recommended, 'support_level', p.support_level, 'billing_cycles', p.billing_cycles,
        'features', coalesce((select jsonb_agg(f.key) from public.plan_features pf join public.features f on f.id = pf.feature_id where pf.plan_id = p.id and pf.enabled and f.public_listing and not f.is_internal), '[]'),
        'limits', coalesce((select jsonb_object_agg(l.resource_key, jsonb_build_object('limit', l.limit_value, 'unlimited', l.is_unlimited)) from public.plan_limits l where l.plan_id = p.id), '{}'),
        'addons', coalesce((select jsonb_agg(jsonb_build_object('name', a.name, 'monthly_price', a.monthly_price)) from public.addon_plans ap join public.addons a on a.id = ap.addon_id where ap.plan_id = p.id and a.status = 'active'), '[]'))
      order by p.display_order) from public.plans p where p.is_public and p.status = 'active'), '[]')) $$;

-- Gym-code lookup for the sign-up page: reveals only the gym NAME and its active membership plans.
create function public.public_gym_info(p_slug text) returns jsonb language sql stable security definer set search_path = public as $$
  select case when g.id is null then null else jsonb_build_object('name', g.name, 'slug', g.slug,
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', mp.id, 'name', mp.name) order by mp.name) from public.membership_plans mp where mp.gym_id = g.id and mp.is_active), '[]')) end
  from (select 1) x left join public.gyms g on g.slug = lower(trim(p_slug)) and g.status = 'active' $$;

-- ───────────── Cache invalidation: bump a per-gym version whenever anything affecting access changes ─────────────
create function public.bump_entitlements(g uuid) returns void language sql security definer set search_path = public as $$
  insert into public.gym_entitlement_version(gym_id) values (g) on conflict (gym_id) do update set version = public.gym_entitlement_version.version + 1, updated_at = now() $$;
create function public.trg_bump_gym() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.bump_entitlements(coalesce(new.gym_id, old.gym_id)); return null; end $$;
create function public.trg_bump_plan() returns trigger language plpgsql security definer set search_path = public as $$
declare k text := case when tg_table_name = 'plans' then 'id' else 'plan_id' end; pid uuid := coalesce(to_jsonb(new) ->> k, to_jsonb(old) ->> k)::uuid;
begin perform public.bump_entitlements(s.gym_id) from public.subscriptions s where s.plan_id = pid; return null; end $$;
create function public.trg_bump_all() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.bump_entitlements(id) from public.gyms; return null; end $$;
create function public.trg_bump_addon() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.bump_entitlements(ga.gym_id) from public.gym_addons ga where ga.addon_id = coalesce(to_jsonb(new) ->> 'addon_id', to_jsonb(old) ->> 'addon_id')::uuid and ga.status = 'active'; return null; end $$;
create function public.trg_bump_gymrow() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.bump_entitlements(coalesce(new.id, old.id)); return null; end $$;
create trigger bump after insert or update or delete on public.subscriptions for each row execute function public.trg_bump_gym();
create trigger bump after insert or update or delete on public.gym_feature_overrides for each row execute function public.trg_bump_gym();
create trigger bump after insert or update or delete on public.gym_limit_overrides for each row execute function public.trg_bump_gym();
create trigger bump after insert or update or delete on public.gym_addons for each row execute function public.trg_bump_gym();
create trigger bump after insert or update or delete on public.plan_features for each row execute function public.trg_bump_plan();
create trigger bump after insert or update or delete on public.plan_limits for each row execute function public.trg_bump_plan();
create trigger bump after update on public.plans for each row execute function public.trg_bump_plan();
create trigger bump after update or delete on public.features for each statement execute function public.trg_bump_all();
create trigger bump after insert or update or delete on public.addon_features for each row execute function public.trg_bump_addon();
create trigger bump after insert or update or delete on public.addon_limit_grants for each row execute function public.trg_bump_addon();
create trigger bump after update of status on public.gyms for each row execute function public.trg_bump_gymrow();
alter publication supabase_realtime add table public.gym_entitlement_version;

-- ───────────── Support ticket message defaults, platform audit helper, announcements, login log ─────────────
create function public.set_ticket_message() returns trigger language plpgsql security definer set search_path = public as $$
begin
  select gym_id into new.gym_id from public.support_tickets where id = new.ticket_id;
  new.author_id := auth.uid(); new.is_staff := public.is_platform();
  update public.support_tickets set updated_at = now(), status = case when new.is_staff then 'pending' else 'open' end where id = new.ticket_id and status <> 'closed';
  return new;
end $$;
create trigger a_ticket_msg before insert on public.support_ticket_messages for each row execute function public.set_ticket_message();
create function public.set_ticket_defaults() returns trigger language plpgsql security definer set search_path = public as $$
begin new.created_by := auth.uid(); if not public.is_platform() then new.gym_id := public.my_gym(); new.status := 'open'; new.assigned_to := null; end if; return new; end $$;
create trigger a_ticket_defaults before insert on public.support_tickets for each row execute function public.set_ticket_defaults();
create function public.set_created_by() returns trigger language plpgsql as $$ begin new.created_by := auth.uid(); return new; end $$;
create trigger a_created_by before insert on public.announcements for each row execute function public.set_created_by();

create function public._audit_platform(p_action text, p_entity text, p_id uuid, p_details jsonb, p_gym uuid default null) returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs(actor_id, action, entity, entity_id, details, gym_id) values (auth.uid(), p_action, p_entity, p_id, p_details, p_gym) $$;
create function public.announcement_for_me(a public.announcements) returns boolean language sql stable security definer set search_path = public as $$
  select a.status = 'published' and a.publish_at <= now() and (a.expires_at is null or a.expires_at > now()) and (
    a.audience = 'all'
    or (a.audience = 'gyms' and public.my_gym() = any(a.gym_ids))
    or (a.audience = 'plans' and exists(select 1 from public.subscriptions s where s.gym_id = public.my_gym() and s.plan_id = any(a.plan_ids)))) $$;
create function public.record_login() returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.login_events(user_id, gym_id, role, is_platform, user_agent)
  values (auth.uid(), public.my_gym(), coalesce(public.my_role()::text, public.platform_role()), public.is_platform(), left(coalesce(current_setting('request.headers', true)::jsonb ->> 'user-agent', ''), 300));
end $$;

-- ───────────── RLS on the platform tables ─────────────
create policy fc_read on public.feature_categories for select to authenticated using (true);
create policy ft_read on public.features for select to authenticated using (true);
create policy lr_read on public.limit_resources for select to authenticated using (true);
create policy plans_saas_read on public.plans for select to authenticated using (
  public.platform_can('plans') or (is_public and status = 'active') or id = (select plan_id from public.subscriptions where gym_id = public.my_gym()));
create policy pf_read on public.plan_features for select to authenticated using (exists(select 1 from public.plans p where p.id = plan_id));
create policy pl_read on public.plan_limits for select to authenticated using (exists(select 1 from public.plans p where p.id = plan_id));
create policy sub_read on public.subscriptions for select using (public.admin_in(gym_id) or public.platform_can('subscriptions'));
create policy subh_read on public.subscription_history for select using (public.admin_in(gym_id) or public.platform_can('subscriptions'));
create policy gfo_read on public.gym_feature_overrides for select using (public.platform_can('features') or public.platform_can('subscriptions'));
create policy glo_read on public.gym_limit_overrides for select using (public.platform_can('features') or public.platform_can('subscriptions'));
create policy addon_read on public.addons for select to authenticated using (status = 'active' or public.platform_can('plans'));
create policy ap_read on public.addon_plans for select to authenticated using (true);
create policy af_read on public.addon_features for select to authenticated using (true);
create policy alg_read on public.addon_limit_grants for select to authenticated using (true);
create policy ga_read on public.gym_addons for select using (public.admin_in(gym_id) or public.platform_can('subscriptions'));
create policy inv_read on public.saas_invoices for select using (public.admin_in(gym_id) or public.platform_can('billing') or public.platform_can('subscriptions'));
create policy spay_read on public.saas_payments for select using (public.admin_in(gym_id) or public.platform_can('billing'));
create policy sref_read on public.saas_refunds for select using (public.admin_in(gym_id) or public.platform_can('billing'));
create policy badj_read on public.billing_adjustments for select using (public.platform_can('billing'));
create policy bev_read on public.billing_events for select using (public.platform_can('billing'));
create policy ue_read on public.usage_events for select using (public.admin_in(gym_id) or public.platform_can('analytics'));
create policy gu_read on public.gym_usage for select using (public.admin_in(gym_id) or public.platform_can('analytics'));
create policy gev_read on public.gym_entitlement_version for select using (gym_id = public.my_gym() or public.platform_can('gyms'));
create policy sr_read on public.subscription_requests for select using (public.admin_in(gym_id) or public.platform_can('subscriptions'));
create policy gapp_read on public.gym_applications for select using (applicant_id = auth.uid() or public.platform_can('gyms'));
create policy ginv_read on public.gym_invites for select using (public.platform_can('gyms'));
create policy st_read on public.support_tickets for select using (public.admin_in(gym_id) or public.platform_can('support'));
create policy st_ins on public.support_tickets for insert with check (public.admin_in(public.my_gym()) or public.platform_can('support', true));
create policy st_upd on public.support_tickets for update using (public.platform_can('support', true)) with check (public.platform_can('support', true));
create policy stm_read on public.support_ticket_messages for select using (public.admin_in(gym_id) or public.platform_can('support'));
create policy stm_ins on public.support_ticket_messages for insert with check (
  exists(select 1 from public.support_tickets t where t.id = ticket_id and t.status <> 'closed' and (public.admin_in(t.gym_id) or public.platform_can('support', true))));
create policy ann_staff on public.announcements for all using (public.platform_can('announcements')) with check (public.platform_can('announcements', true));
create policy ann_gym on public.announcements for select using (public.is_admin() and public.announcement_for_me(announcements));
create policy le_read on public.login_events for select using (public.platform_can('audit'));

-- ───────────── Backend enforcement of features: RESTRICTIVE policies, AND-ed with every existing policy ─────────────
-- A gym without the feature gets no rows and cannot write, whatever the frontend does. Platform staff are exempt (they never use these tables).
do $$ declare r record; ks text;
begin
  for r in select * from (values
    ('water_logs','{tracking.water}'),('sleep_logs','{tracking.sleep}'),('step_logs','{tracking.steps}'),('weight_logs','{tracking.weight}'),('body_measurements','{tracking.measurements}'),
    ('water_targets','{tracking.water,tracking.sleep,tracking.steps}'),
    ('workout_plans','{workouts.plans}'),('workout_plan_exercises','{workouts.plans}'),('workout_completions','{workouts.tracking}'),('workout_sessions','{workouts.tracking}'),
    ('exercises','{workouts.exercise_library,workouts.plans}'),('exercise_categories','{workouts.exercise_library,workouts.plans}'),
    ('food_items','{nutrition.meals,nutrition.plans}'),('meal_plans','{nutrition.plans}'),('meal_plan_items','{nutrition.plans}'),('meal_logs','{nutrition.food_logging}'),
    ('attendance_records','{attendance.history,attendance.qr_checkin,attendance.qr_checkout}'),('qr_attendance_tokens','{attendance.qr_checkin,attendance.qr_checkout}'),
    ('training_sessions','{management.calendar}'),('gym_events','{management.calendar}'),('trainer_notes','{clients.history}'),
    ('reminder_schedules','{communication.reminders}'),('daily_reports','{reports.daily}'),('payments','{management.payments}'),
    ('client_memberships','{clients.memberships}'),('trainer_handover_reports','{trainers.transfer}')
  ) as v(tbl, keys) loop
    execute format('create policy fg_%1$s on public.%1$I as restrictive for all using ((select public.feature_gate(%2$L::text[]))) with check ((select public.feature_gate(%2$L::text[])))', r.tbl, r.keys);
  end loop;
  -- membership plans stay readable by anonymous visitors (sign-up page); signed-in users need the feature
  create policy fg_membership_plans on public.membership_plans as restrictive for all
    using (auth.uid() is null or (select public.feature_gate('{clients.memberships}'::text[]))) with check (auth.uid() is null or (select public.feature_gate('{clients.memberships}'::text[])));
  create policy fg_contact_enquiries on public.contact_enquiries as restrictive for select using ((select public.feature_gate('{management.enquiries}'::text[])));
  create policy fg_audit_logs on public.audit_logs as restrictive for select using ((select public.feature_gate('{management.audit_history}'::text[])));
end $$;

-- ───────────── Grants ─────────────
grant execute on function public.gym_has_feature(uuid, text), public.has_any_feature(text[]), public.feature_gate(text[]), public.announcement_for_me(public.announcements) to anon, authenticated;
grant execute on function public.my_features(), public.consume_report_export(text), public.record_login(), public.storage_allowed(), public.gym_effective_features(uuid),
  public.gym_limit(uuid, text), public.gym_used(uuid, text), public.sub_entitled(uuid) to authenticated;
grant execute on function public.public_pricing(), public.public_gym_info(text) to anon, authenticated;
grant execute on function public.refresh_gym_usage(uuid), public.refresh_all_gym_usage() to service_role;
