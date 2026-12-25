import type { TimelineSegment, TimelineView as TimelineViewModel } from '../../lib/progress/view';

/**
 * Server-rendered progress timeline. Presentational over the version-safe
 * view model: same-version points render as one table; a change of rule set
 * is an explicit boundary note; older segments carry a "not directly
 * comparable" label. Only actual captured points appear — nothing is
 * interpolated between them.
 */

const dateFormatter = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

function SegmentTable({ segment }: { segment: TimelineSegment }) {
  return (
    <table className="w-full border-collapse overflow-hidden rounded-control border border-surface-border bg-surface">
      <caption className="py-2 text-left text-sm font-semibold text-ink-900">
        Rule set <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-xs">{segment.engineVersion}</code>
        {segment.isCurrentVersion
          ? ' (current)'
          : ' — older rule set, not directly comparable with the current one'}
      </caption>
      <thead>
        <tr>
          <th scope="col" className="border-b border-surface-border bg-surface-muted px-3 py-2 text-left text-xs font-semibold text-ink-600">
            Captured
          </th>
          <th scope="col" className="border-b border-surface-border bg-surface-muted px-3 py-2 text-left text-xs font-semibold text-ink-600">
            Profile Strength
          </th>
          <th scope="col" className="border-b border-surface-border bg-surface-muted px-3 py-2 text-left text-xs font-semibold text-ink-600">
            Utilization
          </th>
        </tr>
      </thead>
      <tbody>
        {segment.points.map((point, index) => (
          <tr key={`${point.capturedAt}-${index}`} className="border-b border-surface-border/70 last:border-b-0">
            <td className="px-3 py-2 text-sm text-ink-700">{dateFormatter.format(new Date(point.capturedAt))}</td>
            <td className="px-3 py-2 text-sm font-medium text-ink-900">
              {point.strength}
              {point.band ? ` · ${point.band}` : ''}
            </td>
            <td className="px-3 py-2 text-sm text-ink-700">{point.utilization}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TimelineView({ model }: { model: TimelineViewModel }) {
  if (model.state === 'empty') {
    return (
      <section
        className="rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6"
        aria-labelledby="progress-empty-heading"
      >
        <h2 id="progress-empty-heading" className="mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900">
          No progress recorded yet
        </h2>
        <p className="text-sm leading-relaxed text-ink-600">
          Credora records a snapshot of your Profile Strength and utilization at most once a day,
          when you open your dashboard. Nothing is invented between snapshots — your history will
          build as you visit.
        </p>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {model.segments.map((segment, index) => {
        const boundary = index > 0 ? model.boundaries[index - 1] : undefined;
        return (
          <div key={segment.engineVersion + index} className="flex flex-col gap-2">
            {boundary ? (
              <p
                role="note"
                className="rounded-control border border-dashed border-[#f59e0b] bg-[#fffbeb] px-4 py-2.5 text-sm text-[#92400e]"
              >
                Rule set changed from{' '}
                <code className="font-mono text-xs">{boundary.fromVersion}</code> to{' '}
                <code className="font-mono text-xs">{boundary.toVersion}</code>. Values on either
                side are scored by different rules and are not directly comparable.
              </p>
            ) : null}
            <SegmentTable segment={segment} />
          </div>
        );
      })}
    </div>
  );
}
