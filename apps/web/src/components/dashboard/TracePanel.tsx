import type { TraceEntry } from '@credora/engine';

/**
 * The explainability surface: every number on the dashboard opens the rule
 * trace that produced it (blueprint acceptance: "every dashboard number
 * opens its rule trace"). A native <details> element — zero JavaScript,
 * server-rendered, keyboard accessible.
 */
export function TracePanel({ entries, label = 'Why am I seeing this?' }: { entries: readonly TraceEntry[]; label?: string }) {
  if (entries.length === 0) return null;
  return (
    <details className="mt-3 border-t border-dashed border-surface-border pt-3">
      <summary className="cursor-pointer text-sm font-medium text-brand-600 marker:text-ink-400">
        {label}
      </summary>
      <ol className="mb-0 mt-2 list-decimal space-y-2 pl-5 text-sm text-ink-700">
        {entries.map((entry, index) => (
          <li key={index}>
            <span className="mr-1 rounded bg-surface-muted px-1 py-0.5 font-mono text-xs text-ink-600">
              {entry.rule}
            </span>{' '}
            {entry.message}
            {entry.formula ? (
              <div className="mt-0.5 font-mono text-xs text-ink-500">
                <code>{entry.formula}</code>
              </div>
            ) : null}
            {entry.inputs ? (
              <div className="mt-0.5 font-mono text-xs text-ink-500">
                inputs: {Object.entries(entry.inputs)
                  .map(([key, value]) => `${key}=${String(value)}`)
                  .join(', ')}
              </div>
            ) : null}
            {entry.output !== undefined && entry.output !== null ? (
              <div className="mt-0.5 font-mono text-xs text-ink-500">output: {String(entry.output)}</div>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  );
}
