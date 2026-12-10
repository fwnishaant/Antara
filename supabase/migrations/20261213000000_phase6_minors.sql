-- Phase 6 minors: a purge that one bad date can't stop, in one pass over events.
-- Paste into the Supabase SQL editor after 20261212000000_phase6.sql. Safe to run again.

-- Functions created from now on are not callable by the browser keys unless granted.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- An event timestamp as timestamptz, or null when it isn't a valid date (e.g. 2026-02-30).
create or replace function public.safe_ts(t text) returns timestamptz
language plpgsql stable set search_path = public as $$
begin
  return t::timestamptz;
exception when others then
  return null;
end;
$$;

-- Same policy and result as Phase 6 (simulated events after 7 days, other events after 90, `kept`
-- types never; webhook ids after 30 days; rate-limit windows after 1 day). Events with no valid
-- timestamp are left alone, and events are scanned once.
create or replace function public.purge_old_data(now_ts timestamptz, kept text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sim_n integer;
  old_n integer;
  hook_n integer;
  rate_n integer;
begin
  with aged as (
    select id,
           safe_ts(data->>'timestamp') as ts,
           coalesce(data->'metadata'->'simulated' = 'true'::jsonb, false) as simulated
      from public.events
     where not coalesce(data->>'type' = any(kept), false)
  ),
  gone as (
    delete from public.events e
     using aged a
     where e.id = a.id
       and a.ts is not null
       and ((a.simulated and a.ts < now_ts - interval '7 days') or a.ts < now_ts - interval '90 days')
    returning (a.simulated and a.ts < now_ts - interval '7 days') as sim
  )
  select count(*) filter (where sim), count(*) filter (where not sim) into sim_n, old_n from gone;

  with gone as (
    delete from public.processed_webhook_events where at < now_ts - interval '30 days' returning 1
  ) select count(*) into hook_n from gone;

  with gone as (
    delete from public.rate_limits where window_start < extract(epoch from now_ts - interval '1 day') returning 1
  ) select count(*) into rate_n from gone;

  return jsonb_build_object(
    'simulatedEvents', sim_n, 'oldEvents', old_n, 'webhookIds', hook_n, 'rateLimitWindows', rate_n
  );
end;
$$;

-- Supabase grants new functions to the browser roles by default: take that back, as Phase 3 did.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
