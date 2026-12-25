/**
 * Loading state: skeleton matching the loaded layout shape (score card +
 * strength card + factor card), per the required off-happy-path states.
 * Restyled on the same Tailwind tokens as the loaded dashboard; the skeleton
 * blocks come from the legacy loading-skeleton classes in globals.css.
 */
export default function DashboardLoading() {
  const cardClasses =
    'rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6';
  const h2Classes = 'mb-2 text-lg font-semibold tracking-tight text-ink-900';
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className={`${cardClasses} loading-skeleton`}>
          <h2 className={h2Classes}>Your credit score</h2>
          <p className="my-1 block min-h-11 rounded-control bg-surface-muted">&nbsp;</p>
        </div>
        <div className={`${cardClasses} loading-skeleton`}>
          <h2 className={h2Classes}>Credora Profile Strength</h2>
          <p className="my-1 block min-h-11 rounded-control bg-surface-muted">&nbsp;</p>
        </div>
      </div>
      <div className={`${cardClasses} loading-skeleton`}>
        <h2 className={h2Classes}>What drives your Profile Strength</h2>
      </div>
    </div>
  );
}
