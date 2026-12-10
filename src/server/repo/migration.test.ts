import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = fs
  .readFileSync(path.resolve(__dirname, '../../../supabase/migrations/20261205000000_phase3_schema.sql'), 'utf8')
  .toLowerCase();

const tables = Array.from(sql.matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)/g)).map((m) => m[1]);

describe('Supabase migration', () => {
  it('creates every table the repo uses', () => {
    for (const t of [
      'products', 'customers', 'events', 'agents', 'agent_actions', 'orders', 'payments', 'campaigns',
      'opportunities', 'segments', 'settings', 'ai_call_logs', 'processed_webhook_events', 'rate_limits', 'profiles',
    ]) {
      expect(tables).toContain(t);
    }
  });

  it('turns on row level security for every table it creates', () => {
    for (const t of tables) {
      expect(sql).toContain(`alter table public.${t} enable row level security`);
    }
  });

  it('keeps every function away from the browser keys', () => {
    expect(sql).toContain('revoke execute on all functions in schema public from public, anon, authenticated');
    expect(sql).toContain('revoke all on all tables in schema public from anon, authenticated');
    expect(sql).toContain('grant execute on all functions in schema public to service_role');
  });

  it('defines every function the Supabase repo calls', () => {
    for (const fn of [
      'patch_doc', 'create_order', 'log_action', 'credit_action', 'apply_payment_transition',
      'claim_recovery', 'take_token', 'analytics_totals', 'log_ai_call', 'reset_demo',
    ]) {
      expect(sql).toContain(`create or replace function public.${fn}(`);
    }
  });

  it('reset_demo does not restart identity sequences (service_role does not own them)', () => {
    const reset = sql.slice(sql.indexOf('create or replace function public.reset_demo('));
    expect(reset.slice(0, reset.indexOf('$$;'))).not.toContain('restart identity');
  });

  it('pins search_path on every function', () => {
    const fns = sql.split('create or replace function').slice(1);
    for (const body of fns) expect(body.slice(0, body.indexOf('$$'))).toContain('set search_path = public');
  });
});

const phase4Path = path.resolve(__dirname, '../../../supabase/migrations/20261210000000_phase4.sql');

describe('Supabase migration: Phase 4', () => {
  const sql4 = () => fs.readFileSync(phase4Path, 'utf8').toLowerCase();

  it('defines the experiment aggregate', () => {
    expect(sql4()).toContain('create or replace function public.experiment_totals(exp_id text, include_simulated boolean)');
  });

  it('keeps its functions away from the browser keys', () => {
    expect(sql4()).toContain('revoke execute on all functions in schema public from public, anon, authenticated');
    expect(sql4()).toContain('grant execute on all functions in schema public to service_role');
  });

  it('pins search_path on every function', () => {
    const fns = sql4().split('create or replace function').slice(1);
    expect(fns.length).toBeGreaterThan(0);
    for (const body of fns) expect(body.slice(0, body.indexOf('$$'))).toContain('set search_path = public');
  });

  it('apply_payment_transition never lets orderPatch change the order id', () => {
    const fn = sql4().split('create or replace function public.apply_payment_transition(t jsonb)')[1] ?? '';
    expect(fn).toContain("merge_doc(data, (t->'orderpatch') - 'id')");
  });

  it('redefines iso_now() as volatile', () => {
    const fn = sql4().split('create or replace function public.iso_now()')[1] ?? '';
    expect(fn.slice(0, fn.indexOf('$'))).toContain('volatile');
  });

  it('starts by revoking default execute on new functions from the browser roles', () => {
    const body = sql4()
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.trim().startsWith('--'))
      .join('\n');
    expect(body.startsWith('alter default privileges in schema public revoke execute on functions from public, anon, authenticated;')).toBe(true);
  });

  it('release_recovery is a compare-and-clear on the claim time', () => {
    const fn = sql4().split('create or replace function public.release_recovery(order_id text, claimed_at text)')[1] ?? '';
    expect(fn).toContain("data->>'recoveryclaimedat' = claimed_at");
  });

  it('indexes events by seq for the live stream', () => {
    expect(sql4()).toContain('on public.events (seq)');
  });
});

