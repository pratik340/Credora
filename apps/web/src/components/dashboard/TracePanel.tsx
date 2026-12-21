import type { TraceEntry } from '@credora/engine';
import styles from './dashboard.module.css';

/**
 * The explainability surface: every number on the dashboard opens the rule
 * trace that produced it (blueprint acceptance: "every dashboard number
 * opens its rule trace"). A native <details> element — zero JavaScript,
 * server-rendered, keyboard accessible.
 */
export function TracePanel({ entries, label = 'Why am I seeing this?' }: { entries: readonly TraceEntry[]; label?: string }) {
  if (entries.length === 0) return null;
  return (
    <details className={styles.trace}>
      <summary>{label}</summary>
      <ol className={styles.traceList}>
        {entries.map((entry, index) => (
          <li key={index} className={styles.traceEntry}>
            <span className={styles.traceRule}>{entry.rule}</span> {entry.message}
            {entry.formula ? (
              <div className={styles.traceMeta}>
                <code>{entry.formula}</code>
              </div>
            ) : null}
            {entry.inputs ? (
              <div className={styles.traceMeta}>
                inputs: {Object.entries(entry.inputs)
                  .map(([key, value]) => `${key}=${String(value)}`)
                  .join(', ')}
              </div>
            ) : null}
            {entry.output !== undefined && entry.output !== null ? (
              <div className={styles.traceMeta}>output: {String(entry.output)}</div>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  );
}
