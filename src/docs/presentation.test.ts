import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/*
 * Phase 5 guard: the rules the presentation design sets for the public docs
 * (docs/superpowers/specs/2026-12-09-phase-5-presentation-design.md).
 */

const root = path.resolve(__dirname, '../..');
const DOCS = ['README.md', 'docs/ARCHITECTURE.md', 'docs/ROADMAP.md'];
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(root, rel));

/** True when every segment of `abs` (below the repo root) exists with exactly this case. */
function existsExactCase(abs: string): boolean {
  const rel = path.relative(root, abs);
  if (rel.startsWith('..')) return false;
  let dir = root;
  for (const seg of rel.split(path.sep).filter(Boolean)) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory() || !fs.readdirSync(dir).includes(seg)) return false;
    dir = path.join(dir, seg);
  }
  return true;
}

/** Relative link and image targets in a Markdown/HTML document. */
function localTargets(text: string): string[] {
  const found = [
    ...[...text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]),
    ...[...text.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g)].map((m) => m[1]),
  ];
  return found
    .filter((t) => !/^(https?:|mailto:|#)/.test(t))
    .map((t) => t.split('#')[0])
    .filter(Boolean);
}

describe('Phase 5 docs guard', () => {
  it('has the README, architecture and roadmap docs', () => {
    for (const d of DOCS) expect(exists(d), d).toBe(true);
  });

  it('has no hackathon or challenge branding', () => {
    for (const d of DOCS.filter(exists)) expect(read(d), d).not.toMatch(/track 1|ai builder|internship 2026|hackathon/i);
  });

  it('has no hackathon or judge branding in tracked app files', () => {
    const files = execSync('git ls-files src', { cwd: root, encoding: 'utf8' })
      .split('\n')
      .filter((f) => /\.(tsx?|css)$/.test(f) && !f.endsWith('presentation.test.ts'));
    for (const f of files) expect(read(f), f).not.toMatch(/track 1|ai builder|internship|hackathon|judge demo|investor & judge/i);
  });

  it('has no emoji in headings', () => {
    for (const d of DOCS.filter(exists)) {
      for (const line of read(d).split(/\r?\n/).filter((l) => /^#+ /.test(l))) {
        expect(line, `${d}: ${line}`).not.toMatch(/\p{Extended_Pictographic}/u);
      }
    }
  });

  it('has no hype words', () => {
    for (const d of DOCS.filter(exists)) {
      expect(read(d), d).not.toMatch(/supercharge|seamless|unlock|magic|revolutioni[sz]e|game-changing|ai-powered/i);
    }
  });

  it('keeps the README short', () => {
    const lines = read('README.md').split(/\r?\n/).length;
    expect(lines).toBeLessThanOrEqual(220);
    expect(lines).toBeGreaterThanOrEqual(120);
  });

  it('links the live demo, architecture, roadmap and GitHub from the README', () => {
    const readme = read('README.md');
    for (const s of ['https://antara-nu-coral.vercel.app', 'docs/ARCHITECTURE.md', 'docs/ROADMAP.md', 'https://github.com/fwnishaant']) {
      expect(readme).toContain(s);
    }
  });

  it('resolves every relative link and image with exact case (GitHub is case-sensitive)', () => {
    for (const d of DOCS.filter(exists)) {
      for (const t of localTargets(read(d))) {
        const abs = path.resolve(path.dirname(path.join(root, d)), decodeURIComponent(t));
        expect(existsExactCase(abs), `${d} → ${t}`).toBe(true);
      }
    }
  });

  it('shows the banner in dark and light versions inside a <picture>', () => {
    expect(exists('docs/assets/banner-dark.svg')).toBe(true);
    expect(exists('docs/assets/banner-light.svg')).toBe(true);
    const picture = read('README.md').match(/<picture>[\s\S]*?<\/picture>/)?.[0] ?? '';
    expect(picture).toContain('docs/assets/banner-dark.svg');
    expect(picture).toContain('docs/assets/banner-light.svg');
  });

  it('has exactly four screenshots, each a PNG of at most 400 KB', () => {
    const dir = path.join(root, 'docs/assets/screens');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    expect(files).toHaveLength(4);
    for (const f of files) {
      expect(f).toMatch(/\.png$/);
      expect(fs.statSync(path.join(dir, f)).size, f).toBeLessThanOrEqual(400 * 1024);
    }
  });

  it('keeps private interview material out of git', () => {
    expect(read('.gitignore').split(/\r?\n/)).toContain('private/');
    expect(execSync('git ls-files private', { cwd: root }).toString().trim()).toBe('');
  });

  it('has no licence file or licence badge (owner decision)', () => {
    expect(exists('LICENSE')).toBe(false);
    expect(read('README.md')).not.toMatch(/license/i);
  });
});

describe('Phase 6 docs guard', () => {
  it('tells a real store to set DEMO_MODE=false, or the nightly job wipes it', () => {
    const vercel = read('docs/DEPLOY.md').split('## 5. Vercel')[1]?.split('## 6.')[0] ?? '';
    expect(vercel).toContain('| `DEMO_MODE` |');
    expect(vercel).toMatch(/DEMO_MODE=false[\s\S]{0,200}(erase|wipe|reset)/i);
  });
});
