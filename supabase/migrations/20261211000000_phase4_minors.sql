-- Phase 4 deferred minor #2. Safe to re-run.
--
-- 1. experiment_totals no longer casts event metadata blindly: a public event with
--    "simulated": "yes" or "total": "lots" used to make the whole report error. Now only the JSON
--    boolean true counts as simulated, and a total that is not a JSON number counts as 0 (the
--    in-memory store does the same).
-- 2. An index on the experiment id, so a report load reads that experiment's events instead of
--    scanning the whole events table.

create index if not exists events_experiment_id_idx on public.events ((data->'metadata'->>'experimentId'))
  where data->>'type' in ('EXPERIMENT_EXPOSED', 'ORDER_COMPLETED');

create or replace function public.experiment_totals(exp_id text, include_simulated boolean) returns jsonb
language sql stable set search_path = public as $$
  with relevant as (
    select data->>'type' as type,
           data->>'sessionId' as session_id,
           data->'metadata' as m
    from public.events
    where data->'metadata'->>'experimentId' = exp_id
      and data->>'type' in ('EXPERIMENT_EXPOSED', 'ORDER_COMPLETED')
      and data->'metadata'->>'arm' in ('treatment', 'holdout')
      and (include_simulated or (data->'metadata'->'simulated') is distinct from 'true'::jsonb)
  ),
  totals as (
    select *, m->>'arm' as arm,
           case when jsonb_typeof(m->'total') = 'number' then (m->'total')::text::numeric else 0 end as total
    from relevant
  ),
  per_arm as (
    select arm,
           count(distinct session_id) filter (where type = 'EXPERIMENT_EXPOSED') as sessions,
           count(distinct coalesce(m->>'sessionId', session_id)) filter (where type = 'ORDER_COMPLETED') as converted,
           count(*) filter (where type = 'ORDER_COMPLETED') as orders,
           coalesce(sum(total) filter (where type = 'ORDER_COMPLETED'), 0) as revenue,
           coalesce(sum(total ^ 2) filter (where type = 'ORDER_COMPLETED'), 0) as revenue_sq
    from totals
    group by arm
  ),
  arms as (select unnest(array['treatment', 'holdout']) as arm)
  select jsonb_object_agg(
    arms.arm,
    jsonb_build_object(
      'sessions', coalesce(p.sessions, 0),
      'converted', coalesce(p.converted, 0),
      'orders', coalesce(p.orders, 0),
      'revenue', coalesce(p.revenue, 0),
      'revenueSq', coalesce(p.revenue_sq, 0)))
  from arms left join per_arm p on p.arm = arms.arm;
$$;

-- Supabase grants new functions to the browser roles by default: take that back, as Phase 3 did.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
