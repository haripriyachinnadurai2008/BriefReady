import { Quote, Sparkles, UserCheck, UserPlus, HelpCircle } from 'lucide-react';
import { PROVENANCE_LABELS } from '../utils/formatters';

export function ProvenanceBadge({ provenance = 'to_be_confirmed', quote }) {
  const styles = {
    client_said:
      'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/35',
    client_reply:
      'bg-cyan-50 text-cyan-800 border-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/35',
    client_affirmed:
      'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/45',
    you_added:
      'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-700/70 dark:text-slate-200 dark:border-slate-600',
    approved_suggestion:
      'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/40',
    to_be_confirmed:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/35',
  };

  const icons = {
    client_said: Quote,
    client_reply: Quote,
    client_affirmed: HelpCircle,
    you_added: UserPlus,
    approved_suggestion: UserCheck,
    to_be_confirmed: Sparkles,
  };

  const Icon = icons[provenance] || HelpCircle;
  const label = PROVENANCE_LABELS[provenance] || 'To be confirmed';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${styles[provenance] || styles.to_be_confirmed}`}
      title={quote ? `Evidence quote: "${quote}"` : label}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
