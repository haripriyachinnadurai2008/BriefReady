import React from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  CheckCircle2,
  Compass,
  FileDown,
  Gauge,
  GitMerge,
  HelpCircle,
  MessageSquare,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { useOnboarding } from '../context/OnboardingContext';

const HOW_IT_WORKS_SECTIONS = [
  {
    icon: MessageSquare,
    title: '1. Import conversations & assign who is the Client',
    body: 'On New Brief, paste raw messages or upload WhatsApp (.txt), email (.eml or pasted threads), or Slack (.json/.zip or pasted chat). On multi-speaker imports, assign each participant role (Client, Builder/team, Other, Ignore). Only messages from speakers marked as Client can produce "Client said" evidence.',
  },
  {
    icon: Sparkles,
    title: '2. Requirement extraction & mode badge',
    body: 'Requirements are structured across Scope, Deadline, Content & Assets, Technical & Hosting, and Budget. The header mode badge shows honestly whether verification ran with two AI models, a single failover model, or deterministic rule-based mode (and when a sample preset is loaded).',
  },
  {
    icon: ShieldCheck,
    title: '3. Evidence checks (Trust Layer: quote + meaning)',
    body: 'Every extracted claim passes two backend checks: Check A verifies the exact quote exists inside a Client message, and Check B checks whether that quote actually supports or contradicts the requirement. If a claim is negated, deferred, unquoted, or changes numbers without quote support, it cannot become Confirmed.',
  },
  {
    icon: ShieldAlert,
    title: '4. Assumption Firewall',
    body: 'AI suggestions ("AI assumption") and team ideas ("Builder-proposed") are isolated from confirmed scope. Review them in the Pending, Approved, Rejected, and Asked client tabs, or send a question to confirm with the client.',
  },
  {
    icon: HelpCircle,
    title: '5. Debt Tracker & Clarification Questions',
    body: 'Open ambiguities and unmade decisions are grouped by Blocking, Important, and Nice-to-know priority. Debt items sync two-way with Clarification Questions, where you can copy grouped messages for WhatsApp or email or create a shareable question link.',
  },
  {
    icon: Gauge,
    title: '6. Safe-to-Start gate (Readiness)',
    body: 'Deterministic backend Python code computes S = Σ(weight × completion) across five weighted pillars (30/25/20/15/10): Confirmed = 1, Unclear = 0.5, Missing = 0. Critical blockers, contradictions, and Path-to-Green steps show exactly what keeps the project RED or AMBER.',
  },
  {
    icon: GitMerge,
    title: '7. Reply Merge & Version History',
    body: 'Paste client replies into Reply Merge to run Trust Layer verification on the update and inspect a before/after score diff. Conflicting values (like a changed budget) raise a contradiction review card instead of overwriting silently. Applying saves an immutable version snapshot.',
  },
  {
    icon: FileDown,
    title: '8. Final Brief & Client Sign-Off Pack',
    body: 'Export Brief lets you preview verified scope, approved suggestions, pending items, and open decisions as PDF or Markdown. Once Readiness reaches GREEN, you can approve Acceptance Criteria and generate the immutable Client Sign-Off Pack.',
  },
];

const GLOSSARY_ITEMS = [
  {
    term: 'Confirmed',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300',
    meaning: 'Supported by an exact quote from a Client-role message and verified in Brief Workspace (worth 1.0 completion in its pillar).',
  },
  {
    term: 'Unclear',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300',
    meaning: 'Client mentioned something vague (for example "soon" or "around 5 pages") or partially specified (worth 0.5 completion until clarified).',
  },
  {
    term: 'Missing',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300',
    meaning: 'No verified client evidence exists yet for that requirement (worth 0 completion; blocks GREEN if it is a critical item).',
  },
  {
    term: 'Needs Human Review (Pending review)',
    badgeClass: 'border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-300',
    meaning: 'Flagged for explicit human confirmation—such as when models disagree, a client replies with a short affirmation ("yes"), or rules-only mode requires manual approval.',
  },
  {
    term: 'Client said',
    badgeClass: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300',
    meaning: 'Provenance label showing the requirement traces back to an exact quote inside a Client message with sender and timestamp.',
  },
  {
    term: 'You added',
    badgeClass: 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
    meaning: 'Provenance label for requirements, edits, exclusions, or acceptance criteria entered directly by you rather than quoted from a client message.',
  },
  {
    term: 'RED',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300',
    meaning: 'Do not start: Readiness score < 45, or a critical item (core deliverable, deadline, budget) is Missing, or an open contradiction exists.',
  },
  {
    term: 'AMBER',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300',
    meaning: 'Clarify before locking scope: Not RED, yet score < 80 or one of the three critical items is still Unclear instead of Confirmed.',
  },
  {
    term: 'GREEN',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300',
    meaning: 'Proceed to scope sign-off: Not RED, score >= 80, and all three critical gates (core deliverable, deadline, budget) are Confirmed.',
  },
];

export function HelpPage() {
  const { startTour } = useOnboarding();

  return (
    <AppLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-[#172033] dark:text-white">
              <BookOpen className="h-6 w-6 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
              <span>How BriefReady Works</span>
            </h1>
            <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
              Concise reference covering every verified workflow step, mode badge, and status definition in this app.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => startTour(0)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Take a tour</span>
            </button>
            <Link
              to="/new"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#172033] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Create New Brief
            </Link>
          </div>
        </div>

        {/* Plain Human Approval Callout */}
        <section
          aria-label="Human approval requirement"
          className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 dark:border-amber-500/35 dark:bg-amber-950/25"
        >
          <div className="flex items-start gap-3">
            <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <div className="space-y-1 text-xs">
              <h2 className="font-bold text-amber-950 dark:text-amber-100">
                All results require human approval before locking scope
              </h2>
              <p className="leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                BriefReady follows one rule: <strong>AI interprets, backend checks evidence, humans decide.</strong> Automated extraction,
                cross-model checks, rule-based fallbacks, and AI-drafted acceptance criteria assist your review—they do not replace human
                approval or sign-off.
              </p>
            </div>
          </div>
        </section>

        {/* Workflow Guide */}
        <section aria-labelledby="workflow-guide-heading" className="space-y-3">
          <h2 id="workflow-guide-heading" className="text-sm font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            Implemented Workflow Features
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {HOW_IT_WORKS_SECTIONS.map((sec) => {
              const Icon = sec.icon;
              return (
                <article
                  key={sec.title}
                  className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]/85"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-[#2563EB] dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <h3 className="text-sm font-bold text-[#172033] dark:text-white">{sec.title}</h3>
                  </div>
                  <p className="mt-2.5 text-xs leading-relaxed text-[#64748B] dark:text-slate-300">
                    {sec.body}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* Glossary */}
        <section
          aria-labelledby="glossary-heading"
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0B1120]/85"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 id="glossary-heading" className="text-base font-bold text-[#172033] dark:text-white">
                Status &amp; Verification Glossary
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B] dark:text-slate-400">
                Plain definitions for every status badge, provenance label, and readiness gate in BriefReady.
              </p>
            </div>
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          </div>

          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {GLOSSARY_ITEMS.map((item) => (
              <div
                key={item.term}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-slate-800 dark:bg-slate-900/75"
              >
                <dt>
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${item.badgeClass}`}>
                    {item.term}
                  </span>
                </dt>
                <dd className="mt-2 text-xs leading-relaxed text-[#334155] dark:text-slate-300">
                  {item.meaning}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </AppLayout>
  );
}
export default HelpPage;
