-- Adds safe client RPC for QR attendance scanning when Edge Functions are not deployed
create or replace function public.client_scan_attendance(p_trainer uuid, p_jti uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c_id uuid := auth.uid();
begin
  if c_id is null then raise exception 'unauthorized'; end if;
  return public.scan_attendance(c_id, p_trainer, p_jti);
end $$;

revoke execute on function public.client_scan_attendance(uuid, uuid) from public, anon;
grant execute on function public.client_scan_attendance(uuid, uuid) to authenticated;

