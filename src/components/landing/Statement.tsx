'use client';

import React, { useEffect, useRef, useState } from 'react';

/** A large sentence whose words light up one by one as it scrolls through the screen. */
export function Statement({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const words = text.split(/\s+/);
  const [lit, setLit] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLit(words.length);
      return;
    }
    const onScroll = () => {
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const p = Math.min(1, Math.max(0, (vh * 0.8 - r.top) / (r.height + vh * 0.3)));
      setLit(Math.round(p * words.length));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [words.length]);

  return (
    <p
      ref={ref}
      aria-label={text}
      className="max-w-[1180px] text-[32px] sm:text-[44px] lg:text-[64px] font-light leading-[1.14] tracking-[-0.03em]"
    >
      {words.map((w, i) => (
        <span key={i} aria-hidden className="transition-colors duration-500" style={{ color: i < lit ? '#f1f0ec' : '#3a3a35' }}>
          {w}{' '}
        </span>
      ))}
    </p>
  );
}
