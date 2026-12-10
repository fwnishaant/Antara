-- Phase 6: retention. Paste into the Supabase SQL editor after the Phase 4 minors migration.

-- Functions created from now on are not callable by the browser keys unless granted.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Deletes old data and returns what it removed.
--   simulated events: after 7 days; other events: after 90 days; event types in `kept` are never deleted.
--   processed webhook ids: after 30 days; rate-limit windows: after 1 day.
-- Event age is the event's own timestamp; an event with a malformed timestamp is left alone.
create or replace function public.purge_old_data(now_ts timestamptz, kept text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sim_n integer;
  old_n integer;
  hook_n integer;
  rate_n integer;
begin
  with gone as (
    delete from public.events
     where data->>'timestamp' ~ '^\d{4}-\d{2}-\d{2}T'
       and not coalesce(data->>'type' = any(kept), false)
       and data->'metadata'->'simulated' = 'true'::jsonb
       and (data->>'timestamp')::timestamptz < now_ts - interval '7 days'
    returning 1
  ) select count(*) into sim_n from gone;

  with gone as (
    delete from public.events
     where data->>'timestamp' ~ '^\d{4}-\d{2}-\d{2}T'
       and not coalesce(data->>'type' = any(kept), false)
       and (data->>'timestamp')::timestamptz < now_ts - interval '90 days'
    returning 1
  ) select count(*) into old_n from gone;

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
