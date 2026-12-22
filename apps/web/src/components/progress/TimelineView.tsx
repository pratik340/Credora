import type { TimelineSegment, TimelineView as TimelineViewModel } from '../../lib/progress/view';
import styles from './progress.module.css';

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
    <table className={styles.table}>
      <caption>
        Rule set <code>{segment.engineVersion}</code>
        {segment.isCurrentVersion
          ? ' (current)'
          : ' — older rule set, not directly comparable with the current one'}
      </caption>
      <thead>
        <tr>
          <th scope="col">Captured</th>
          <th scope="col">Profile Strength</th>
          <th scope="col">Utilization</th>
        </tr>
      </thead>
      <tbody>
        {segment.points.map((point, index) => (
          <tr key={`${point.capturedAt}-${index}`}>
            <td>{dateFormatter.format(new Date(point.capturedAt))}</td>
            <td>
              {point.strength}
              {point.band ? ` · ${point.band}` : ''}
            </td>
            <td>{point.utilization}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TimelineView({ model }: { model: TimelineViewModel }) {
  if (model.state === 'empty') {
    return (
      <section className={styles.card} aria-labelledby="progress-empty-heading">
        <h2 id="progress-empty-heading">No progress recorded yet</h2>
        <p>
          Credora records a snapshot of your Profile Strength and utilization at most once a day,
          when you open your dashboard. Nothing is invented between snapshots — your history will
          build as you visit.
        </p>
      </section>
    );
  }

  return (
    <div className={styles.timeline}>
      {model.segments.map((segment, index) => {
        const boundary = index > 0 ? model.boundaries[index - 1] : undefined;
        return (
          <div key={segment.engineVersion + index} className={styles.segment}>
            {boundary ? (
              <p role="note" className={styles.boundary}>
                Rule set changed from <code>{boundary.fromVersion}</code> to{' '}
                <code>{boundary.toVersion}</code>. Values on either side are scored by different
                rules and are not directly comparable.
              </p>
            ) : null}
            <SegmentTable segment={segment} />
          </div>
        );
      })}
    </div>
  );
}
