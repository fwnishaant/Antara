'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';
import { cx } from './cx';

/** A row of options with a pill that slides to the chosen one. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  tone = 'light',
  className,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  tone?: 'light' | 'dark';
  className?: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [knob, setKnob] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const el = refs.current[value];
    if (el) setKnob({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value, options.length]);
  const dark = tone === 'dark';
  return (
    <div
      role="radiogroup"
      className={cx(
        'relative inline-flex rounded-full p-1 text-sm',
        dark ? 'border border-cream/15' : 'bg-stone',
        className,
      )}
    >
      <span
        aria-hidden
        className={cx('absolute top-1 bottom-1 rounded-full transition-[left,width] duration-500', dark ? 'bg-cream' : 'bg-ink')}
        style={{ left: knob.left, width: knob.width }}
      />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[o.value] = el;
            }}
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cx(
              'relative z-10 h-9 rounded-full px-4 font-normal transition-colors duration-200',
              on ? (dark ? 'text-[#090908]' : 'text-cream') : dark ? 'text-zinc-400 hover:text-cream' : 'text-zinc-600 hover:text-ink',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
