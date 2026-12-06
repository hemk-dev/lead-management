/** Placeholder shown while a page's data streams in. */
export function PageSkeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-48 rounded bg-zinc-200" />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-24 rounded-lg bg-zinc-200" />
        ))}
      </div>
      <div className="h-64 rounded-lg bg-zinc-200" />
    </div>
  );
}
