import { Bot, Cpu, Database } from 'lucide-react';

export function ModeBadge({ mode = 'rule_based', notice, modeBadge }) {
  const styles = {
    ai: {
      cls: 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/40',
      icon: Bot,
      fallbackText: 'AI mode active',
    },
    rule_based: {
      cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40',
      icon: Cpu,
      fallbackText: 'AI unavailable, rule-based results only',
    },
    sample_data: {
      cls: 'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/40',
      icon: Database,
      fallbackText: 'Sample data preset (rule-based verification)',
    },
  };

  const cfg = styles[mode] || styles.rule_based;
  const Icon = cfg.icon;
  const text = modeBadge || notice || cfg.fallbackText;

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
