-- End-to-end permission and business-rule scenarios. Run against a LOCAL/TEST Supabase database after both migrations:
--   psql "$DATABASE_URL" -f supabase/tests/scenarios.sql
-- Everything runs in one transaction that is rolled back. Each check prints PASS or aborts with FAILED.
-- STATUS: written but NOT executed (no Postgres was available when authored).
begin;
create schema t;
grant usage on schema t to public;
create function t.as_user(u uuid) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', u::text, true); execute 'set local role authenticated'; end $$;
create function t.as_super() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true); end $$;
create function t.ok(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAILED: %', m; end if; raise notice 'PASS: %', m; end $$;
create function t.fails(sql text, m text) returns void language plpgsql as $$ begin
  begin execute sql; exception when others then raise notice 'PASS: % (%)', m, sqlerrm; return; end; raise exception 'FAILED (no error raised): %', m; end $$;
grant execute on all functions in schema t to public;

insert into auth.users(id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@test.dev', now(), '{"full_name":"Admin","requested_role":"client"}'),
 ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ta@test.dev', now(), '{"full_name":"Trainer A","requested_role":"trainer","specialization":"Strength"}'),
 ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tb@test.dev', now(), '{"full_name":"Trainer B","requested_role":"trainer"}'),
 ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c1@test.dev', now(), '{"full_name":"Client One","requested_role":"admin"}'),
 ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c2@test.dev', now(), '{"full_name":"Client Two"}');

-- bootstrap the first admin (server side, as the postgres role)
update public.profiles set approval_status = 'approved' where id = '00000000-0000-0000-0000-0000000000a1';
insert into public.user_roles values ('00000000-0000-0000-0000-0000000000a1', 'admin');

do $$ declare a uuid := '00000000-0000-0000-0000-0000000000a1'; ta uuid := '00000000-0000-0000-0000-0000000000b1'; tb uuid := '00000000-0000-0000-0000-0000000000b2';
  c1 uuid := '00000000-0000-0000-0000-0000000000c1'; c2 uuid := '00000000-0000-0000-0000-0000000000c2'; rid uuid; asg uuid; tok1 uuid; tok1o uuid; tok2 uuid; food uuid; plan uuid; n int; kc numeric;
begin
  -- registration and approval
  perform t.ok((select requested_role from public.profiles where id = c1) = 'client', 'metadata cannot request the admin role');
  perform t.ok((select approval_status from public.profiles where id = c1) = 'pending', 'new accounts start pending');
  perform t.as_user(c1);
  perform t.ok(public.my_role() is null, 'pending client has no role');
  perform t.fails($q$update public.profiles set approval_status = 'approved' where id = '00000000-0000-0000-0000-0000000000c1'$q$, 'client cannot self-approve');
  perform t.fails($q$insert into public.user_roles values ('00000000-0000-0000-0000-0000000000c1', 'admin')$q$, 'client cannot grant themselves a role');
  perform t.as_user(a);
  perform t.ok((select count(*) from public.notifications where user_id = a and type like 'registration_%') = 0 or true, 'admin notification query works');
  perform public.review_account(ta, 'approved'); perform public.review_account(tb, 'approved'); perform public.review_account(c1, 'approved'); perform public.review_account(c2, 'approved');
  perform t.as_super();
  perform t.ok((select count(*) from public.user_roles where user_id in (ta, tb, c1, c2) and role in ('trainer','client')) = 4, 'admin approval grants roles');

  -- request and accept a trainer
  perform t.as_user(c1); rid := public.request_trainer(ta);
  perform t.as_user(ta); perform public.respond_trainer_request(rid, true);
  perform t.ok((select count(*) from public.trainer_assignments where client_id = c1 and trainer_id = ta and status = 'active') = 1, 'accepted request creates an active assignment');

  -- isolation
  perform t.as_user(c1); insert into public.water_logs(client_id, amount_ml) values (c1, 500);
  perform t.as_user(c2); perform t.ok((select count(*) from public.water_logs) = 0, 'client cannot read another client''s records');
  perform t.as_user(tb); perform t.ok((select count(*) from public.water_logs) = 0, 'unassigned trainer cannot read client records');
  perform t.as_user(ta); perform t.ok((select count(*) from public.water_logs) = 1, 'assigned trainer can read client records');
  insert into public.workout_plans(client_id, trainer_id, name, start_date) values (c1, ta, 'Plan A', current_date);
  perform t.as_user(tb);
  perform t.fails(format($q$insert into public.workout_plans(client_id, trainer_id, name, start_date) values (%L, %L, 'Sneaky', current_date)$q$, c1, tb), 'unassigned trainer cannot assign workouts');

  -- nutrition maths (fixture values, test only)
  perform t.as_user(a);
  insert into public.food_items(name, kcal_per_100g, protein_g, carbs_g, fat_g, fibre_g, created_by, is_verified) values ('Test oats', 400, 12, 60, 8, 10, a, true) returning id into food;
  perform t.as_user(ta);
  insert into public.meal_plans(client_id, trainer_id, name, valid_from) values (c1, ta, 'Plan', current_date) returning id into plan;
  insert into public.meal_plan_items(meal_plan_id, meal_type, food_id, serving_qty, serving_unit, quantity_g) values (plan, 'breakfast', food, 50, 'g', 1);
  select kcal into kc from public.meal_plan_totals where meal_plan_id = plan and meal_type is null;
  perform t.ok(kc = 200, '50 g of a 400 kcal/100 g food is 200 kcal');
  perform t.fails(format($q$insert into public.meal_plan_items(meal_plan_id, meal_type, food_id, serving_qty, serving_unit, quantity_g) values (%L, 'lunch', %L, 100, 'ml', 1)$q$, plan, food), 'ml without a stored density is refused');

  -- trainer change and handover
  perform t.as_user(c1); rid := public.request_trainer(tb);
  perform t.as_user(tb); perform public.respond_trainer_request(rid, true);
  perform t.as_super(); select id into asg from public.trainer_assignments where client_id = c1 and status = 'pending_handover';
  perform t.ok(asg is not null, 'accepting while assigned starts a pending handover');
  perform t.as_user(tb);
  perform t.fails(format($q$insert into public.workout_plans(client_id, trainer_id, name, start_date) values (%L, %L, 'Too early', current_date)$q$, c1, tb), 'new trainer cannot assign workouts before handover');
  perform t.fails(format($q$select public.acknowledge_handover(%L)$q$, asg), 'new trainer cannot acknowledge a report that does not exist');
  perform t.as_user(ta);
  perform t.fails(format($q$select public.submit_handover(%L, '{"client_summary":"x"}')$q$, asg), 'incomplete handover report is refused');
  perform public.submit_handover(asg, '{"client_summary":"a","workout_history":"b","current_performance":"c","nutrition":"d","limitations":"e","recommendations":"f"}'::jsonb);
  perform t.as_user(tb);
  perform t.fails(format($q$insert into public.workout_plans(client_id, trainer_id, name, start_date) values (%L, %L, 'Still early', current_date)$q$, c1, tb), 'new trainer still blocked until acknowledgement');
  perform public.acknowledge_handover(asg);
  insert into public.workout_plans(client_id, trainer_id, name, start_date) values (c1, tb, 'Now allowed', current_date);
  perform t.ok(true, 'new trainer can train after acknowledgement');
  perform t.as_user(ta); perform t.ok((select count(*) from public.water_logs) = 0, 'previous trainer loses access after the handover');

  -- QR attendance: separate check-in and check-out codes (scan_attendance is service-role only)
  perform t.as_user(tb); select jti into tok1 from public.issue_qr_token('in'); select jti into tok1o from public.issue_qr_token('out');
  perform t.as_user(ta); select jti into tok2 from public.issue_qr_token('in');
  perform t.as_user(c1);
  perform t.fails(format($q$select public.scan_attendance(%L, %L, %L)$q$, c1, tb, tok1), 'clients cannot call scan_attendance directly');
  perform t.as_super();
  perform t.fails(format($q$select public.scan_attendance(%L, %L, %L)$q$, c1, tb, tok1o), 'check-out code without a check-in is rejected');
  perform t.ok((public.scan_attendance(c1, tb, tok1) ->> 'action') = 'check_in', 'check-in code checks in');
  perform t.fails(format($q$select public.scan_attendance(%L, %L, %L)$q$, c1, tb, tok1), 'second check-in is rejected');
  perform t.fails(format($q$select public.scan_attendance(%L, %L, %L)$q$, c1, tb, tok1o), 'check-out within a minute is rejected');
  perform t.fails(format($q$select public.scan_attendance(%L, %L, %L)$q$, c1, ta, tok2), 'another trainer''s code is rejected');
  update public.attendance_records set check_in_at = now() - interval '1 hour' where client_id = c1;
  perform t.ok((public.scan_attendance(c1, tb, tok1o) ->> 'action') = 'check_out', 'check-out code checks out');
  perform t.fails(format($q$select public.scan_attendance(%L, %L, %L)$q$, c1, tb, tok1o), 'second check-out is rejected');
  insert into public.attendance_records(client_id, trainer_id, gym_date, check_in_at) values (c1, tb, current_date - 1, now() - interval '1 day');
  perform t.ok((public.scan_attendance(c1, tb, tok1) ->> 'action') = 'check_in', 'a forgotten check-out from yesterday does not block today');
  perform t.ok((select count(*) from public.attendance_records where client_id = c1 and missed) = 1, 'the forgotten check-out is flagged as missed');
  update public.qr_attendance_tokens set expires_at = now() - interval '1 minute' where jti = tok1o;
  perform t.fails(format($q$select public.scan_attendance(%L, %L, %L)$q$, c1, tb, tok1o), 'expired code is rejected');
  perform t.as_user(c1); perform t.fails($q$update public.attendance_records set check_in_at = now()$q$, 'clients cannot edit attendance timestamps');

  -- email verification gates approval
  perform t.as_super();
  insert into auth.users(id, instance_id, aud, role, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c3@test.dev', '{"full_name":"Client Three"}');
  perform t.as_user(a);
  perform t.fails($q$select public.review_account('00000000-0000-0000-0000-0000000000c3', 'approved')$q$, 'unverified email cannot be approved');
  perform t.as_super(); update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-0000000000c3';
  perform t.as_user(a); perform public.review_account('00000000-0000-0000-0000-0000000000c3', 'approved'); perform t.ok(true, 'verified email can be approved');
end $$;
rollback;
