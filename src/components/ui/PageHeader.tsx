import React from 'react';

/** Title, one plain line under it, and the page's actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-6 pb-8">
      <div className="min-w-0">
        <h1 className="text-[28px] sm:text-4xl font-light tracking-[-0.02em] leading-tight text-ink">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-[15px] text-zinc-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </header>
  );
}