describe('Phase 4 minors migration (deferred #2)', () => {
  const minors = fs
    .readFileSync(path.resolve(__dirname, '../../../supabase/migrations/20261211000000_phase4_minors.sql'), 'utf8')
    .toLowerCase();

  it('redefines experiment_totals without casts that a malformed event can break', () => {
    expect(minors).toContain('create or replace function public.experiment_totals(');
    expect(minors).not.toContain('::boolean');
    expect(minors).not.toMatch(/->>'total'\)::numeric/);
    expect(minors).toContain("jsonb_typeof(m->'total') = 'number'");
  });

  it('indexes events by experiment id', () => {
    expect(minors).toMatch(/create index if not exists \w+ on public\.events \(\(data->'metadata'->>'experimentid'\)\)/);
  });

  it('keeps the new function away from the browser keys', () => {
    expect(minors).toContain('revoke execute on all functions in schema public from public, anon, authenticated');
    expect(minors).toContain('grant execute on all functions in schema public to service_role');
  });
});

describe('Phase 6 migration: retention', () => {
  const sql6 = () =>
    fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/20261212000000_phase6.sql'), 'utf8').toLowerCase();

  it('starts by revoking default execute on new functions from the browser roles', () => {
    const body = sql6()
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.trim().startsWith('--'))
      .join('\n');
    expect(body.startsWith('alter default privileges in schema public revoke execute on functions from public, anon, authenticated;')).toBe(true);
  });

  it('defines purge_old_data as security definer with a pinned search_path', () => {
    const fn = sql6().split('create or replace function public.purge_old_data(now_ts timestamptz, kept text[]) returns jsonb')[1] ?? '';
    const header = fn.slice(0, fn.indexOf('$$'));
    expect(header).toContain('security definer');
    expect(header).toContain('set search_path = public');
  });

  it('reads event age from the event timestamp and never touches kept types', () => {
    const s = sql6();
    expect(s).toContain("(data->>'timestamp')::timestamptz");
    expect(s).toContain("data->>'type' = any(kept)");
  });

  it('keeps the new function away from the browser keys', () => {
    expect(sql6()).toContain('revoke execute on all functions in schema public from public, anon, authenticated');
    expect(sql6()).toContain('grant execute on all functions in schema public to service_role');
  });
});

describe('Phase 6 minors migration', () => {
  const sql = () =>
    fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/20261213000000_phase6_minors.sql'), 'utf8').toLowerCase();

  it('starts by revoking default execute on new functions from the browser roles', () => {
    const body = sql()
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.trim().startsWith('--'))
      .join('\n');
    expect(body.startsWith('alter default privileges in schema public revoke execute on functions from public, anon, authenticated;')).toBe(true);
  });

  it('parses event dates with a safe_ts that returns null instead of raising', () => {
    const fn = sql().split('create or replace function public.safe_ts(t text) returns timestamptz')[1] ?? '';
    expect(fn.slice(0, fn.indexOf('$$'))).toContain('set search_path = public');
    expect(fn).toContain('exception when others then');
    expect(sql()).not.toContain("(data->>'timestamp')::timestamptz");
  });

  it('deletes events in one pass', () => {
    const fn = sql().split('create or replace function public.purge_old_data(now_ts timestamptz, kept text[]) returns jsonb')[1] ?? '';
    expect(fn.slice(0, fn.indexOf('$$'))).toContain('security definer');
    expect(fn.match(/delete from public\.events/g)).toHaveLength(1);
  });

  it('keeps its functions away from the browser keys', () => {
    expect(sql()).toContain('revoke execute on all functions in schema public from public, anon, authenticated');
    expect(sql()).toContain('grant execute on all functions in schema public to service_role');
  });
});
