'use client';

import React, { useEffect, useRef } from 'react';

/** Faint diagonal contour lines behind the whole landing page, drawn once to fit its height. */
export function Contours() {
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = ref.current;
    const host = svg?.parentElement;
    if (!svg || !host) return;
    const draw = () => {
      const W = host.offsetWidth;
      const H = host.offsetHeight;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      let d = '';
      for (let j = 0; j < 22; j++) {
        const off = (j * H) / 22 - H * 0.15;
        for (let s = 0; s <= 60; s++) {
          const x = (s / 60) * W;
          const y = off + x * 0.55 + Math.sin(x / 380 + j * 0.6) * 60 + Math.sin(x / 170 + j * 1.3) * 18;
          d += `${s ? 'L' : 'M'}${x.toFixed(0)} ${y.toFixed(0)}`;
        }
      }
      svg.firstElementChild?.setAttribute('d', d);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  return (
    <svg ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full">
      <path fill="none" stroke="rgba(241,240,236,0.045)" strokeWidth="1" />
    </svg>
  );
}
