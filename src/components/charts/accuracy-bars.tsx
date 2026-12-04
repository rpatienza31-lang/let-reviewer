// Accuracy per topic (or area) as horizontal bars, weakest first. One hue; values in text ink;
// 4px rounded data ends; 2px gap between rows. Plain HTML, so it reads as a list to screen readers.

export type AccuracyRow = { id: string; label: string; correct: number; answered: number };

/** Shows the weakest `limit` rows; the rest sit behind "Show all". */
export function AccuracyBars({ rows, label, limit }: { rows: AccuracyRow[]; label: string; limit?: number }) {
  const sorted = [...rows]
    .filter((r) => r.answered > 0)
    .sort((a, b) => a.correct / a.answered - b.correct / b.answered || b.answered - a.answered);
  if (!sorted.length) return null;
  if (limit && sorted.length > limit + 1) {
    return (
      <div className="flex flex-col gap-2.5">
        <Bars rows={sorted.slice(0, limit)} label={`${label} (weakest ${limit})`} />
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-brand">Show all {sorted.length}</summary>
          <Bars rows={sorted.slice(limit)} label={`${label} (the rest)`} />
        </details>
      </div>
    );
  }
  return <Bars rows={sorted} label={label} />;
}

function Bars({ rows, label }: { rows: AccuracyRow[]; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-col gap-2.5">
      {rows.map((r) => {
        const pct = Math.round((r.correct / r.answered) * 100);
        return (
          <li key={r.id} title={`${r.label}: ${pct}% correct (${r.correct} of ${r.answered})`}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{r.label}</span>
              <span className="shrink-0 tabular-nums">
                <strong>{pct}%</strong> <span className="text-muted">· {r.correct}/{r.answered}</span>
              </span>
            </div>
            <div className="mt-1 h-2.5 rounded bg-brand-soft" aria-hidden="true">
              <div className="h-full rounded bg-brand" style={{ width: `${Math.max(pct, 2)}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
