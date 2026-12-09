import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The dashboard layout gives no padding (the sidebar sits beside the page), so each page sets its
 * own container, as the overview does. Without it the content runs into the sidebar and off the
 * right edge (found by the Phase 5 screenshots).
 */
const dir = path.resolve(__dirname);
const pages = fs
  .readdirSync(dir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'page.tsx')))
  .map((d) => `${d.name}/page.tsx`)
  .concat('page.tsx')
  // A page that only redirects renders nothing.
  .filter((f) => /\n {2}return \(/.test(fs.readFileSync(path.join(dir, f), 'utf8')));

/** className of the element the component returns first (the first `return (` followed by a tag). */
function rootClass(src: string): string {
  const m = src.match(/export default function[\s\S]*?\n {2}return \(\s*<\w+[^>]*?className="([^"]+)"/);
  return m?.[1] ?? '';
}

describe('dashboard pages', () => {
  it.each(pages)('%s sets the shared page container', (file) => {
    const cls = rootClass(fs.readFileSync(path.join(dir, file), 'utf8')).split(/\s+/);
    for (const c of ['px-4', 'sm:px-6', 'lg:px-8', 'py-6']) expect(cls, `${file}: ${cls.join(' ')}`).toContain(c);
    expect(cls.some((c) => c.startsWith('max-w-')), `${file}: a max width`).toBe(true);
  });
});
