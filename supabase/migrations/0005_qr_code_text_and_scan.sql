-- Migration 0005: 8-character alphanumeric code support for QR check-in & check-out
alter table public.qr_attendance_tokens add column if not exists code_text text;

create or replace function public.generate_qr_code_text() returns text
language plpgsql as $$
declare
  chars text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  res text := '';
  i int;
begin
  for i in 1..8 loop
    res := res || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  end loop;
  return res;
end $$;

-- Populate code_text for any existing tokens
update public.qr_attendance_tokens
set code_text = public.generate_qr_code_text()
where code_text is null;

-- Update issue_qr_token to generate code_text
create or replace function public.issue_qr_token(p_kind text default 'in')
returns setof public.qr_attendance_tokens
language plpgsql security definer set search_path = public as $$
declare
  d date := public.gym_today();
  new_code text := public.generate_qr_code_text();
begin
  if public.my_role() <> 'trainer' then raise exception 'Trainers only'; end if;
  if p_kind not in ('in','out') then raise exception 'Invalid code type'; end if;
  
  insert into public.qr_attendance_tokens(trainer_id, gym_date, kind, expires_at, code_text)
    values (auth.uid(), d, p_kind, ((d + 1)::timestamp at time zone 'Asia/Kolkata'), new_code)
  on conflict (trainer_id, gym_date, kind) do update
    set code_text = coalesce(public.qr_attendance_tokens.code_text, excluded.code_text);
    
  return query select * from public.qr_attendance_tokens
    where trainer_id = auth.uid() and gym_date = d and kind = p_kind;
end $$;

-- Update rotate_qr_token to assign a fresh 8-char code
create or replace function public.rotate_qr_token(p_kind text)
returns setof public.qr_attendance_tokens
language plpgsql security definer set search_path = public as $$
declare
  d date := public.gym_today();
  new_code text := public.generate_qr_code_text();
begin
  if public.my_role() <> 'trainer' then raise exception 'Trainers only'; end if;
  if p_kind not in ('in','out') then raise exception 'Invalid code type'; end if;

  delete from public.qr_attendance_tokens
    where trainer_id = auth.uid() and gym_date = d and kind = p_kind;
  perform public._audit('rotate_qr', 'qr_attendance_tokens', auth.uid(), jsonb_build_object('kind', p_kind));

  insert into public.qr_attendance_tokens(trainer_id, gym_date, kind, expires_at, code_text)
    values (auth.uid(), d, p_kind, ((d + 1)::timestamp at time zone 'Asia/Kolkata'), new_code);

  return query select * from public.qr_attendance_tokens
    where trainer_id = auth.uid() and gym_date = d and kind = p_kind;
end $$;

-- Overload client_scan_attendance to accept either 8-character code or full token text
create or replace function public.client_scan_attendance(p_token text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c_id uuid := auth.uid();
  tok public.qr_attendance_tokens;
  clean_input text := trim(p_token);
begin
  if c_id is null then raise exception 'unauthorized'; end if;
  if clean_input = '' then raise exception 'malformed'; end if;

  -- 1. Look up by 8-char alphanumeric code_text (case-insensitive for user typing convenience)
  select * into tok from public.qr_attendance_tokens
    where lower(code_text) = lower(clean_input)
      and gym_date = public.gym_today()
      and expires_at > now()
    limit 1;

  -- 2. Fallback: look up by jti uuid if given a raw UUID
  if not found and clean_input ~ '^[0-9a-fA-F-]{36}$' then
    select * into tok from public.qr_attendance_tokens
      where jti = clean_input::uuid
        and gym_date = public.gym_today()
        and expires_at > now()
      limit 1;
  end if;

  if not found then
    raise exception 'invalid_or_expired_qr';
  end if;

  return public.scan_attendance(c_id, tok.trainer_id, tok.jti);
end $$;

grant execute on function public.issue_qr_token(text), public.rotate_qr_token(text) to authenticated;
grant execute on function public.client_scan_attendance(text) to authenticated;

