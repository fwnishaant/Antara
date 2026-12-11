'use client';

import React, { useEffect, useRef } from 'react';
import { ArrowUpRight } from 'lucide-react';

export interface SliderAgent {
  name: string;
  job: string;
  meta: string;
  bg: string;
  fg: string;
  art: React.ReactNode;
}

/*
 * The agents section: it pins while you scroll and the scroll slides the cards sideways. The card
 * in the middle faces you; its neighbours turn toward it, sink back and darken. The position eases
 * after the scroll, so the cards glide. Under 900px it is a plain grid.
 */
export function AgentsSlider({ agents, heading }: { agents: SliderAgent[]; heading: React.ReactNode }) {
  const secRef = useRef<HTMLElement>(null);
  const cardRefs = useRef<(HTMLElement | null)[]>([]);
  const shadeRefs = useRef<(HTMLElement | null)[]>([]);
  const countRef = useRef<HTMLElement>(null);
  const last = agents.length - 1;

  const toCard = (i: number) => {
    const sec = secRef.current;
    if (!sec || window.innerWidth <= 900) return;
    const run = sec.offsetHeight - window.innerHeight;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: sec.offsetTop + (run * i) / last, behavior: reduce ? 'auto' : 'smooth' });
  };

  useEffect(() => {
    const sec = secRef.current;
    if (!sec) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cur = 0;
    let frame = 0;

    const target = () => {
      const r = sec.getBoundingClientRect();
      const run = sec.offsetHeight - window.innerHeight;
      return Math.min(1, Math.max(0, -r.top / run)) * last;
    };
    const place = (pos: number) => {
      const w = cardRefs.current[0]?.offsetWidth ?? 0;
      cardRefs.current.forEach((c, i) => {
        if (!c) return;
        const o = i - pos;
        const a = Math.abs(o);
        const s = Math.sign(o);
        const x = s * Math.min(a, 2.4) * w * 0.78;
        const ry = -s * Math.min(a, 1) * 26;
        const z = -Math.min(a, 2) * 240;
        c.style.transform = `translate3d(${x.toFixed(1)}px,0,${z.toFixed(1)}px) rotateY(${ry.toFixed(2)}deg)`;
        c.style.zIndex = String(100 - Math.round(a * 10));
        c.style.visibility = a > 2.6 ? 'hidden' : 'visible';
        const shade = shadeRefs.current[i];
        if (shade) shade.style.opacity = Math.min(0.78, a * 0.6).toFixed(3);
      });
      if (countRef.current) countRef.current.textContent = String(Math.round(pos) + 1).padStart(2, '0');
    };
    const clear = () =>
      cardRefs.current.forEach((c, i) => {
        if (!c) return;
        c.style.transform = '';
        c.style.visibility = '';
        const shade = shadeRefs.current[i];
        if (shade) shade.style.opacity = '0';
      });

    let wasWide = false;
    let placed = NaN;
    const tick = () => {
      const wide = window.innerWidth > 900;
      if (wide) {
        const t = target();
        cur += (t - cur) * (reduce ? 1 : 0.085);
        if (Math.abs(t - cur) < 0.0004) cur = t;
        // Write styles only when the position moved (or after a resize back to wide).
        if (cur !== placed || !wasWide) {
          place(cur);
          placed = cur;
        }
      } else if (wasWide) clear();
      wasWide = wide;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const onKey = (e: KeyboardEvent) => {
      if (window.innerWidth <= 900) return;
      const r = sec.getBoundingClientRect();
      if (r.top > 1 || r.bottom < window.innerHeight - 1) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        toCard(Math.min(last, Math.round(cur) + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        toCard(Math.max(0, Math.round(cur) - 1));
      }
    };
    const onResize = () => {
      placed = NaN;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
    // toCard only reads refs; the effect runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);

  return (
    <section ref={secRef} id="agents" className="relative min-[901px]:h-[calc(100vh+280vh)]">
      <div className="py-20 min-[901px]:sticky min-[901px]:top-0 min-[901px]:flex min-[901px]:h-screen min-[901px]:flex-col min-[901px]:justify-center min-[901px]:overflow-hidden min-[901px]:py-0">
        <div className="mx-auto w-full max-w-[1312px] px-5 sm:px-8">
          <div className="flex items-end justify-between gap-8 min-[901px]:pt-[72px]">
            {heading}
            <span className="hidden font-mono text-[13px] text-zinc-500 min-[901px]:block" aria-hidden>
              <b ref={countRef} className="font-normal text-cream">
                01
              </b>{' '}
              / {String(agents.length).padStart(2, '0')}
            </span>
          </div>
          <div
            className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 min-[901px]:relative min-[901px]:mt-12 min-[901px]:block min-[901px]:h-[min(60vh,540px)] min-[901px]:[perspective:1800px]"
            aria-roledescription="carousel"
          >
            {agents.map((a, i) => (
              <article
                key={a.name}
                ref={(el) => {
                  cardRefs.current[i] = el;
                }}
                aria-label={`${i + 1} of ${agents.length}, ${a.name}`}
                onClick={() => toCard(i)}
                className="relative flex h-[300px] cursor-pointer flex-col overflow-hidden rounded-3xl border border-cream/[0.08] bg-[#1a1a18] [backface-visibility:hidden] [transform-style:preserve-3d] will-change-transform min-[901px]:absolute min-[901px]:left-1/2 min-[901px]:top-0 min-[901px]:-ml-[min(26vw,360px)] min-[901px]:h-full min-[901px]:w-[min(52vw,720px)]"
              >
                <div className="relative mx-2 mt-2 flex-1 overflow-hidden rounded-2xl" style={{ background: a.bg, color: a.fg }}>
                  <svg className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
                    {a.art}
                  </svg>
                  <span className="absolute bottom-4 left-6 text-[44px] sm:left-8 sm:text-[56px] font-normal leading-none tracking-[-0.045em] min-[901px]:text-[clamp(56px,6.4vw,104px)]">
                    {a.name}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 px-6 pb-6 pt-5">
                  <div>
                    <b className="block text-base font-normal leading-snug text-cream">{a.job}</b>
                    <small className="text-[13px] text-zinc-400">{a.meta}</small>
                  </div>
                  <ArrowUpRight className="h-[18px] w-[18px] shrink-0 text-zinc-400" strokeWidth={1.5} />
                </div>
                <span
                  ref={(el) => {
                    shadeRefs.current[i] = el;
                  }}
                  aria-hidden
                  className="pointer-events-none absolute inset-0 bg-ink opacity-0"
                />
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
