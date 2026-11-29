-- Multi-gym SaaS scenarios: tenancy, feature enforcement, overrides, limits, plan changes, lifecycle, billing, add-ons, security.
-- Run against a LOCAL/TEST Supabase database AFTER migrations 0001-0008, and run supabase/tests/scenarios.sql too (existing Admin/Trainer/Client behaviour):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/saas_scenarios.sql
-- Everything runs in one transaction that is rolled back. Each check prints PASS or aborts with FAILED.
-- STATUS: written but NOT EXECUTED (no Postgres was available when authored). Expect to fix small mistakes on the first real run.
begin;
create schema t;
grant usage on schema t to public;
create function t.as_user(u uuid) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', u::text, true); execute 'set local role authenticated'; end $$;
create function t.as_anon() returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true); execute 'set local role anon'; end $$;
create function t.as_super() returns void language plpgsql as $$ begin
  execute 'reset role'; perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true); end $$;
create function t.id(n text) returns uuid language sql immutable as $$ select case n
  when 'P' then '00000000-0000-0000-0000-0000000000f1' when 'FIN' then '00000000-0000-0000-0000-0000000000f2' when 'A' then '00000000-0000-0000-0000-0000000000a1'
  when 'CA' then '00000000-0000-0000-0000-0000000000c1' when 'BO' then '00000000-0000-0000-0000-0000000000e1' when 'CB' then '00000000-0000-0000-0000-0000000000d1'
  when 'CB2' then '00000000-0000-0000-0000-0000000000d2' end::uuid $$;
create function t.gym() returns uuid language sql stable as $$ select id from public.gyms where slug = 'test-gym-b' $$;
create function t.plan(k text) returns uuid language sql stable as $$ select id from public.plans where key = k $$;
create function t.feat(k text) returns uuid language sql stable as $$ select id from public.features where key = k $$;
create function t.ok(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAILED: %', m; end if; raise notice 'PASS: %', m; end $$;
create function t.fails(sql text, m text) returns void language plpgsql as $$ begin
  begin execute sql; exception when others then raise notice 'PASS: % (%)', m, sqlerrm; return; end; raise exception 'FAILED (no error raised): %', m; end $$;
grant execute on all functions in schema t to public;

insert into auth.users(id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'platform@test.dev', now(), '{"full_name":"Platform Owner","signup_kind":"platform"}'),
 ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'finance@test.dev', now(), '{"full_name":"Finance","signup_kind":"platform"}'),
 ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin-a@test.dev', now(), '{"full_name":"Admin A"}'),
 ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client-a@test.dev', now(), '{"full_name":"Client A"}'),
 ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner-b@test.dev', now(), '{"full_name":"Owner B","signup_kind":"gym_owner"}');

-- Gym A is the existing gym (first tenant). Bootstrap its admin and one client server-side, exactly as the original setup did.
update public.profiles set approval_status = 'approved' where id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1');
insert into public.user_roles values ('00000000-0000-0000-0000-0000000000a1', 'admin'), ('00000000-0000-0000-0000-0000000000c1', 'client');
insert into public.platform_users(user_id, role) values ('00000000-0000-0000-0000-0000000000f1', 'owner'), ('00000000-0000-0000-0000-0000000000f2', 'finance');


-- ───────────── 1. catalog and the existing gym's migration ─────────────
do $$ begin
  perform t.ok((select count(*) from public.plans where key in ('starter','growth','professional','enterprise')) = 4, 'four default plans exist');
  perform t.ok((select count(*) from public.plan_limits where plan_id = t.plan('starter')) = (select count(*) from public.limit_resources), 'every plan has an explicit row per limit resource');
  perform t.ok((select count(*) from public.profiles where gym_id is null and id not in (t.id('P'), t.id('FIN'), t.id('BO'))) = 0, 'every pre-existing profile belongs to a gym');
  perform t.ok((select status from public.subscriptions where gym_id = public.primary_gym_id()) = 'active' and (select plan_id from public.subscriptions where gym_id = public.primary_gym_id()) = t.plan('enterprise'), 'existing gym is tenant 1 on Enterprise');
  perform t.ok(public.gym_has_feature(public.primary_gym_id(), 'tracking.sleep') and public.gym_has_feature(public.primary_gym_id(), 'reports.pdf_export'), 'existing gym keeps every feature');
  perform t.ok(not exists(select 1 from public.platform_users where user_id = t.id('BO')), 'a gym-owner sign-up gets no platform role');
  perform t.ok((select gym_id from public.profiles where id = t.id('BO')) is null, 'a gym-owner account has no gym until approved');
