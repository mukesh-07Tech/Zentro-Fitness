-- 0011_gym_branding_and_customization.sql
-- Add logo_url column to public.gyms
alter table public.gyms add column if not exists logo_url text;

-- Create storage bucket for gym logos if not exists
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('gym-logos', 'gym-logos', true, 5242880, array['image/jpeg','image/png','image/webp','image/svg+xml'])
on conflict (id) do update set public = true;

-- Storage policies for gym logos
create policy st_gym_logo_read on storage.objects
for select using (bucket_id = 'gym-logos');

create policy st_gym_logo_write on storage.objects
for insert with check (
  bucket_id = 'gym-logos' and (
    public.is_admin() or public.is_platform()
  )
);

create policy st_gym_logo_update on storage.objects
for update using (
  bucket_id = 'gym-logos' and (
    public.is_admin() or public.is_platform()
  )
);

create policy st_gym_logo_delete on storage.objects
for delete using (
  bucket_id = 'gym-logos' and (
    public.is_admin() or public.is_platform()
  )
);

-- RPC for gym admins to update their own gym name and logo
create or replace function public.admin_update_gym_branding(p_name text, p_logo_url text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  g uuid := public.my_gym();
begin
  if not public.is_admin() and not public.is_platform() then
    raise exception 'Only gym admins or platform owners can change gym branding' using errcode = '42501';
  end if;
  if g is null then
    raise exception 'No gym context found';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'Gym name cannot be empty';
  end if;

  update public.gyms
  set name = trim(p_name),
      logo_url = coalesce(nullif(trim(p_logo_url), ''), logo_url),
      updated_at = now()
  where id = g;

  -- Bump entitlement version so realtime updates reflect immediately
  update public.gym_entitlement_version set version = version + 1 where gym_id = g;
end $$;

grant execute on function public.admin_update_gym_branding(text, text) to authenticated;

-- Update my_features to include gym logo_url and updated name
create or replace function public.my_features() returns jsonb language plpgsql stable security definer set search_path = public as $$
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
    'gym', jsonb_build_object('id', gy.id, 'name', gy.name, 'slug', gy.slug, 'status', gy.status, 'logo_url', gy.logo_url),
    'subscription', case when s.id is null then null else jsonb_build_object('status', s.status, 'plan_key', p.key, 'plan_name', p.name, 'billing_cycle', s.billing_cycle,
       'current_period_end', s.current_period_end, 'trial_ends_at', s.trial_ends_at, 'grace_ends_at', s.grace_ends_at, 'cancel_at_period_end', s.cancel_at_period_end,
       'entitled', public.sub_entitled(g)) end,
    'features', feats, 'limits', lims, 'thresholds', th, 'version', coalesce(v, 0),
    'platform', (select value from public.platform_settings where key = 'platform_info'));
end $$;

-- Update hq_update_gym to also support logo_url
create or replace function public.hq_update_gym(p_gym uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need('gyms');
  update public.gyms set
    name = coalesce(nullif(trim(p ->> 'name'), ''), name),
    logo_url = coalesce(p ->> 'logo_url', logo_url),
    legal_name = coalesce(p ->> 'legal_name', legal_name),
    owner_name = coalesce(p ->> 'owner_name', owner_name),
    owner_email = coalesce(p ->> 'owner_email', owner_email),
    owner_phone = coalesce(p ->> 'owner_phone', owner_phone),
    address = coalesce(p ->> 'address', address),
    city = coalesce(p ->> 'city', city),
    state = coalesce(p ->> 'state', state),
    country = coalesce(p ->> 'country', country),
    postal_code = coalesce(p ->> 'postal_code', postal_code),
    gst_number = coalesce(p ->> 'gst_number', gst_number),
    website = coalesce(p ->> 'website', website),
    updated_at = now()
  where id = p_gym;
  if not found then raise exception 'Gym not found'; end if;
  update public.gym_entitlement_version set version = version + 1 where gym_id = p_gym;
  perform public._audit_platform('gym_updated', 'gyms', p_gym, p, p_gym);
end $$;
