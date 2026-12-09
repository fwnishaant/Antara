-- Phase 4: holdout experiment aggregate, the live-stream cursor index, and fixes to Phase 3
-- functions (report minors #4–#7).
-- Apply after 20261205000000_phase3_schema.sql (Supabase SQL editor, or `supabase db push`).
-- Safe to run more than once.

-- Functions created from now on are not callable by the browser keys unless granted (#7).
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- clock_timestamp() changes within a statement, so the function must not be marked stable (#6).
create or replace function public.iso_now() returns text
language sql volatile set search_path = public as $$
  select to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

-- Same as Phase 3, except that orderPatch can never change the order's id (#5).
create or replace function public.apply_payment_transition(t jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  o jsonb;
  ev text := t->>'webhookEventId';
  inserted integer;
  line jsonb;
  c jsonb;
  orders_count numeric;
  lifetime numeric;
begin
  select data into o from public.orders where id = t->>'orderId' for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if ev is not null then
    insert into public.processed_webhook_events (id) values (ev) on conflict do nothing;
    get diagnostics inserted = row_count;
    if inserted = 0 then
      return jsonb_build_object('applied', false, 'duplicate', true, 'order', o);
    end if;
  end if;

  if not ((t->'fromStatuses') ? (o->>'status')) then
    return jsonb_build_object('applied', false, 'duplicate', false, 'order', o);
  end if;

  update public.orders set data = public.merge_doc(data, (t->'orderPatch') - 'id') where id = t->>'orderId' returning data into o;

  insert into public.payments (id, data) values (t->'payment'->>'id', t->'payment');

  for line in select * from jsonb_array_elements(coalesce(t->'inventory', '[]'::jsonb)) loop
    update public.products
       set data = jsonb_set(data, '{inventory}',
         to_jsonb(greatest(0, coalesce((data->>'inventory')::numeric, 0) - (line->>'quantity')::numeric)))
     where id = line->>'productId';
  end loop;

  insert into public.events (id, data)
  select e->>'id', e from jsonb_array_elements(coalesce(t->'events', '[]'::jsonb)) with ordinality as x(e, i) order by i;

  c := t->'customerCredit';
  if c is not null and c <> 'null'::jsonb then
    select coalesce((data->>'ordersCount')::numeric, 0) + 1,
           coalesce((data->>'lifetimeValue')::numeric, 0) + (c->>'amount')::numeric
      into orders_count, lifetime
      from public.customers where id = c->>'customerId' for update;
    if found then
      update public.customers
         set data = (data || jsonb_build_object(
           'ordersCount', orders_count,
           'lifetimeValue', lifetime,
           'averageOrderValue', round(lifetime / orders_count),
           'aiAttributedRevenue', coalesce((data->>'aiAttributedRevenue')::numeric, 0) + (c->>'aiAmount')::numeric,
           'hasFailedPayment', false,
           'lastActive', public.iso_now())) - 'failedPaymentAmount'
       where id = c->>'customerId';
    end if;
  end if;

  c := t->'customerFailure';
  if c is not null and c <> 'null'::jsonb then
    update public.customers
       set data = data || jsonb_build_object('hasFailedPayment', true, 'failedPaymentAmount', (c->>'amount')::numeric)
     where id = c->>'customerId';
  end if;

  c := t->'actionCredit';
  if c is not null and c <> 'null'::jsonb then
    perform public.credit_action(c->>'actionId', (c->>'amount')::numeric);
  end if;

  return jsonb_build_object('applied', true, 'duplicate', false, 'order', o);
end;
$$;

-- Like claim_recovery, but returns the claim time (null when not claimed), so the caller can later
-- release exactly its own claim (#4). A new name, so the deployed Phase 3 code keeps working until
-- the new code is live.
create or replace function public.claim_recovery_at(order_id text, stale_after_ms bigint) returns text
language plpgsql set search_path = public as $$
declare
  claimed_at text := public.iso_now();
  claimed boolean;
begin
  update public.orders
     set data = data || jsonb_build_object('recoveryStatus', 'pending', 'recoveryClaimedAt', claimed_at)
   where id = order_id
     and (data->>'recoveryStatus' is null
          or (data->>'recoveryStatus' = 'pending'
              and (data->>'recoveryClaimedAt')::timestamptz < clock_timestamp() - make_interval(secs => stale_after_ms / 1000.0)))
  returning true into claimed;
  return case when claimed then claimed_at else null end;
end;
$$;

-- Clears a pending recovery claim only if it is still the one taken at claimed_at (#4): a server
-- whose claim went stale and was taken over must not release the new owner's claim.
create or replace function public.release_recovery(order_id text, claimed_at text) returns void
language sql set search_path = public as $$
  update public.orders
     set data = data - 'recoveryStatus' - 'recoveryClaimedAt'
   where id = order_id
     and data->>'recoveryStatus' = 'pending'
     and data->>'recoveryClaimedAt' = claimed_at;
$$;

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
