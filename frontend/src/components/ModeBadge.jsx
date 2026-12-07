import { Bot, Cpu, Database } from 'lucide-react';

export function ModeBadge({ mode = 'rule_based', notice }) {
  const styles = {
    ai: {
      cls: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
      icon: Bot,
      fallbackText: 'AI mode active (Groq)',
    },
    rule_based: {
      cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
      icon: Cpu,
      fallbackText: 'AI unavailable, rule-based results only',
    },
    sample_data: {
      cls: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
      icon: Database,
      fallbackText: 'Sample data preset (rule-based verification)',
    },
  };

  const cfg = styles[mode] || styles.rule_based;
  const Icon = cfg.icon;
  const text = notice || cfg.fallbackText;

  return (
    <span
      data-testid="mode-badge"
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${cfg.cls}`}
      title="Execution mode indicator — BriefReady never mislabels rule-based or sample results as AI"
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{text}</span>
    </span>
  );
}
