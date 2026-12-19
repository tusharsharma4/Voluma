export function ShelfSkeleton({ count = 4, label = 'Loading editions…' }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="py-4">
      <span className="sr-only">{label}</span>
      <div className="voluma-skel-shelf" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="voluma-skel-card">
            <div className="voluma-skeleton voluma-skel-cover" />
            <div className="voluma-skeleton voluma-skel-line" />
            <div className="voluma-skeleton voluma-skel-line-short" />
          </div>
        ))}
      </div>
    </div>
  );
}
