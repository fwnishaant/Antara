import React from 'react';
import { cx } from './cx';

const tones = {
  stone: 'bg-stone',
  paper: 'bg-paper border border-ink/[0.08]',
  dark: 'bg-ink text-cream',
} as const;

/** A flat surface: stone or paper on light pages, ink for consoles. No shadows. */
export function Card({
  tone = 'paper',
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { tone?: keyof typeof tones }) {
  return (
    <div className={cx('rounded-3xl', tones[tone], className)} {...rest}>
      {children}
    </div>
  );
}
