import { describe, expect, it } from 'vitest';
import { responsiveSrcSet } from './imageSrcSet';

describe('responsiveSrcSet', () => {
  it('offers resized Unsplash variants so a phone grid never downloads the 800px original', () => {
    expect(responsiveSrcSet('https://images.unsplash.com/photo-1?w=800&q=80')).toBe(
      [200, 400, 800, 1200].map((w) => `https://images.unsplash.com/photo-1?w=${w}&q=80 ${w}w`).join(', '),
    );
  });

  it('adds a width to Unsplash URLs that have none', () => {
    expect(responsiveSrcSet('https://images.unsplash.com/photo-2')).toContain('https://images.unsplash.com/photo-2?w=400 400w');
  });

  it('leaves images from other hosts alone (no srcset)', () => {
    expect(responsiveSrcSet('https://cdn.example.com/a.jpg?w=800')).toBeUndefined();
    expect(responsiveSrcSet('not a url')).toBeUndefined();
  });
});
