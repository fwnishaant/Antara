'use client';

import React from 'react';
import { AlertCircle } from 'lucide-react';

/** Shown when a dashboard read fails, so an API error is never mistaken for an empty list. */
export function LoadError({ error }: { error: Error | undefined }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-2 p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-semibold"
    >
      <AlertCircle className="w-4 h-4 shrink-0" />
      <span>Could not load data: {error.message}. Retrying automatically…</span>
    </div>
  );
}
