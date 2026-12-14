import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Sparkles, CheckCircle2, AlertTriangle, Compass } from 'lucide-react';
import { computeNextAction } from '../../utils/onboarding';

const TONE_STYLES = {
  red: {
    container: 'border-rose-200 bg-rose-50/70 dark:border-rose-500/30 dark:bg-rose-950/20',
    badge: 'border-rose-200 bg-white text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300',
    icon: AlertTriangle,
    iconTone: 'text-rose-600 dark:text-rose-400',
  },
  amber: {
    container: 'border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-950/20',
    badge: 'border-amber-200 bg-white text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
    icon: Compass,
    iconTone: 'text-amber-600 dark:text-amber-400',
  },
  green: {
    container: 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-950/20',
    badge: 'border-emerald-200 bg-white text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
    icon: CheckCircle2,
    iconTone: 'text-emerald-600 dark:text-emerald-400',
  },
  blue: {
    container: 'border-blue-200 bg-blue-50/60 dark:border-blue-500/30 dark:bg-blue-950/20',
    badge: 'border-blue-200 bg-white text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300',
    icon: Sparkles,
    iconTone: 'text-blue-600 dark:text-blue-400',
  },
};

export default function WhatHappensNextCard({
  project,
  projectsCount = 0,
  onLoadExample,
  loadingExample = false,
  contextLabel = 'What happens next?',
  compact = false,
}) {
  const action = computeNextAction(project, projectsCount);
  const style = TONE_STYLES[action.tone] || TONE_STYLES.blue;
  const Icon = style.icon;

  return (
    <section
      aria-label="What happens next"
      data-tour="next-action"
      className={`rounded-2xl border shadow-sm transition ${style.container} ${compact ? 'p-4' : 'p-5'}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              <Icon className={`h-3.5 w-3.5 ${style.iconTone}`} aria-hidden="true" />
              {contextLabel}
            </span>
            {project?.name && (
              <span className="text-xs font-medium text-[#64748B] dark:text-slate-400">
                — {project.name}
              </span>
            )}
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${style.badge}`}>
              {action.badge}
            </span>
          </div>
          <h3 className="text-base font-bold text-[#172033] dark:text-white">
            {action.title}
          </h3>
          <p className="text-xs leading-relaxed text-[#64748B] dark:text-slate-300">
            {action.description}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {action.secondaryAction === 'load_example' && onLoadExample && (
            <button
              type="button"
              onClick={onLoadExample}
              disabled={loadingExample}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#172033] transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              {loadingExample ? 'Loading...' : action.secondaryLabel}
            </button>
          )}
          {action.to && (
            <Link
              to={action.to}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900"
            >
              {action.ctaLabel}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