end $$;

-- ───────────── 2. a gym admin has no platform powers ─────────────
do $$ begin
  perform t.as_user(t.id('A'));
  perform t.fails($q$select public.hq_save_plan('{"key":"hack","name":"Hack"}')$q$, 'gym admin cannot create plans');
  perform t.fails($q$select public.hq_grant_platform_role('admin-a@test.dev','owner')$q$, 'gym admin cannot grant platform roles');
  perform t.fails($q$select public.hq_set_setting('grace_days', '99')$q$, 'gym admin cannot change platform settings');
  perform t.fails($q$select public.hq_dashboard()$q$, 'gym admin cannot open the HQ dashboard data');
  perform t.ok((select count(*) from public.platform_users) = 0, 'gym admin cannot read platform staff');
  perform t.ok((select count(*) from public.subscriptions) = 1, 'gym admin can read only their own subscription');
  perform t.as_super();
end $$;

-- ───────────── 3. plans: create, edit, features and limits ─────────────
do $$ declare tiny uuid; begin
  perform t.as_user(t.id('P'));
  tiny := public.hq_save_plan(jsonb_build_object('key','tiny','name','Tiny','monthly_price',100,'annual_price',1000,'features', jsonb_build_array('workouts.plans','clients.profiles','clients.registration'),
    'limits', jsonb_build_object('clients', jsonb_build_object('limit', 1), 'trainers', jsonb_build_object('limit', 1), 'admins', jsonb_build_object('limit', 2), 'storage_mb', jsonb_build_object('limit', 10),
      'report_exports_month', jsonb_build_object('limit', 1), 'notifications_month', jsonb_build_object('limit', 5))));
  perform t.ok((select monthly_price from public.plans where id = tiny) = 100, 'plan created with a price');
  perform public.hq_save_plan(jsonb_build_object('id', tiny, 'name','Tiny','monthly_price',150));
  perform t.ok((select monthly_price from public.plans where id = tiny) = 150, 'plan price edited');
  perform t.ok((select (details -> 'monthly_price' ->> 0)::numeric from public.audit_logs where action = 'plan_saved' and entity_id = tiny order by created_at desc limit 1) = 100, 'price change is audited with the old value');
  perform t.ok((select count(*) from public.plan_features where plan_id = tiny) = 3, 'enabled features are stored per plan');
  perform t.fails($q$select public.hq_save_plan('{"name":"Bad","key":"bad-one","features":["no.such_feature"]}')$q$, 'unknown feature keys are rejected');
  perform t.fails($q$select public.hq_save_plan('{"name":"Bad2","key":"bad-two","monthly_price":-5}')$q$, 'negative prices are rejected');
  perform public.hq_save_plan('{"key":"hidden-x","name":"Hidden","is_public":false,"monthly_price":1,"annual_price":1}');
  perform public.hq_duplicate_plan(t.plan('growth'), 'Growth copy', 'growth-copy');
  perform t.ok((select status from public.plans where key = 'growth-copy') = 'inactive', 'a duplicated plan starts inactive');
  perform public.hq_set_plan_status(t.plan('growth-copy'), 'archived');
  perform t.ok((select status from public.plans where key = 'growth-copy') = 'archived', 'a plan can be archived');
  perform t.as_user(t.id('FIN'));
  perform t.fails($q$select public.hq_save_plan('{"name":"Fin","key":"fin-plan"}')$q$, 'finance role cannot manage plans');
  perform t.as_super();
end $$;

