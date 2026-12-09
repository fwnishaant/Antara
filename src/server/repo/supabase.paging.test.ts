import { describe, expect, it } from 'vitest';
import { SupabaseRepo } from '@/server/repo/supabase';

/*
 * Deferred minor #11 (Phase 3 #2): PostgREST returns at most `max-rows` (1000) rows per request,
 * so an unlimited list must page with .range() until a short page comes back.
 */

const MAX_ROWS = 1000;

/** A stand-in for the Supabase query builder over one table of `n` rows, newest (highest seq) first. */
function fakeDb(n: number, opts: { insertDuringRead?: boolean } = {}) {
  let rows = Array.from({ length: n }, (_, i) => ({ seq: n - i, data: { id: `row_${n - i}` } }));
  const ranges: [number, number][] = [];
  const builder = () => {
    let range: [number, number] | null = null;
    let limit: number | null = null;
    const b = {
      select: () => b,
      order: () => b,
      limit: (l: number) => ((limit = l), b),
      range: (from: number, to: number) => ((range = [from, to]), b),
      then: (resolve: (v: { data: unknown[]; error: null }) => void) => {
        let out = rows;
        if (range) {
          ranges.push(range);
          out = rows.slice(range[0], range[1] + 1);
          // A new row at the top shifts every later page down by one.
          if (opts.insertDuringRead && ranges.length === 1) rows = [{ seq: n + 1, data: { id: `row_${n + 1}` } }, ...rows];
        }
        if (limit !== null) out = out.slice(0, limit);
        resolve({ data: out.slice(0, MAX_ROWS), error: null });
      },
    };
    return b;
  };
  return { db: { from: () => builder() }, ranges };
}

function repoWith(db: unknown) {
  const repo = new SupabaseRepo('http://localhost:54321', 'test-secret-key');
  (repo as unknown as { db: unknown }).db = db;
  return repo;
}

describe('SupabaseRepo unlimited lists (deferred #11)', () => {
  it('returns every row past the 1000-row cap, newest first', async () => {
    const { db, ranges } = fakeDb(2500);
    const orders = await repoWith(db).getOrders();
    expect(orders).toHaveLength(2500);
    expect(orders[0].id).toBe('row_2500');
    expect(orders[2499].id).toBe('row_1');
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('makes one request when the table fits in a page', async () => {
    const { db, ranges } = fakeDb(10);
    expect(await repoWith(db).getCustomers()).toHaveLength(10);
    expect(ranges).toHaveLength(1);
  });

  it('asks for one more page when the table is exactly a page long', async () => {
    const { db, ranges } = fakeDb(1000);
    expect(await repoWith(db).getPayments()).toHaveLength(1000);
    expect(ranges).toEqual([[0, 999], [1000, 1999]]);
  });

  it('does not repeat a row when an insert shifts the pages mid-read', async () => {
    const { db } = fakeDb(1500, { insertDuringRead: true });
    const products = await repoWith(db).getProducts();
    const ids = products.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('row_1');
  });
});
