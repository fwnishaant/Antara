/** Placeholder shown instantly while a page's code and data load, so navigation never looks frozen. */
export function PageSkeleton({ cards = 4, rows = 5 }: { cards?: number; rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8">
      <div className="space-y-3 pb-2">
        <div className="h-9 w-72 rounded-xl bg-stone" />
        <div className="h-4 w-96 max-w-full rounded-lg bg-stone" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className="h-32 rounded-2xl bg-stone" />
        ))}
      </div>
      <div className="rounded-3xl border border-ink/[0.08] p-6 space-y-4">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="h-4 rounded-lg bg-stone" />
        ))}
      </div>
    </div>
  );
}
