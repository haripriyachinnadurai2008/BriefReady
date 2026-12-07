export function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function formatRelativeTime(iso) {
  if (!iso) return '—';
  try {
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return String(iso);
    const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
    if (diffSec < 45) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 14) return `${diffDay}d ago`;
    return formatDateTime(iso);
  } catch {
    return String(iso);
  }
}

export function formatScore(score) {
  const num = Number(score ?? 0);
  return Number.isInteger(num) ? `${num}` : num.toFixed(1);
}

export const PROVENANCE_LABELS = {
  client_said: 'Client said',
  client_reply: 'Client reply',
  you_added: 'You added',
  approved_suggestion: 'Approved suggestion',
  to_be_confirmed: 'To be confirmed',
};

export const STATUS_META = {
  confirmed: {
    label: 'Confirmed',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  },
  unclear: {
    label: 'Unclear',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  },
  missing: {
    label: 'Missing',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  },
  pending_review: {
    label: 'Pending Review',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
  },
};

export const VERDICT_META = {
  RED: {
    label: 'RED — Not Safe to Start',
    short: 'RED',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/50',
    barClass: 'bg-rose-500',
  },
  AMBER: {
    label: 'AMBER — Clarify Before Locking Scope',
    short: 'AMBER',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/50',
    barClass: 'bg-amber-400',
  },
  GREEN: {
    label: 'GREEN — Safe to Start',
    short: 'GREEN',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/50',
    barClass: 'bg-emerald-400',
  },
};

export const PRIORITY_META = {
  blocking: {
    label: 'Blocking',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  },
  important: {
    label: 'Important',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  },
  nice_to_know: {
    label: 'Nice-to-know',
    badgeClass: 'bg-slate-700/60 text-slate-300 border-slate-600',
  },
};
