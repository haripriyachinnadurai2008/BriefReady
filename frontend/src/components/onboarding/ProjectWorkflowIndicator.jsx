import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, Clock, Circle, Lock } from 'lucide-react';
import { computeWorkflowSteps } from '../../utils/onboarding';

const STATUS_META = {
  Completed: {
    icon: CheckCircle2,
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
    card: 'border-emerald-200/80 bg-white dark:border-emerald-500/20 dark:bg-slate-900/70',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
  },
  'In progress': {
    icon: Clock,
    badge: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300',
    card: 'border-blue-200/90 bg-white dark:border-blue-500/25 dark:bg-slate-900/70',
    iconColor: 'text-blue-600 dark:text-blue-400',
  },
  'Needs attention': {
    icon: AlertTriangle,
    badge: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
    card: 'border-amber-200/90 bg-white dark:border-amber-500/25 dark:bg-slate-900/70',
    iconColor: 'text-amber-600 dark:text-amber-400',
  },
  'Not started': {
    icon: Circle,
    badge: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400',
    card: 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/50',
    iconColor: 'text-slate-400 dark:text-slate-500',
  },
  Unavailable: {
    icon: Lock,
    badge: 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500',
    card: 'border-slate-200 bg-slate-50/70 opacity-75 dark:border-slate-800 dark:bg-slate-900/30',
    iconColor: 'text-slate-400 dark:text-slate-600',
  },
};

export default function ProjectWorkflowIndicator({ project }) {
  const steps = computeWorkflowSteps(project);

  return (
    <section
      aria-label="Project workflow progress"
      className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/80"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
          Project Workflow
        </h3>
        <span className="text-[11px] text-[#64748B] dark:text-slate-400">
          Click any step to open its tab
        </span>
      </div>

      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
        {steps.map((step) => {
          const meta = STATUS_META[step.status] || STATUS_META['Not started'];
          const Icon = meta.icon;
          const isUnavailable = step.status === 'Unavailable' || !step.to;

          const content = (
            <div className="flex h-full flex-col justify-between gap-1.5">
              <div className="flex items-start justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#172033] dark:text-white">
                  <span className="text-[11px] font-bold text-[#64748B] dark:text-slate-400">
                    {step.id}.
                  </span>
                  {step.label}
                </span>
                <Icon className={`h-3.5 w-3.5 shrink-0 ${meta.iconColor}`} aria-hidden="true" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="truncate text-[11px] text-[#64748B] dark:text-slate-400" title={step.detail}>
                  {step.detail}
                </span>
                <span className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badge}`}>
                  {step.status}
                </span>
              </div>
            </div>
          );

          if (isUnavailable) {
            return (
              <li
                key={step.id}
                aria-disabled="true"
                className={`rounded-xl border p-2.5 ${meta.card}`}
              >
                {content}
              </li>
            );
          }

          return (
            <li key={step.id}>
              <Link
                to={step.to}
                className={`block h-full rounded-xl border p-2.5 transition hover:border-blue-400 hover:shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500 dark:hover:border-blue-500/60 ${meta.card}`}
              >
                {content}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
