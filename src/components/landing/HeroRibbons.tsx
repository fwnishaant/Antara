'use client';

import React, { useEffect, useRef } from 'react';

/*
 * The hero drawing: two stacks of thin bell-curve ribbons drifting on the dark page. The stack in
 * front (taller, brighter) is the AI group, the one behind is the holdout, and the gap between them
 * is the lift Antara measures. Plain SVG paths redrawn in one animation loop, paused off screen,
 * drawn once and left still for people who turn motion off.
 */
const FAMILIES = [
  { n: 20, mu: 0.42, sig: 0.15, amp: 0.3, alpha: 0.55, fill: 0.018 }, // holdout: behind, lower, dimmer
  { n: 30, mu: 0.62, sig: 0.13, amp: 0.44, alpha: 1, fill: 0.03 }, // AI: in front and taller
];
const STEPS = 72;

export function HeroRibbons({ className = '' }: { className?: string }) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const NS = 'http://www.w3.org/2000/svg';
    const layers = FAMILIES.flatMap((f, fi) =>
      Array.from({ length: f.n }, (_, i) => {
        const path = document.createElementNS(NS, 'path');
        svg.appendChild(path);
        return { path, f, fi, k: i / (f.n - 1) };
      }),
    );
    let W = 0;
    let H = 0;
    const size = () => {
      W = svg.clientWidth;
      H = svg.clientHeight;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    };
    size();

    const draw = (t: number) => {
      for (const { path, f, fi, k } of layers) {
        const ph = t * 0.00012 + k * 2.4 + fi * 1.7;
        const mu = f.mu + 0.035 * Math.sin(ph) + k * 0.1; // the stack recedes to the right
        const sig = f.sig * (1 + 0.18 * Math.sin(ph * 0.8 + 1)) * (1 + k * 0.25);
        const amp = f.amp * (0.85 + 0.15 * Math.cos(ph * 0.9)) * (1 - k * 0.28);
        const base = H * (0.8 - k * 0.4); // and upward, which reads as depth
        const thick = H * (0.01 + 0.006 * Math.sin(ph * 1.1));
        let top = '';
        let bottom = '';
        for (let s = 0; s <= STEPS; s++) {
          const x = s / STEPS;
          const bell = Math.exp(-((x - mu) ** 2) / (2 * sig * sig));
          const y = base - H * amp * bell + Math.sin(x * 5.2 + ph * 1.3) * 0.018 * H * (1 + k);
          const X = (x * W).toFixed(1);
          top += `${s ? 'L' : 'M'}${X} ${y.toFixed(1)}`;
          bottom = `L${X} ${(y + thick * (1 + bell * 1.6)).toFixed(1)}` + bottom;
        }
        path.setAttribute('d', `${top}${bottom}Z`);
        path.setAttribute('fill', `rgba(241,240,236,${(f.fill * (1 - k * 0.6)).toFixed(3)})`);
        path.setAttribute('stroke', `rgba(241,240,236,${(f.alpha * (0.25 + 0.75 * (1 - k * 0.75)) * 0.55).toFixed(3)})`);
        path.setAttribute('stroke-width', (0.6 + (1 - k) * 0.6).toFixed(2));
      }
    };

    let visible = true;
    let frame = 0;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(svg);
    const loop = (t: number) => {
      if (visible) draw(t);
      frame = requestAnimationFrame(loop);
    };
    const onResize = () => {
      size();
      if (reduce) draw(6000);
    };
    window.addEventListener('resize', onResize);
    if (reduce) draw(6000);
    else frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      io.disconnect();
      window.removeEventListener('resize', onResize);
      layers.forEach((l) => l.path.remove());
    };
  }, []);

  return (
    <svg
      ref={svgRef}
      aria-hidden
      className={className}
      style={{
        WebkitMaskImage: 'radial-gradient(ellipse 85% 75% at 55% 46%, #000 60%, transparent 100%)',
        maskImage: 'radial-gradient(ellipse 85% 75% at 55% 46%, #000 60%, transparent 100%)',
      }}
    />
  );
}
