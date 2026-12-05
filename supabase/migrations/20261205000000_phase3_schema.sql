-- ANTARA — Phase 3 schema.
--
-- Each business record is stored whole as a JSON document (`data`, the TypeScript type
-- unchanged), with generated columns for the fields the database itself must search or sum.
-- One source of truth, no field-mapping layer.
--
-- Security: row level security (RLS) is ON for every table with no policies, so the public
-- (anon / authenticated) keys can read or write nothing. Only the server's secret key
-- (service_role) has table and function rights. The browser never queries tables.
--
-- Every multi-step write that must not half-happen is ONE function below (one transaction).

-- ---------------------------------------------------------------------------
-- Document tables (newest first = highest seq)
-- ---------------------------------------------------------------------------
create table if not exists public.products      (seq bigserial, id text primary key, data jsonb not null);
create table if not exists public.customers     (seq bigserial, id text primary key, data jsonb not null,
  email_lower text generated always as (lower(data->>'email')) stored);
create table if not exists public.events        (seq bigserial, id text primary key, data jsonb not null);
create table if not exists public.agents        (seq bigserial, id text primary key, data jsonb not null);
create table if not exists public.agent_actions (seq bigserial, id text primary key, data jsonb not null,
  agent_id text generated always as (data->>'agentId') stored);
create table if not exists public.orders        (seq bigserial, id text primary key, data jsonb not null,
  status               text    generated always as (data->>'status') stored,
  razorpay_order_id    text    generated always as (data->>'razorpayOrderId') stored,
  payment_link_id      text    generated always as (data->>'paymentLinkId') stored,
  customer_id          text    generated always as (data->>'customerId') stored,
  total_amount         integer generated always as (round((data->>'totalAmount')::numeric)::integer) stored,
  ai_influenced_amount integer generated always as (round(coalesce((data->>'aiInfluencedAmount')::numeric, 0))::integer) stored,
  is_ai_attributed     boolean generated always as (coalesce((data->>'isAiAttributed')::boolean, false)) stored);
create table if not exists public.payments      (seq bigserial, id text primary key, data jsonb not null);
create table if not exists public.campaigns     (seq bigserial, id text primary key, data jsonb not null);
create table if not exists public.opportunities (seq bigserial, id text primary key, data jsonb not null);
create table if not exists public.segments      (seq bigserial, id text primary key, data jsonb not null);
create table if not exists public.ai_call_logs  (seq bigserial, id text primary key, data jsonb not null);
-- A single row (id = 'settings').
create table if not exists public.settings      (seq bigserial, id text primary key check (id = 'settings'), data jsonb not null);

create unique index if not exists orders_razorpay_order_id_key on public.orders (razorpay_order_id) where razorpay_order_id is not null;
create index if not exists orders_payment_link_id_idx on public.orders (payment_link_id);
create index if not exists customers_email_lower_idx on public.customers (email_lower);
create index if not exists agent_actions_agent_id_idx on public.agent_actions (agent_id);

-- ---------------------------------------------------------------------------
-- Operational tables
-- ---------------------------------------------------------------------------
create table if not exists public.processed_webhook_events (id text primary key, at timestamptz not null default now());
create table if not exists public.rate_limits (key text not null, window_start bigint not null, count integer not null,
  primary key (key, window_start));
-- Dashboard roles. Never touched by the demo reset.
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('merchant', 'viewer'))
);

create sequence if not exists public.order_number_seq;

-- ---------------------------------------------------------------------------
-- Row level security: on everywhere, no policies (only service_role, which bypasses RLS, gets in)
-- ---------------------------------------------------------------------------
alter table public.products enable row level security;
alter table public.customers enable row level security;
alter table public.events enable row level security;
alter table public.agents enable row level security;
alter table public.agent_actions enable row level security;
alter table public.orders enable row level security;
alter table public.payments enable row level security;
alter table public.campaigns enable row level security;
alter table public.opportunities enable row level security;
alter table public.segments enable row level security;
alter table public.ai_call_logs enable row level security;
alter table public.settings enable row level security;
alter table public.processed_webhook_events enable row level security;
alter table public.rate_limits enable row level security;
alter table public.profiles enable row level security;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- ISO-8601 UTC timestamp in the same shape JavaScript's toISOString() produces.
create or replace function public.iso_now() returns text
language sql stable set search_path = public as $$
  select to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