-- ───────────── 4. onboarding: HQ registers gym B, the owner redeems the invite ─────────────
do $$ declare r jsonb; code text; begin
  perform t.as_user(t.id('P'));
  r := public.hq_create_gym(jsonb_build_object('name','Test Gym B','owner_email','owner-b@test.dev','owner_name','Owner B','plan_id', t.plan('starter'),'mode','active','billing_cycle','monthly'));
  code := r ->> 'invite_code';
  perform t.ok(t.gym() is not null and (select slug from public.gyms where id = t.gym()) = 'test-gym-b', 'gym created with a generated code');
  perform t.ok((select count(*) from public.exercise_categories where gym_id = t.gym()) = 5, 'a new gym gets the default exercise categories');
  perform t.as_user(t.id('A'));
  perform t.fails(format($q$select public.redeem_gym_invite(%L)$q$, code), 'an existing gym admin cannot redeem an invite');
  perform t.as_user(t.id('BO'));
  perform t.fails($q$select public.redeem_gym_invite('not-a-real-code')$q$, 'a wrong invite code is refused');
  perform public.redeem_gym_invite(code);
  perform t.ok(public.my_role() = 'admin' and public.my_gym() = t.gym(), 'the owner becomes admin of the new gym only');
  perform t.fails(format($q$select public.redeem_gym_invite(%L)$q$, code), 'an invite works once');
  perform t.as_super();
  insert into auth.users(id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
    (t.id('CB'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client-b@test.dev', now(), '{"full_name":"Client B","gym_slug":"test-gym-b"}'),
    (t.id('CB2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client-b2@test.dev', now(), '{"full_name":"Client B2","gym_slug":"test-gym-b"}');
  perform t.ok((select gym_id from public.profiles where id = t.id('CB')) = t.gym(), 'sign-up with a gym code lands in that gym');
  perform t.ok((select gym_id from public.profiles where id = t.id('CA')) = public.primary_gym_id(), 'sign-up without a code lands in the original gym');
  perform t.as_user(t.id('BO')); perform public.review_account(t.id('CB'), 'approved'); perform t.as_super();
  perform t.fails($q$insert into auth.users(id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000d9', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@test.dev', now(), '{"gym_slug":"no-such-gym"}')$q$, 'sign-up with an unknown gym code is refused');
end $$;

-- ───────────── 5. cross-gym isolation ─────────────
do $$ begin
  perform t.as_user(t.id('A'));
  perform t.ok((select count(*) from public.profiles where gym_id = t.gym()) = 0, 'gym A admin sees none of gym B profiles');
  perform t.fails($q$select public.review_account('00000000-0000-0000-0000-0000000000d2', 'approved')$q$, 'gym A admin cannot approve a gym B account');
  perform t.ok((select count(*) from public.subscriptions where gym_id = t.gym()) = 0, 'gym A admin cannot read gym B subscription');
  perform t.ok((select count(*) from public.exercise_categories where gym_id = t.gym()) = 0, 'gym A admin cannot read gym B library');
  perform t.ok((select count(*) from public.saas_invoices where gym_id = t.gym()) = 0, 'gym A admin cannot read gym B invoices');
  perform t.as_user(t.id('BO'));
  perform t.ok((select count(*) from public.profiles where gym_id = public.primary_gym_id()) = 0, 'gym B admin sees none of gym A profiles');
  perform t.ok((select count(*) from public.profiles) = (select count(*) from public.profiles where gym_id = t.gym()), 'gym B admin sees only gym B profiles');
  perform t.fails($q$update public.profiles set gym_id = public.primary_gym_id() where id = '00000000-0000-0000-0000-0000000000d1'$q$, 'a gym admin cannot move a user to another gym');
  perform t.fails($q$insert into public.payments(client_id, amount_inr, method) values ('00000000-0000-0000-0000-0000000000c1', 100, 'cash')$q$, 'gym B admin cannot record a payment for a gym A client');
  perform t.fails($q$select public.admin_assign_trainer('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000d1', 'x')$q$, 'gym B admin cannot assign across gyms');
  perform t.as_user(t.id('CB'));
  perform t.ok((select count(*) from public.trainer_directory) = 0, 'the trainer directory only lists the client''s own gym');
  perform t.as_super();
end $$;

-- ───────────── 6. dynamic features, enforced by RLS and RPCs, not only the UI ─────────────
do $$ begin
  perform t.ok(public.gym_has_feature(t.gym(), 'workouts.plans') and not public.gym_has_feature(t.gym(), 'tracking.sleep'), 'a Starter gym has workouts and lacks sleep tracking');
  perform t.as_user(t.id('CB'));
  perform t.ok(((public.my_features() -> 'features') ? 'workouts.plans') and not ((public.my_features() -> 'features') ? 'tracking.sleep'), 'my_features reports exactly the permitted features');
  perform t.ok((public.my_features() -> 'features') ? 'dashboard.main', 'core features are always present');
  perform t.fails($q$insert into public.sleep_logs(client_id, sleep_date, bedtime, wake_time) values ('00000000-0000-0000-0000-0000000000d1', current_date, now() - interval '8 hours', now())$q$, 'the backend blocks a feature the plan lacks');
  perform t.ok((select count(*) from public.sleep_logs) = 0, 'restricted tables return no rows');
  perform t.fails($q$select public.rotate_qr_token('in')$q$, 'a client cannot use trainer QR functions');
  perform t.as_user(t.id('CA'));
  perform t.ok(public.has_feature('tracking.sleep'), 'gym A (Enterprise) has the feature');
  perform t.as_super();
end $$;

-- ───────────── 7. gym-specific overrides ─────────────
do $$ declare oid uuid; begin
  perform t.as_user(t.id('P'));
  oid := public.hq_set_feature_override(t.gym(), t.feat('tracking.sleep'), true, 'Pilot for sleep tracking', null, now() + interval '30 days');
  perform t.ok(public.gym_has_feature(t.gym(), 'tracking.sleep'), 'an override enables a feature the plan lacks');
  perform t.ok((select source from public.gym_effective_features(t.gym()) where feature_key = 'tracking.sleep') = 'override', 'the source is reported as override');
  perform t.fails(format($q$select public.hq_set_feature_override(%L, %L, true, '', null, null)$q$, t.gym(), t.feat('tracking.sleep')), 'an override needs a reason');
  perform public.hq_extend_feature_override((select id from public.gym_feature_overrides where gym_id = t.gym() and revoked_at is null limit 1), now() + interval '60 days');
  perform t.ok((select expires_at from public.gym_feature_overrides where gym_id = t.gym() and revoked_at is null limit 1) > now() + interval '59 days', 'access can be extended');
  perform t.as_super();
  update public.gym_feature_overrides set starts_at = now() - interval '2 days', expires_at = now() - interval '1 day' where gym_id = t.gym();
  perform t.ok(not public.gym_has_feature(t.gym(), 'tracking.sleep'), 'an expired override stops applying');
  perform t.as_user(t.id('P'));
  perform public.hq_set_feature_override(t.gym(), t.feat('workouts.plans'), false, 'Test disable', null, null);
  perform t.ok(not public.gym_has_feature(t.gym(), 'workouts.plans'), 'an override can disable a plan feature for one gym');
  perform t.ok(public.gym_has_feature(public.primary_gym_id(), 'workouts.plans'), 'the override did not touch gym A');
  perform public.hq_restore_feature_defaults(t.gym());
  perform t.ok(public.gym_has_feature(t.gym(), 'workouts.plans') and not public.gym_has_feature(t.gym(), 'tracking.sleep'), 'restoring defaults returns the plan permissions');
  perform t.ok((select count(*) from public.gym_feature_overrides where gym_id = t.gym()) >= 2, 'override history is kept (revoked, not deleted)');
  perform t.fails(format($q$select public.hq_set_feature_override(%L, %L, false, 'x', null, null)$q$, t.gym(), t.feat('dashboard.main')), 'core features cannot be overridden off');
  perform public.hq_save_feature(jsonb_build_object('id', t.feat('tracking.sleep'), 'is_globally_enabled', false));
  perform t.ok(not public.gym_has_feature(public.primary_gym_id(), 'tracking.sleep'), 'a global switch-off beats everything, even Enterprise');
  perform public.hq_save_feature(jsonb_build_object('id', t.feat('tracking.sleep'), 'is_globally_enabled', true));
  perform t.as_super();
end $$;

-- ───────────── 8. upgrade; gym A is untouched by gym B's changes ─────────────
do $$ declare before jsonb; after jsonb; pv jsonb; begin
  perform t.as_user(t.id('CA')); before := public.my_features(); perform t.as_super();
  perform t.as_user(t.id('P'));
  pv := public.preview_plan_change(t.gym(), t.plan('growth'), 'monthly');
  perform t.ok(jsonb_array_length(pv -> 'features_gained') > 0 and jsonb_array_length(pv -> 'features_lost') = 0 and pv ->> 'direction' = 'upgrade', 'the upgrade preview lists gained features and none lost');
  perform public.hq_change_plan(t.gym(), t.plan('growth'), 'monthly', 'immediate', 'test upgrade', false);
  perform t.ok(public.gym_has_feature(t.gym(), 'tracking.sleep'), 'an upgrade enables newly included features');
  perform t.ok(exists(select 1 from public.subscription_history where gym_id = t.gym() and event = 'plan_changed' and details ->> 'direction' = 'upgrade'), 'the upgrade is recorded in history');
  perform t.as_user(t.id('CA')); after := public.my_features(); perform t.as_super();
  perform t.ok((before - 'limits') = (after - 'limits'), 'changing gym B''s plan did not change gym A''s features or subscription');
  perform t.fails($q$update public.subscription_history set event = 'edited'$q$, 'history cannot be edited');
  perform t.fails($q$delete from public.subscription_history$q$, 'history cannot be deleted');
end $$;

-- ───────────── 9. downgrade and usage limits ─────────────
do $$ declare pv jsonb; begin
  perform t.as_user(t.id('P'));
  pv := public.preview_plan_change(t.gym(), t.plan('tiny'), 'monthly');
  perform t.ok((pv ->> 'requires_acknowledgement')::boolean and jsonb_array_length(pv -> 'features_lost') > 0, 'a downgrade preview warns about lost features');
  perform t.fails(format($q$select public.hq_change_plan(%L, %L, 'monthly', 'immediate', 'x', false)$q$, t.gym(), t.plan('tiny')), 'a downgrade needs acknowledgement');
  perform public.hq_change_plan(t.gym(), t.plan('tiny'), 'monthly', 'immediate', 'acknowledged downgrade', true);
  perform t.as_super();
  perform t.ok(not public.gym_has_feature(t.gym(), 'tracking.sleep'), 'a downgrade removes features that are no longer included');
  perform t.ok((select count(*) from public.profiles where gym_id = t.gym()) = 3, 'a downgrade deleted no accounts');
  -- the Tiny plan allows 1 client and gym B already has 1: only NEW additions are blocked
  update public.profiles set email_verified = true where id = t.id('CB2');
  perform t.as_user(t.id('BO'));
  perform t.fails($q$select public.review_account('00000000-0000-0000-0000-0000000000d2', 'approved')$q$, 'the plan limit blocks adding a client beyond the limit');
  perform t.ok((select count(*) from public.profiles where id = t.id('CB2')) = 1, 'the blocked account still exists (pending)');
  perform t.ok((public.my_features() -> 'limits' -> 'clients' ->> 'level') = 'limit', 'usage reports the limit as reached');
  perform t.ok(public.my_role() = 'admin', 'reaching one limit does not block unrelated functionality');
  perform t.as_super();
  update public.plan_limits set limit_value = 0 where plan_id = t.plan('tiny') and resource_key = 'clients';
end $$;

-- exceeded limits are reported in the preview of a further downgrade
do $$ declare pv jsonb; begin
  perform t.as_user(t.id('P'));
  perform public.hq_change_plan(t.gym(), t.plan('growth'), 'monthly', 'immediate', 'back up', false);
  perform t.as_super();
  update public.plan_limits set limit_value = 0 where plan_id = t.plan('tiny') and resource_key = 'clients';
  perform t.as_user(t.id('P'));
  pv := public.preview_plan_change(t.gym(), t.plan('tiny'), 'monthly');
  perform t.ok(jsonb_array_length(pv -> 'limits_exceeded') > 0, 'the preview lists limits the current usage would exceed');
  perform t.as_super();
end $$;

-- ───────────── 10. billing: renewal, verified payments, revenue ─────────────
do $$ declare inv uuid; amt numeric; before numeric; after numeric; per_before timestamptz; pid uuid; res text; begin
  perform t.as_user(t.id('FIN'));
  perform t.fails(format($q$select public.hq_cancel_subscription(%L, 'x', true)$q$, t.gym()), 'finance role cannot cancel subscriptions');
  perform t.as_user(t.id('P'));
  inv := public.hq_renew_subscription(t.gym(), false, null);
  amt := (select total from public.saas_invoices where id = inv);
  perform t.ok(amt > 0 and (select status from public.saas_invoices where id = inv) = 'open', 'renewal issues an open invoice');
  before := (public.hq_billing_summary() ->> 'collected_total')::numeric;
  per_before := (select current_period_end from public.subscriptions where gym_id = t.gym());
  perform t.as_super();
  perform t.ok(public.record_gateway_payment('razorpay', 'evt_1', 'payment.captured', inv, amt + 1, 'pay_1', 'ord_1', true, null, '{}') = 'amount_mismatch', 'a payment with the wrong amount is not accepted');
  perform t.ok((select status from public.saas_invoices where id = inv) = 'open', 'a mismatched payment does not pay the invoice');
  perform t.as_user(t.id('P'));
  perform t.ok((public.hq_billing_summary() ->> 'collected_total')::numeric = before, 'unverified or mismatched payments are not counted as revenue');
  perform t.as_super();
  res := public.record_gateway_payment('razorpay', 'evt_2', 'payment.captured', inv, amt, 'pay_2', 'ord_2', true, null, '{}');
  perform t.ok(res = 'paid' and (select status from public.saas_invoices where id = inv) = 'paid', 'a verified gateway payment pays the invoice');
  perform t.ok((select current_period_end from public.subscriptions where gym_id = t.gym()) > per_before, 'paying extends the subscription period');
  perform t.ok(public.record_gateway_payment('razorpay', 'evt_2', 'payment.captured', inv, amt, 'pay_2', 'ord_2', true, null, '{}') = 'duplicate', 'replaying a webhook event is ignored');
  perform t.as_user(t.id('P'));
  after := (public.hq_billing_summary() ->> 'collected_total')::numeric;
  perform t.ok(after - before = amt, 'only the verified payment counts as collected revenue');
  pid := (select id from public.saas_payments where gateway_payment_id = 'pay_2');
  perform public.hq_refund_payment(pid, 10, 'test refund');
  perform t.ok((public.hq_billing_summary() ->> 'collected_total')::numeric = after - 10, 'refunds reduce collected revenue');
  perform t.fails(format($q$select public.hq_refund_payment(%L, 999999, 'too much')$q$, pid), 'a refund cannot exceed the payment');
  -- failed payment on a fresh invoice
  inv := public.hq_renew_subscription(t.gym(), false, null);
  perform t.as_super();
  perform t.ok(public.record_gateway_payment('razorpay', 'evt_3', 'payment.failed', inv, 0, 'pay_3', 'ord_3', false, 'card declined', '{}') = 'failed', 'a failed payment is recorded');
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'payment_failed' and public.gym_has_feature(t.gym(), 'tracking.sleep'), 'payment_failed keeps access during the grace window');
  perform t.as_user(t.id('P'));
  perform public.hq_record_payment(inv, (select total from public.saas_invoices where id = inv), 'bank_transfer', 'UTR123', null);
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'active', 'a verified payment restores the subscription to active');
  perform t.fails(format($q$select public.hq_record_payment(%L, 10, 'bank_transfer', 'UTR124', null)$q$, inv), 'a paid invoice cannot be paid again');
  perform t.as_super();
end $$;

-- ───────────── 11. lifecycle: past due, grace period, expiry, recovery ─────────────
do $$ declare inv uuid; begin
  perform t.as_super();
  update public.saas_invoices set status = 'void' where gym_id = t.gym() and status = 'open';
  update public.subscriptions set status = 'active', current_period_end = now() - interval '1 hour', auto_renew = true, grace_ends_at = null, cancel_at_period_end = false where gym_id = t.gym();
  perform public.run_subscription_jobs();
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'past_due' and public.gym_has_feature(t.gym(), 'tracking.sleep'), 'an unpaid period becomes Past due and access continues');
  update public.subscriptions set current_period_end = now() - interval '4 days', grace_ends_at = now() + interval '3 days' where gym_id = t.gym();
  perform public.run_subscription_jobs();
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'grace_period' and public.gym_has_feature(t.gym(), 'tracking.sleep'), 'the Grace period keeps access');
  update public.subscriptions set grace_ends_at = now() - interval '1 minute' where gym_id = t.gym();
  perform public.run_subscription_jobs();
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'expired', 'the grace period ends in Expired');
  perform t.ok(not public.gym_has_feature(t.gym(), 'tracking.sleep') and not public.gym_has_feature(t.gym(), 'workouts.plans'), 'an expired gym has no paid features');
  perform t.ok(public.gym_has_feature(t.gym(), 'dashboard.main'), 'an expired gym keeps core features');
  perform t.as_user(t.id('BO'));
  perform t.ok(public.my_role() = 'admin' and (select count(*) from public.profiles) = 3, 'an expired gym keeps its accounts and data');
  perform t.ok((select (limit_value) from public.gym_limit(t.gym(), 'clients')) = 0, 'an expired gym cannot add more users');
  perform t.as_user(t.id('P'));
  perform public.hq_reactivate_subscription(t.gym(), 'test');
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'pending_payment', 'reactivating an expired subscription asks for payment');
  inv := (select id from public.saas_invoices where gym_id = t.gym() and status = 'open' order by issued_at desc limit 1);
  perform public.hq_record_payment(inv, (select total from public.saas_invoices where id = inv), 'upi', 'UPI777', null);
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'active' and public.gym_has_feature(t.gym(), 'tracking.sleep'), 'payment restores access');
  perform public.hq_extend_subscription(t.gym(), 5, 'goodwill');
  perform public.hq_cancel_subscription(t.gym(), 'testing', true);
  perform t.ok((select cancel_at_period_end from public.subscriptions where gym_id = t.gym()), 'cancellation can wait for the period end');
  perform public.hq_cancel_subscription(t.gym(), 'testing now', false);
  perform t.ok((select status from public.subscriptions where gym_id = t.gym()) = 'cancelled' and not public.gym_has_feature(t.gym(), 'tracking.sleep'), 'an immediate cancellation restricts plan features');
  perform public.hq_reactivate_subscription(t.gym(), 'back');
  perform public.hq_suspend_subscription(t.gym(), 'testing suspension');
  perform t.ok(not public.gym_has_feature(t.gym(), 'tracking.sleep'), 'a suspended subscription restricts plan features');
  perform public.hq_reactivate_subscription(t.gym(), 'back');
  perform t.as_super();
  perform t.ok(exists(select 1 from public.subscription_history where gym_id = t.gym() and event = 'cancelled') and exists(select 1 from public.subscription_history where gym_id = t.gym() and event = 'suspended'), 'every lifecycle change is in the history');
