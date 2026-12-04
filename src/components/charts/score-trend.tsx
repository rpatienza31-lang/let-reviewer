// Mock-exam score trend: one series (so no legend; the heading names it), 2px line, 8px dots,
// recessive grid, a labelled 75% pass line, native tooltips, and a table view.
// Server-rendered SVG — no chart library, no client JavaScript.

export type ScorePoint = { id: string; pct: number; label: string; detail: string };

const W = 320;
const H = 168;
const PAD = { top: 12, right: 40, bottom: 26, left: 32 };
const PASS = 75;

export function ScoreTrend({ points, caption }: { points: ScorePoint[]; caption: string }) {
  if (!points.length) return null;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (pct: number) => PAD.top + innerH - (pct / 100) * innerH;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  // Label the first and last attempts on the x-axis only (selective labels).
  const xLabels = points.length === 1 ? [0] : [0, points.length - 1];

  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${caption}. Latest: ${last.pct}%.`} className="h-auto w-full overflow-visible">
        {[0, 25, 50, 100].map((g) => (
          <g key={g}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(g)} y2={y(g)} className="stroke-border" strokeWidth={1} />
            <text x={PAD.left - 6} y={y(g)} dy="0.35em" textAnchor="end" className="fill-muted text-[10px]">{g}</text>
          </g>
        ))}
        {/* Passing reference */}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(PASS)} y2={y(PASS)} className="stroke-text" strokeWidth={1} strokeDasharray="4 3" opacity={0.6} />
        <text x={W - PAD.right + 4} y={y(PASS)} dy="0.35em" className="fill-text text-[10px] font-semibold">75 pass</text>

        <path d={path} fill="none" className="stroke-brand" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <g key={p.id} tabIndex={0} className="outline-none [&:focus-visible>circle:last-child]:stroke-sun">
            <title>{`${p.label}: ${p.pct}% (${p.detail})`}</title>
            <circle cx={x(i)} cy={y(p.pct)} r={14} fill="transparent" />{/* hit target larger than the mark */}
            <circle cx={x(i)} cy={y(p.pct)} r={4} className="fill-brand stroke-surface" strokeWidth={2} />
          </g>
        ))}
        {/* Direct label on the latest point only */}
        <text x={x(points.length - 1)} y={y(last.pct) - 10} textAnchor="middle" className="fill-text text-[11px] font-bold">{last.pct}%</text>
        {xLabels.map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor={points.length === 1 ? "middle" : i === 0 ? "start" : "end"} className="fill-muted text-[10px]">
            {points[i].label}
          </text>
        ))}
      </svg>
      <figcaption className="sr-only">{caption}</figcaption>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand">Show as table</summary>
        <table className="w-full text-left">
          <thead><tr className="text-muted"><th className="py-1 font-medium">Attempt</th><th className="py-1 font-medium">Score</th><th className="py-1 font-medium">Details</th></tr></thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.id} className="border-t border-border"><td className="py-1.5">{p.label}</td><td className="py-1.5 font-semibold">{p.pct}%</td><td className="py-1.5 text-muted">{p.detail}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
