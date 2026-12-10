const WIDTHS = [200, 400, 800, 1200];

/**
 * Unsplash resizes on request (`?w=`), so list a few widths and let the browser pick the smallest
 * that fits the slot: a 220px card on a phone downloads ~400px instead of the 800px original.
 * Other hosts can't resize, so they get no srcset.
 */
export function responsiveSrcSet(src: string): string | undefined {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return undefined;
  }
  if (url.hostname !== 'images.unsplash.com') return undefined;
  return WIDTHS.map((w) => {
    url.searchParams.set('w', String(w));
    return `${url.toString()} ${w}w`;
  }).join(', ');
}