end $$;

-- ───────────── 12. add-ons ─────────────
do $$ declare ao uuid; base bigint; begin
  perform t.as_super();
  update public.subscriptions set status = 'active', current_period_end = now() + interval '20 days' where gym_id = t.gym();
  perform t.as_user(t.id('P'));
  perform t.ok(not public.gym_has_feature(t.gym(), 'communication.whatsapp'), 'the Growth plan lacks WhatsApp notifications');
  ao := public.hq_assign_addon(t.gym(), (select id from public.addons where key = 'whatsapp-notifications'), 'monthly', null, null, true);
  perform t.ok(public.gym_has_feature(t.gym(), 'communication.whatsapp'), 'an add-on unlocks its feature');
  perform t.ok(exists(select 1 from public.saas_invoices where gym_id = t.gym() and kind = 'addon' and status = 'open'), 'an add-on is invoiced');
  perform t.fails(format($q$select public.hq_assign_addon(%L, %L, 'monthly', null, null, true)$q$, t.gym(), (select id from public.addons where key = 'whatsapp-notifications')), 'the same add-on cannot be added twice');
  base := (select limit_value from public.gym_limit(t.gym(), 'clients'));
  perform public.hq_assign_addon(t.gym(), (select id from public.addons where key = 'extra-client-capacity'), 'monthly', null, 0, false);
  perform t.ok((select limit_value from public.gym_limit(t.gym(), 'clients')) = base + 100, 'a capacity add-on raises the limit');
  perform t.as_super();
  update public.gym_addons set expires_at = now() - interval '1 minute' where id = ao;
  perform t.ok(not public.gym_has_feature(t.gym(), 'communication.whatsapp'), 'an expired add-on stops granting its feature immediately');
  perform public.run_subscription_jobs();
  perform t.ok((select status from public.gym_addons where id = ao) = 'expired', 'the lifecycle job marks the add-on expired');
  perform t.as_user(t.id('P'));
  perform t.fails(format($q$select public.hq_assign_addon(%L, %L, 'monthly', null, null, true)$q$, public.primary_gym_id(), (select id from public.addons where key = 'whatsapp-notifications')), 'an add-on that is not eligible for the plan is refused (Enterprise)');
  perform t.as_super();
