import { Quote, Sparkles, UserCheck, UserPlus, HelpCircle } from 'lucide-react';
import { PROVENANCE_LABELS } from '../utils/formatters';

export function ProvenanceBadge({ provenance = 'to_be_confirmed', quote }) {
  const styles = {
    client_said: 'bg-blue-500/15 text-blue-300 border-blue-500/35',
    client_reply: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
    you_added: 'bg-slate-700/70 text-slate-200 border-slate-600',
    approved_suggestion: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
    to_be_confirmed: 'bg-amber-500/10 text-amber-300 border-amber-500/35',
  };

  const icons = {
    client_said: Quote,
    client_reply: Quote,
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
