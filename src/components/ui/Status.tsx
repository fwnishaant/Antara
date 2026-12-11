import React from 'react';
import { cx } from './cx';

const dot = { good: 'bg-forest-500', warn: 'bg-honey-500', bad: 'bg-clay-600', idle: 'bg-zinc-400' } as const;

/** A state in words with a small dot beside it. The words carry the meaning, the dot only helps. */
export function Status({
  tone,
  children,
  className,
}: {
  tone: keyof typeof dot;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cx('inline-flex items-center gap-2 text-[13px] text-ink', className)}>
      <span aria-hidden className={cx('h-2 w-2 shrink-0 rounded-full', dot[tone])} />
      {children}
    </span>
  );
}