end $$;

-- ───────────── 13. suspension and role security ─────────────
do $$ declare rid uuid; begin
  perform t.as_user(t.id('P')); perform public.hq_set_gym_status(t.gym(), 'suspended', 'test'); perform t.as_super();
  perform t.as_user(t.id('BO'));
  perform t.ok(public.my_role() is null and not public.has_feature('dashboard.main'), 'a suspended gym loses all access, core features included');
  perform t.ok((select count(*) from public.profiles) = 1, 'a suspended gym''s admin can read only their own account');
  perform t.as_user(t.id('P')); perform public.hq_set_gym_status(t.gym(), 'active', null); perform t.as_super();
  perform t.fails($q$select public.hq_set_gym_status(public.primary_gym_id(), 'archived', 'x')$q$, 'a non-platform session cannot archive gyms');
  perform t.as_user(t.id('P'));
  perform t.fails($q$select public.hq_set_gym_status(public.primary_gym_id(), 'archived', 'x')$q$, 'the first tenant cannot be archived');
  perform t.as_user(t.id('BO'));
  update public.subscriptions set plan_id = (select id from public.plans where key = 'enterprise') where gym_id = t.gym();
  perform t.as_super();
  perform t.ok((select plan_id from public.subscriptions where gym_id = t.gym()) = t.plan('growth'), 'a gym admin cannot change their own plan');
  perform t.as_user(t.id('BO'));
  perform t.fails(format($q$insert into public.gym_feature_overrides(gym_id, feature_id, enabled, reason) values (%L, %L, true, 'self')$q$, t.gym(), t.feat('tracking.sleep')), 'a gym admin cannot grant themselves a feature');
  perform t.fails(format($q$insert into public.gym_addons(gym_id, addon_id, price) values (%L, %L, 0)$q$, t.gym(), (select id from public.addons limit 1)), 'a gym admin cannot grant themselves an add-on');
  perform t.fails($q$select public.hq_change_plan(public.my_gym(), (select id from public.plans where key = 'enterprise'), 'monthly', 'immediate', 'x', true)$q$, 'a gym admin cannot call plan-change functions');
  rid := public.request_subscription_change('upgrade', t.plan('enterprise'), null, 'annual', 'please');
  perform t.ok(rid is not null, 'a gym admin can REQUEST an upgrade');
  perform t.as_user(t.id('CB'));
  perform t.ok((select count(*) from public.subscriptions) = 0 and (select count(*) from public.saas_invoices) = 0, 'a client cannot see subscription or invoices');
  perform t.fails($q$select public.request_subscription_change('upgrade', (select id from public.plans where key = 'enterprise'), null, null, null)$q$, 'a client cannot request subscription changes');
  perform t.as_user(t.id('P'));
  perform public.hq_handle_request(rid, true, 'approved', true);
  perform t.as_super();
  perform t.ok((select plan_id from public.subscriptions where gym_id = t.gym()) = t.plan('enterprise'), 'approving a request applies the change');
  perform t.as_user(t.id('FIN'));
  perform t.fails($q$update public.platform_users set role = 'owner'$q$, 'staff roles cannot be edited with a plain update');
  perform t.fails($q$select public.hq_set_platform_user('00000000-0000-0000-0000-0000000000f1', 'analyst', true)$q$, 'only an owner can change staff');
  perform t.as_user(t.id('P'));
  perform t.fails($q$select public.hq_set_platform_user('00000000-0000-0000-0000-0000000000f1', 'analyst', true)$q$, 'the last Platform Owner cannot be demoted');
  perform t.as_super();
