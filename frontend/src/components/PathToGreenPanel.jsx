import { CheckCircle2, KeyRound, TrendingUp, XCircle } from 'lucide-react';
import { formatScore } from '../utils/formatters';
import { PriorityBadge } from './StatusBadge';

export function PathToGreenPanel({ pathToGreen }) {
  if (!pathToGreen) return null;

  const score = Number(pathToGreen.current_score ?? 0);
  const target = Number(pathToGreen.target_score ?? 80);
  const progressPct = Math.min(100, Math.round((score / target) * 100));
  const steps = pathToGreen.steps || [];
  const criticals = pathToGreen.critical_checklist || [];

  return (
    <div
      data-testid="path-to-green-panel"
      className="rounded-xl border border-slate-800 bg-navy-900/85 p-5 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <TrendingUp className="h-4 w-4 text-emerald-400" />
            <span>Path to Green (Deterministic Score Simulator)</span>
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Exact points each open item gains if confirmed, computed by backend scoring rules.
          </p>
        </div>

        <div className="text-right">
          <span className="font-mono text-lg font-extrabold text-white">
            {formatScore(score)} / {target}
          </span>
          <p className="text-[11px] text-slate-400">
            {pathToGreen.points_needed_for_80 > 0
              ? `${formatScore(pathToGreen.points_needed_for_80)} pts needed for GREEN threshold`
              : 'Score meets 80+ GREEN threshold'}
          </p>
        </div>
      </div>

      {/* Progress bar toward 80 */}
      <div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-all duration-500 motion-reduce:transition-none ${
              score >= 80 && criticals.every((c) => c.confirmed)
                ? 'bg-emerald-400'
                : score >= 45
                  ? 'bg-amber-400'
                  : 'bg-rose-500'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-400">
          <span>0</span>
          <span>Target: 80 GREEN</span>
        </div>
      </div>

      {/* 3 Critical Items Checklist */}
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          3 Critical Items Required for GREEN
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {criticals.map((item) => (
            <div
              key={item.key}
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                item.confirmed
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              }`}
            >
              <span className="font-semibold">{item.label}</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                {item.confirmed ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Confirmed</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5 text-rose-400" />
                    <span>{item.status}</span>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Ranked Path Steps */}
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          Ranked Actions to Unlock Readiness ({steps.length} Open)
        </p>
        {steps.length === 0 ? (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            All checklist items are confirmed — project is ready for scope sign-off!
          </div>
        ) : (
          <div className="space-y-2.5">
            {steps.map((step, idx) => (
              <div
                key={step.requirement_id}
                className="rounded-lg border border-slate-800 bg-navy-950/80 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-slate-400">#{idx + 1}</span>
                    <span className="font-bold text-white">{step.title}</span>
                    <PriorityBadge priority={step.priority} />
                    {step.unlocks_critical && (
                      <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                        <KeyRound className="h-3 w-3" />
                        <span>Unlocks Critical: {step.unlocks_critical}</span>
                      </span>
                    )}
                  </div>
                  <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-300">
                    +{formatScore(step.points_gain)} points
                  </span>
                </div>
                <p className="mt-1.5 text-slate-300">{step.question}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
