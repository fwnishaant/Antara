import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Guards the redesign (docs/superpowers/specs/2026-12-11-strata-redesign-design.md): the warm
 * palette and Poppins stay the theme, and the habits that made the old UI look machine-made
 * (sparkle icons, black weights, tracked capitals, pulsing dots, glass panels) don't come back.
 */
const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

function tsxFiles(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) => {
    const rel = `${dir}/${d.name}`;
    if (d.isDirectory()) return tsxFiles(rel);
    return d.name.endsWith('.tsx') ? [rel] : [];
  });
}
const files = [...tsxFiles('src/app'), ...tsxFiles('src/components')];

const tells: [string, RegExp][] = [
  ['sparkle icon', /\bSparkles\b/],
  ['black or extrabold weight', /\bfont-(black|extrabold)\b/],
  ['tracked capitals', /\buppercase\b[^"'`]*\btracking-(wider|widest)\b|\btracking-(wider|widest)\b[^"'`]*\buppercase\b/],
  ['pulsing decoration', /animate-(pulse|soft-pulse|ping)\b/],
  ['glass panel', /backdrop-blur|glass-panel/],
];

describe('design system', () => {
  it.each(tells)('no %s in any page or component', (_name, re) => {
    const hits = files.filter((f) => re.test(read(f)));
    expect(hits).toEqual([]);
  });

  it('uses Poppins at 300 and 400 as the only interface font', () => {
    const layout = read('src/app/layout.tsx');
    expect(layout).toMatch(/Poppins\(\{[^}]*weight: \['300', '400'\]/);
    expect(layout).not.toMatch(/Plus_Jakarta_Sans|Newsreader/);
  });

  it('keeps the warm palette in the theme', () => {
    const tw = read('tailwind.config.js');
    for (const hex of ['#131311', '#f2f1ec', '#f4cb8d', '#1d3a2c', '#c58a79', '#8e4f42']) expect(tw).toContain(hex);
  });
});