end $$;

-- ───────────── 14. public pricing exposes nothing internal ─────────────
do $$ declare pp jsonb; begin
  perform t.as_anon();
  pp := public.public_pricing();
  perform t.ok(jsonb_array_length(pp -> 'plans') >= 4, 'public pricing lists the public plans');
  perform t.ok(not exists(select 1 from jsonb_array_elements(pp -> 'plans') p where p ->> 'key' = 'hidden-x'), 'a hidden plan is not on the public page');
  perform t.ok(not exists(select 1 from jsonb_array_elements(pp -> 'features') f where f ->> 'key' = 'dashboard.main'), 'core and internal features are not listed publicly');
  perform t.ok((select count(*) from public.plans) = 0 and (select count(*) from public.subscriptions) = 0, 'anonymous visitors cannot read the plan or subscription tables');
  perform t.ok(public.public_gym_info('test-gym-b') ->> 'name' = 'Test Gym B' and public.public_gym_info('no-such-gym') is null, 'the gym-code lookup reveals only the gym name');
  perform t.fails($q$select public.hq_dashboard()$q$, 'anonymous visitors cannot call HQ functions');
  perform t.fails($q$select public.my_features()$q$, 'anonymous visitors cannot call my_features');
  perform t.as_super();
end $$;

-- ───────────── 15. usage monitoring ─────────────
do $$ declare u jsonb; begin
  perform t.as_user(t.id('P'));
  u := public.hq_usage_overview();
  perform t.ok(jsonb_array_length(u) >= 12, 'usage overview covers every gym and resource');
  perform t.ok(exists(select 1 from jsonb_array_elements(u) x where x ->> 'gym' = 'Test Gym B' and x ->> 'resource' = 'clients'), 'usage includes gym B clients');
  perform t.as_super();
  perform public.refresh_gym_usage(t.gym());
  perform t.ok((select used from public.gym_usage where gym_id = t.gym() and resource_key = 'clients') >= 1, 'usage snapshot is refreshed');
end $$;

select 'SaaS scenarios finished: every check above printed PASS' as result;
rollback;