-- `data || patch`, where a top-level key set to null in the patch is removed (TypeScript `undefined`).
create or replace function public.merge_doc(data jsonb, patch jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select (data || patch) - coalesce(
    (select array_agg(key) from jsonb_each(patch) where value = 'null'::jsonb),
    '{}'::text[]
  );
$$;

-- Generic partial update of one document. Only the listed tables may be patched.
create or replace function public.patch_doc(tbl text, doc_id text, patch jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  result jsonb;
begin
  if tbl not in ('products', 'customers', 'agents', 'agent_actions', 'orders', 'campaigns', 'settings') then
    raise exception 'patch_doc: table % is not patchable', tbl;
  end if;
  execute format('update public.%I set data = public.merge_doc(data, $1) where id = $2 returning data', tbl)
    into result using patch, doc_id;
  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Business writes (each one transaction)
-- ---------------------------------------------------------------------------
-- Inserts an order with the next order number (ANT-2026-<n>, strictly increasing).
create or replace function public.create_order(doc jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  d jsonb := doc || jsonb_build_object('orderNumber', 'ANT-2026-' || nextval('public.order_number_seq'));
begin
  insert into public.orders (id, data) values (d->>'id', d);
  return d;
end;
$$;

-- Logs an agent action and bumps its agent's decision count and attributed revenue.
create or replace function public.log_action(doc jsonb) returns jsonb
language plpgsql set search_path = public as $$
begin
  insert into public.agent_actions (id, data) values (doc->>'id', doc);
  update public.agents
     set data = data || jsonb_build_object(
       'totalDecisions', coalesce((data->>'totalDecisions')::numeric, 0) + 1,
       'attributedRevenue', coalesce((data->>'attributedRevenue')::numeric, 0) + coalesce((doc->>'attributedRevenue')::numeric, 0))
   where id = doc->>'agentId';
  return doc;
end;
$$;

-- ADDS revenue to an action and its agent (never overwrites); the action becomes 'accepted'.
create or replace function public.credit_action(action_id text, amount numeric) returns void
language plpgsql set search_path = public as $$
declare
  agent text;
begin
  update public.agent_actions
     set data = data || jsonb_build_object(
       'status', 'accepted',
       'attributedRevenue', coalesce((data->>'attributedRevenue')::numeric, 0) + amount)
   where id = action_id
  returning data->>'agentId' into agent;
  if agent is null then
    return;
  end if;
  update public.agents
     set data = data || jsonb_build_object('attributedRevenue', coalesce((data->>'attributedRevenue')::numeric, 0) + amount)
   where id = agent;
end;
$$;

-- Everything one payment outcome changes, all or nothing (see PaymentTransition in src/server/repo/types.ts).
-- The order row is locked first, so two servers handling the same payment are serialised and one wins.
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

  update public.orders set data = public.merge_doc(data, t->'orderPatch') where id = t->>'orderId' returning data into o;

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

-- True for exactly one caller: claims the order's recovery-link creation (or takes over a stale claim).
create or replace function public.claim_recovery(order_id text, stale_after_ms bigint) returns boolean
language plpgsql set search_path = public as $$
declare
  claimed boolean;
begin
  update public.orders
     set data = data || jsonb_build_object('recoveryStatus', 'pending', 'recoveryClaimedAt', public.iso_now())
   where id = order_id
     and (data->>'recoveryStatus' is null
          or (data->>'recoveryStatus' = 'pending'
              and (data->>'recoveryClaimedAt')::timestamptz < clock_timestamp() - make_interval(secs => stale_after_ms / 1000.0)))
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

-- Fixed-window rate limit token. ok while fewer than `lim` tokens were taken in this window.
create or replace function public.take_token(k text, lim integer, window_seconds integer) returns jsonb
language plpgsql set search_path = public as $$
declare
  now_s bigint := floor(extract(epoch from clock_timestamp()));
  ws bigint := now_s - (now_s % window_seconds);
  taken integer;
begin
  delete from public.rate_limits where key = k and window_start < ws;
  insert into public.rate_limits (key, window_start, count) values (k, ws, 1)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1
   where public.rate_limits.count < lim
  returning count into taken;
  if taken is null then
    return jsonb_build_object('ok', false, 'retryAfterSeconds', greatest(1, ws + window_seconds - now_s));
  end if;
  return jsonb_build_object('ok', true, 'retryAfterSeconds', 0);
end;
$$;

-- Raw dashboard totals over paid (completed or recovered) orders.
create or replace function public.analytics_totals() returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'totalRevenue', coalesce(sum(total_amount) filter (where status in ('completed', 'recovered')), 0),
    'aiAttributedRevenue', coalesce(sum(coalesce(nullif(ai_influenced_amount, 0), total_amount))
                                    filter (where status in ('completed', 'recovered') and is_ai_attributed), 0),
    'recoveredRevenue', coalesce(sum(total_amount) filter (where status = 'recovered'), 0),
    'totalOrders', count(*),
    'totalCustomers', (select count(*) from public.customers))
  from public.orders;
$$;

-- Stores one AI call and keeps only the newest 500.
create or replace function public.log_ai_call(doc jsonb) returns void
language plpgsql set search_path = public as $$
begin
  insert into public.ai_call_logs (id, data) values (doc->>'id', doc);
  delete from public.ai_call_logs
   where seq < (select min(seq) from (select seq from public.ai_call_logs order by seq desc limit 500) newest);
end;
$$;

-- Puts the demo data back. Seed arrays are inserted reversed so element 0 is the newest.
-- Never touches auth users or profiles.
create or replace function public.reset_demo(seed jsonb) returns void
language plpgsql set search_path = public as $$
declare
  pair record;
begin
  truncate public.products, public.customers, public.events, public.agents, public.agent_actions, public.orders,
           public.payments, public.campaigns, public.opportunities, public.segments, public.ai_call_logs,
           public.settings, public.processed_webhook_events, public.rate_limits;
  -- Sequences are not reset here: that needs ownership of the seq sequences, which service_role lacks.
  -- seq only has to keep increasing, so newest-first order is unaffected.

  for pair in select * from (values
      ('products', 'products'), ('customers', 'customers'), ('events', 'events'), ('agents', 'agents'),
      ('agent_actions', 'actions'), ('orders', 'orders'), ('payments', 'payments'), ('campaigns', 'campaigns'),
      ('opportunities', 'opportunities'), ('segments', 'segments')) as v(tbl, seed_key)
  loop
    execute format(
      'insert into public.%I (id, data) select e->>''id'', e from jsonb_array_elements($1) with ordinality as x(e, i) order by i desc',
      pair.tbl) using coalesce(seed->pair.seed_key, '[]'::jsonb);
  end loop;

  insert into public.settings (id, data) values ('settings', seed->'settings');
  perform setval('public.order_number_seq', 904 + jsonb_array_length(coalesce(seed->'orders', '[]'::jsonb)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: only the server's secret key (service_role) may use any of this
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant usage on schema public to service_role;
grant select, insert, update, delete, truncate on all tables in schema public to service_role;
grant usage, select, update on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
