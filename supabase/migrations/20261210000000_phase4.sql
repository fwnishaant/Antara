-- Phase 4: holdout experiment aggregate and the live-stream cursor index.
-- Apply after 20261205000000_phase3_schema.sql (Supabase SQL editor, or `supabase db push`).

-- The live dashboard stream reads events by insertion order.
create index if not exists events_seq_idx on public.events (seq);

-- Per arm of one experiment: distinct exposed sessions, and completed-order conversions
-- (distinct sessions, count, sum and sum of squares of the order total, for the AOV variance).
-- Simulated (synthetic) traffic is counted only when include_simulated is true.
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
      and (include_simulated or coalesce((data->'metadata'->>'simulated')::boolean, false) = false)
  ),
  per_arm as (
    select arm,
           count(distinct session_id) filter (where type = 'EXPERIMENT_EXPOSED') as sessions,
           count(distinct coalesce(m->>'sessionId', session_id)) filter (where type = 'ORDER_COMPLETED') as converted,
           count(*) filter (where type = 'ORDER_COMPLETED') as orders,
           coalesce(sum((m->>'total')::numeric) filter (where type = 'ORDER_COMPLETED'), 0) as revenue,
           coalesce(sum(((m->>'total')::numeric) ^ 2) filter (where type = 'ORDER_COMPLETED'), 0) as revenue_sq
    from (select *, m->>'arm' as arm from relevant) r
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
