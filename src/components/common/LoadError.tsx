'use client';

import React from 'react';

/** Shown when a dashboard read fails, so an API error is never mistaken for an empty list. */
export function LoadError({ error }: { error: Error | undefined }) {
  if (!error) return null;
  return (
    <div role="alert" className="flex items-center gap-3 rounded-2xl bg-clay-50 px-5 py-4 text-sm text-clay-800">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-clay-600" />
      <span>Could not load data: {error.message}. Trying again on its own.</span>
    </div>
  );
}
