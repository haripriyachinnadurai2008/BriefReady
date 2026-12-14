import React from 'react';
import { Sparkles, ShieldCheck, UserCheck, Compass, X } from 'lucide-react';
import { useOnboarding } from '../../context/OnboardingContext';

const PRINCIPLES = [
  {
    icon: Sparkles,
    title: 'Understand',
    detail: 'AI extracts requirements, risks, and dates from pasted or imported chats.',
    tone: 'text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/20',
  },
  {
    icon: ShieldCheck,
    title: 'Verify',
    detail: 'Backend code checks exact quotes, speaker roles, and ambiguities.',
    tone: 'text-violet-600 dark:text-violet-400 bg-violet-500/10 border-violet-500/20',
  },
  {
    icon: UserCheck,
    title: 'Approve',
    detail: 'Humans review flagged claims and decide before scope is locked.',
    tone: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  },
];

export default function WelcomePanel() {
  const { welcomeDismissed, dismissWelcome, startTour } = useOnboarding();

  if (welcomeDismissed) return null;

  return (
    <section
      aria-labelledby="welcome-briefready-heading"
      className="relative overflow-hidden rounded-2xl border border-blue-200 bg-gradient-to-br from-white via-blue-50/40 to-indigo-50/40 p-5 shadow-sm dark:border-blue-500/30 dark:from-slate-900 dark:via-slate-900/95 dark:to-indigo-950/30"
    >
      <button
        type="button"
        onClick={dismissWelcome}
        aria-label="Dismiss welcome panel"
        title="Hide welcome panel"
        className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>

      <div className="pr-8">
        <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300">
          First-time guide
        </span>
        <h2
          id="welcome-briefready-heading"
          className="mt-2 text-lg font-bold text-[#172033] dark:text-white"
        >
          Welcome to BriefReady
        </h2>
        <p className="mt-1 text-sm text-[#64748B] dark:text-slate-300">
          Turn client conversations into clear, verified project briefs.
        </p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {PRINCIPLES.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="rounded-xl border border-slate-200/90 bg-white/90 p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900/80"
            >
              <div className="flex items-center gap-2">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg border ${item.tone}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="text-sm font-semibold text-[#172033] dark:text-white">
                  {item.title}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#64748B] dark:text-slate-400">
                {item.detail}
              </p>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => startTour(0)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900"
        >
          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          Start guided tour
        </button>
        <button
          type="button"
          onClick={dismissWelcome}
          className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#172033] transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:focus:ring-offset-slate-900"
        >
          Explore dashboard
        </button>
      </div>
    </section>
  );
}
