import React from 'react';
import { cx } from './cx';

/** A label, one big figure and what it compares to. Nothing else. */
export function Metric({
  label,
  value,
  note,
  className,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('rounded-2xl bg-stone p-6', className)}>
      <div className="text-[13px] text-zinc-600">{label}</div>
      <div className="mt-3 text-[32px] sm:text-[40px] font-light leading-none tracking-[-0.02em] tabular-nums text-ink">{value}</div>
      {note && <div className="mt-2 text-[13px] text-zinc-600">{note}</div>}
    </div>
  );
}
