/** Placeholder shown instantly while a page's code and data load, so navigation never looks frozen. */
export function PageSkeleton({ cards = 4, rows = 5 }: { cards?: number; rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8 animate-pulse">
      <div className="space-y-3 border-b border-zinc-200/80 pb-5">
        <div className="h-3 w-24 rounded bg-zinc-200" />
        <div className="h-7 w-64 rounded bg-zinc-200" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className="h-24 rounded-xl border border-zinc-200/80 bg-white" />
        ))}
      </div>
      <div className="rounded-xl border border-zinc-200/80 bg-white p-4 space-y-3">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="h-4 rounded bg-zinc-100" />
        ))}
      </div>
    </div>
  );
}
