import { AlertTriangle, CheckCircle2, HelpCircle, ShieldAlert, XCircle } from 'lucide-react';
import { PRIORITY_META, STATUS_META, VERDICT_META } from '../utils/formatters';

export function StatusBadge({ status }) {
  const meta = STATUS_META[status] || STATUS_META.missing;
  const icons = {
    confirmed: CheckCircle2,
    unclear: HelpCircle,
    missing: XCircle,
    pending_review: AlertTriangle,
  };
  const Icon = icons[status] || XCircle;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${meta.badgeClass}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function VerdictBadge({ verdict = 'RED', showFull = true }) {
  const meta = VERDICT_META[verdict] || VERDICT_META.RED;
  const icons = {
    RED: ShieldAlert,
    AMBER: AlertTriangle,
    GREEN: CheckCircle2,
  };
  const Icon = icons[verdict] || ShieldAlert;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold tracking-wide ${meta.badgeClass}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{showFull ? meta.label : meta.short}</span>
    </span>
  );
}

export function PriorityBadge({ priority = 'important' }) {
  const meta = PRIORITY_META[priority] || PRIORITY_META.important;
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
}
