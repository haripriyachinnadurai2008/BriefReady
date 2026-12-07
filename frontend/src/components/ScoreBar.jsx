import { formatScore, VERDICT_META } from '../utils/formatters';
import { VerdictBadge } from './StatusBadge';

export function ScoreBar({ readiness, compact = false }) {
  if (!readiness) return null;

  const score = Math.max(0, Math.min(100, Number(readiness.overall_score ?? 0)));
  const verdict = readiness.verdict || 'RED';
  const meta = VERDICT_META[verdict] || VERDICT_META.RED;

  return (
    <div className="rounded-xl border border-slate-800 bg-navy-900/90 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Safe-to-Start Readiness Gate
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-white" data-testid="readiness-score">
              {formatScore(score)}/100
            </span>
            <span className="text-xs text-slate-400">{readiness.verdict_headline}</span>
          </div>
        </div>
        <VerdictBadge verdict={verdict} showFull={false} />
      </div>

      {/* Score bar with explicit markers at 45 and 80 */}
      <div className="relative mt-4 pt-4">
        <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-800">
          {/* Zone guides */}
          <div className="absolute inset-y-0 left-0 w-[45%] border-r border-slate-700/80 bg-rose-500/10" />
          <div className="absolute inset-y-0 left-[45%] w-[35%] border-r border-slate-700/80 bg-amber-500/10" />
          <div className="absolute inset-y-0 left-[80%] w-[20%] bg-emerald-500/10" />
          {/* Actual progress */}
          <div
            className={`relative h-full rounded-full transition-all duration-500 ${meta.barClass}`}
            style={{ width: `${score}%` }}
          />
        </div>

        {/* Threshold marker labels */}
        <div className="pointer-events-none relative mt-1 h-4 text-[10px] font-mono text-slate-400">
          <span className="absolute left-0">0 RED</span>
          <span className="absolute left-[45%] -translate-x-1/2 text-rose-300">45</span>
          <span className="absolute left-[80%] -translate-x-1/2 text-emerald-300">80</span>
          <span className="absolute right-0 text-emerald-300">100 GREEN</span>
        </div>
      </div>

      {!compact && readiness.pillars?.length > 0 && (
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {readiness.pillars.map((p) => (
            <div
              key={p.key}
              className="rounded-lg border border-slate-800 bg-navy-950/70 px-3 py-2"
            >
              <div className="flex items-center justify-between gap-1 text-[11px] text-slate-400">
                <span className="truncate font-medium">{p.label}</span>
                <span className="font-mono text-slate-300">
                  {formatScore(p.weighted_score)}/{p.weight}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full ${
                    p.value === 1 ? 'bg-emerald-400' : p.value === 0 ? 'bg-rose-500' : 'bg-amber-400'
                  }`}
                  style={{ width: `${p.value * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
