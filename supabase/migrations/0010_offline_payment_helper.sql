-- 0010_offline_payment_helper.sql
-- Function to easily record an offline payment for a gym directly from FORGE HQ
create or replace function public.hq_record_offline_gym_payment(
  p_gym uuid,
  p_amount numeric,
  p_method text,
  p_reference text,
  p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  s public.subscriptions;
  inv uuid;
  pid uuid;
begin
  perform public._need('billing');
  if p_gym is null then raise exception 'Gym is required'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount received'; end if;
  if p_method not in ('bank_transfer','upi','cash','other') then raise exception 'Invalid method'; end if;
  if coalesce(trim(p_reference), '') = '' then raise exception 'A payment reference is required'; end if;

  -- Check if gym has an open invoice
  select id into inv from public.saas_invoices where gym_id = p_gym and status = 'open' order by issued_at desc limit 1;

  -- If no open invoice, generate a renewal invoice for subscription or create a one-off invoice
  if inv is null then
    select id into s from public.subscriptions where gym_id = p_gym and status in ('active','pending_payment','past_due','grace_period','expired') limit 1;
    if s.id is not null then
      inv := public._renewal_invoice(s.id);
    else
      inv := public._make_invoice(p_gym, null, 'one_off', jsonb_build_array(jsonb_build_object('description', coalesce(p_note, 'Offline payment recorded'), 'amount', p_amount)), current_date, current_date);
    end if;
  end if;

  perform public._audit_platform('offline_payment_recorded', 'saas_invoices', inv, jsonb_build_object('gym_id', p_gym, 'amount', p_amount, 'method', p_method, 'reference', p_reference), p_gym);
  pid := public._record_payment(inv, p_amount, p_method, 'manual', null, p_reference, true, p_note);
  return pid;
end $$;

grant execute on function public.hq_record_offline_gym_payment(uuid, numeric, text, text, text) to authenticated;
