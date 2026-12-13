import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';

export function TrustPipelineBanner({ stats }) {
  const [activeStep, setActiveStep] = useState(3);

  useEffect(() => {
    if (!stats) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setActiveStep(3);
      return;
    }
    setActiveStep(0);
    const t1 = setTimeout(() => setActiveStep(1), 220);
    const t2 = setTimeout(() => setActiveStep(2), 440);
    const t3 = setTimeout(() => setActiveStep(3), 660);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [stats]);

  if (!stats) return null;

  const steps = [
    {
      icon: Sparkles,
      label: `AI proposed ${stats.claims_proposed_by_ai ?? 0} claims`,
      sub: 'Extracted candidates',
      color: 'text-blue-300 border-blue-500/40 bg-blue-500/10',
    },
    {
      icon: SearchCheck,
      label: `Quote check (${stats.passed_quote_check ?? 0} found)`,
      sub: `${stats.demoted_to_suggestion ?? 0} demoted`,
      color: 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10',
    },
    {
      icon: ShieldCheck,
      label: `Meaning check (${stats.supported_by_meaning_check ?? 0} supported)`,
      sub: 'Negation & ambiguity guard',
      color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10',
    },
    {
      icon: UserCheck,
      label: `Human review (${stats.sent_to_review ?? 0} flagged)`,
      sub: 'Unclear / contradicted',
      color: 'text-violet-300 border-violet-500/40 bg-violet-500/10',
    },
  ];

  return (
    <div
      data-testid="trust-pipeline-banner"
      className="rounded-xl border border-slate-800 bg-navy-950/80 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
          Trust Layer Pipeline Execution
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {(stats.disagreements ?? 0) > 0 && (
            <span className="rounded-md border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
              {stats.disagreements} model disagreement(s)
            </span>
          )}
          {(stats.single_model_checks ?? 0) > 0 && (
            <span className="rounded-md border border-cyan-500/45 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-200">
              {stats.single_model_checks} single-model check(s)
            </span>
          )}
          <span className="text-[11px] text-slate-400">
            Every claim must pass Quote + Meaning verification before Confirmed
          </span>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((step, idx) => {
          const Icon = step.icon;
          const visible = activeStep >= idx;
          return (
            <div key={step.label} className="flex items-center gap-2">
              <div
                className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2.5 transition-all duration-300 motion-reduce:transition-none ${
                  visible ? `${step.color} opacity-100 translate-y-0` : 'border-slate-800 bg-navy-900/40 opacity-40 translate-y-1'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white">{step.label}</p>
                  <p className="truncate text-[11px] opacity-80">{step.sub}</p>
                </div>
              </div>
              {idx < steps.length - 1 && (
                <ArrowRight className="hidden h-4 w-4 shrink-0 text-slate-600 lg:block" aria-hidden="true" />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CaughtByBriefReadyPanel({ rejectedClaims = [] }) {
  return (
    <div
      data-testid="caught-by-briefready"
      className="rounded-xl border border-amber-500/35 bg-amber-950/15 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-bold text-amber-200">
          <ShieldAlert className="h-4 w-4 text-amber-400" />
          <span>Caught by BriefReady ({rejectedClaims.length})</span>
        </h4>
        <span className="text-[11px] text-amber-300/80">
          Blocked from becoming false Confirmed requirements
        </span>
      </div>

      {rejectedClaims.length === 0 ? (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <span>No unsupported, contradicted, or vague claims were caught in this run.</span>
        </div>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {rejectedClaims.map((claim, idx) => {
            const stageLabel =
              claim.stage_failed === 'non_client_speaker'
                ? 'Non-client proposal blocked'
                : claim.stage_failed === 'quote_check'
                  ? 'Quote not found ✗'
                  : claim.stage_failed === 'vague_wording'
                    ? 'Vague wording flagged'
                    : 'Meaning check blocked';
            return (
              <li
                key={`${claim.title}-${idx}`}
                className="rounded-lg border border-amber-500/25 bg-navy-900/90 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span className="font-bold text-white">{claim.title}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {claim.category}
                    </span>
                  </div>
                  <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                    {stageLabel}
                  </span>
                </div>
                <p className="mt-1.5 text-slate-300">{claim.statement}</p>
                <p className="mt-1 font-medium text-amber-300">Reason: {claim.reason}</p>
                {claim.previous_value && (
                  <p className="mt-1 text-[11px] text-amber-200">
                    Previous value: {claim.previous_value}
                    {claim.previous_quote ? ` ("${claim.previous_quote}")` : ''}
                  </p>
                )}
                {claim.evidence_quote && (
                  <p className="mt-1 font-mono text-[11px] text-slate-400">
                    Quote{claim.source_sender ? ` (${claim.source_sender}${claim.source_timestamp ? `, ${claim.source_timestamp}` : ''})` : ''}: &quot;{claim.evidence_quote}&quot;
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
