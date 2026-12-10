import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('page speed guards', () => {
  it('runs server functions in Mumbai, the same region as the database', () => {
    // Every API call makes 2–3 database round trips (auth, role, data); across regions each one costs ~200 ms.
    expect(JSON.parse(read('vercel.json')).regions).toEqual(['bom1']);
  });

  it('self-hosts fonts instead of a render-blocking Google Fonts import', () => {
    expect(read('src/app/globals.css')).not.toMatch(/@import\s+url\(['"]?https:\/\/fonts\.googleapis/);
    expect(read('src/app/layout.tsx')).toMatch(/from 'next\/font\/google'/);
    // Next ships no size metrics for Newsreader; with fallback sizing on, a clean build crashes.
    expect(read('src/app/layout.tsx')).toMatch(/Newsreader\(\{[^}]*adjustFontFallback: false/);
  });

  it('shows a loading screen on dashboard and shop navigation', () => {
    expect(existsSync(join(root, 'src/app/dashboard/loading.tsx'))).toBe(true);
    expect(existsSync(join(root, 'src/app/shop/loading.tsx'))).toBe(true);
  });

  it('keeps recharts out of the dashboard pages’ first load', () => {
    for (const page of ['src/app/dashboard/page.tsx', 'src/app/dashboard/analytics/page.tsx']) {
      expect(read(page)).not.toMatch(/from 'recharts'/);
    }
  });
});

describe('dashboard navigation guard', () => {
  it('verifies the login locally (getClaims) instead of calling Supabase Auth on every page click', () => {
    const mw = read('src/middleware.ts');
    expect(mw).toMatch(/auth\.getClaims\(\)/);
    expect(mw).not.toMatch(/auth\.getUser\(\)/);
  });
});
