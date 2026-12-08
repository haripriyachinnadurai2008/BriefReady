import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useProject } from '../context/ProjectContext';
import { api } from '../services/api';
import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  FileText,
  GitBranch,
  GitMerge,
  HelpCircle,
  History,
  Layers,
  MessageSquareWarning,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { MarketingLayout } from '../layouts/MarketingLayout';
import { InteractiveDemo } from '../components/InteractiveDemo';
import { ProvenanceBadge } from '../components/ProvenanceBadge';
import { ScoreBar } from '../components/ScoreBar';
import { StatusBadge } from '../components/StatusBadge';

const HERO_ILLUSTRATIVE_READINESS = {
  overall_score: 40,
  verdict: 'RED',
  verdict_headline: 'Do not quote or build; send Blocking questions',
  pillars: [
    { key: 'scope_deliverables', label: 'Scope & Deliverables', weight: 30, value: 0.5, weighted_score: 15 },
    { key: 'deadline_milestones', label: 'Deadline & Milestones', weight: 25, value: 0.5, weighted_score: 12.5 },
    { key: 'content_assets', label: 'Content & Assets', weight: 20, value: 0, weighted_score: 0 },
    { key: 'technical_hosting', label: 'Technical & Hosting', weight: 15, value: 0.5, weighted_score: 7.5 },
    { key: 'budget_commercials', label: 'Budget & Commercials', weight: 10, value: 0.5, weighted_score: 5 },
  ],
};

const HERO_ITEMS = [
  { label: 'Apparel store', status: 'confirmed', quote: 'e-commerce website for our clothing brand' },
  { label: 'Payment & order tracking', status: 'confirmed', quote: 'online payment options and order tracking' },
  { label: 'Design style', status: 'unclear', quote: 'modern ... Make it attractive' },
  { label: 'Deadline', status: 'unclear', quote: 'complete it quickly' },
  { label: 'Budget', status: 'unclear', quote: 'reasonable budget' },
  { label: 'Product content', status: 'missing', quote: 'Absent from message' },
];

const SAMPLE_GATE_READINESS = {
  overall_score: 77.5,
  verdict: 'AMBER',
  verdict_headline: 'Clarify before locking scope',
  pillars: [
    { key: 'scope_deliverables', label: 'Scope & Deliverables', weight: 30, value: 0.5, weighted_score: 15 },
    { key: 'deadline_milestones', label: 'Deadline & Milestones', weight: 25, value: 1, weighted_score: 25 },
    { key: 'content_assets', label: 'Content & Assets', weight: 20, value: 1, weighted_score: 20 },
    { key: 'technical_hosting', label: 'Technical & Hosting', weight: 15, value: 0.5, weighted_score: 7.5 },
    { key: 'budget_commercials', label: 'Budget & Commercials', weight: 10, value: 1, weighted_score: 10 },
  ],
};

const FEATURES = [
  {
    icon: FileText,
    title: 'Requirement Extraction',
    benefit: 'Structures messy WhatsApp, email, and chat pastes into 10 website/app categories.',
  },
  {
    icon: SearchCheck,
    title: 'Quote Verification',
    benefit: 'Checks every claim against normalized text with exact character offsets.',
  },
  {
    icon: ShieldCheck,
    title: 'Semantic Verification',
    benefit: 'Separate meaning judge catches negations and subjective wording before confirmation.',
  },
  {
    icon: ShieldAlert,
    title: 'Assumption Firewall',
    benefit: 'Separates client promises from AI suggestions so guesses never sneak into scope.',
  },
  {
    icon: HelpCircle,
    title: 'Clarification Questions',
    benefit: 'Generates plain-language, single-issue questions ranked Blocking to Nice-to-know.',
  },
  {
    icon: AlertOctagon,
    title: 'Assumption Debt Tracker',
    benefit: 'Tracks every unresolved risk, what it blocks, and suggested follow-up actions.',
  },
  {
    icon: GitMerge,
    title: 'Reply Merge',
    benefit: 'Verifies client replies, surfaces before/after diffs, and flags contradictions.',
  },
  {
    icon: ClipboardCheck,
    title: 'Safe-to-Start Gate',
    benefit: 'Deterministic RED / AMBER / GREEN verdict where missing criticals block GREEN.',
  },
  {
    icon: History,
    title: 'Version History',
    benefit: 'Appends immutable snapshots on every change so you can compare versions anytime.',
  },
  {
    icon: FileDown,
    title: 'Exportable Brief',
    benefit: 'Export verified briefs to PDF, Markdown, or JSON with provenance intact.',
  },
];

export function LandingPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { demoLogin, hasProvider } = useAuth();
  const { setActiveProjectId } = useProject();
  const [heroActiveIdx, setHeroActiveIdx] = useState(0);
  const [demoLoading, setDemoLoading] = useState(false);

  const handleTrySeededDemo = async () => {
    setDemoLoading(true);
    try {
      const res = hasProvider ? await demoLogin() : await api.demoLogin();
      if (res?.demo_project_id) {
        setActiveProjectId(res.demo_project_id);
        navigate(`/project/${res.demo_project_id}/workspace`);
      } else {
        navigate('/dashboard');
      }
    } catch {
      navigate('/login');
    } finally {
      setDemoLoading(false);
    }
  };

  useEffect(() => {
    if (location.hash) {
      const target = document.getElementById(location.hash.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' });
      }
    }
  }, [location.hash]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = setInterval(() => {
      setHeroActiveIdx((prev) => (prev + 1) % HERO_ITEMS.length);
    }, 1800);
    return () => clearInterval(timer);
  }, []);

  return (
    <MarketingLayout>
      {/* 1. HERO */}
      <section className="relative overflow-hidden border-b border-slate-800/80 bg-grid-pattern">
        <div className="hero-fade-overlay pointer-events-none absolute inset-0 bg-gradient-to-b from-blue-600/10 via-transparent to-[#070B14]" />
        <div className="relative mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/35 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Never build on an assumption again · AI interprets. Backend verifies.</span>
              </div>
              <h1 className="mt-5 text-4xl font-extrabold tracking-tight text-white sm:text-5xl lg:leading-[1.1]">
                Stop Guessing What Your Client Actually Wants.
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
                Turn unclear client messages into verified project requirements, meaningful
                clarification questions, and a project brief your team can confidently start with.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-glow transition hover:from-blue-500 hover:to-violet-500"
                >
                  <span>Get Started</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <button
                  type="button"
                  disabled={demoLoading}
                  onClick={handleTrySeededDemo}
                  className="inline-flex items-center gap-2 rounded-xl border border-blue-500/45 bg-blue-500/15 px-5 py-3 text-sm font-semibold text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-60"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>{demoLoading ? 'Loading Demo...' : 'Try Demo'}</span>
                </button>
                <a
                  href="#demo"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-navy-900 px-4 py-3 text-sm font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
                >
                  <span>Interactive Sandbox</span>
                </a>
              </div>

              <div className="mt-8 grid gap-3 sm:grid-cols-3">
                {[
                  'Find missing requirements.',
                  'Verify every extracted claim.',
                  'Know when a project is safe to start.',
                ].map((point) => (
                  <div
                    key={point}
                    className="flex items-start gap-2 rounded-lg border border-slate-800/90 bg-navy-900/80 p-3 text-xs font-medium text-slate-200"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
                    <span>{point}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Hero Live Component Visual */}
            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-slate-800 bg-navy-900/95 p-4 shadow-2xl sm:p-5">
                <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Raw Message vs Verified Analysis
                  </span>
                  <span className="rounded-full border border-violet-500/40 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-medium text-violet-300">
                    Illustrative example
                  </span>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  {/* Left: Client Message */}
                  <div className="rounded-xl border border-slate-800 bg-navy-950 p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Client Message (MSG-001)
                    </p>
                    <p className="mt-2 break-words font-mono text-xs leading-relaxed text-slate-200">
                      "Hi, we need a <mark className="rounded bg-amber-500/20 px-1 text-amber-200">modern</mark>{' '}
                      <mark className="rounded bg-emerald-500/20 px-1 text-emerald-200">e-commerce website</mark>{' '}
                      for our <mark className="rounded bg-emerald-500/20 px-1 text-emerald-200">clothing brand</mark>{' '}
                      with <mark className="rounded bg-emerald-500/20 px-1 text-emerald-200">online payment options and order tracking</mark>.
                      Make it <mark className="rounded bg-amber-500/20 px-1 text-amber-200">attractive</mark> and
                      complete it <mark className="rounded bg-amber-500/20 px-1 text-amber-200">quickly</mark> within a{' '}
                      <mark className="rounded bg-amber-500/20 px-1 text-amber-200">reasonable budget</mark>."
                    </p>
                  </div>

                  {/* Right: Analysis Panel */}
                  <div className="space-y-2">
                    {HERO_ITEMS.map((item, idx) => (
                      <div
                        key={item.label}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-all duration-300 motion-reduce:transition-none ${
                          idx === heroActiveIdx
                            ? 'border-blue-500/60 bg-navy-800/90 shadow-sm'
                            : 'border-slate-800 bg-navy-950/90'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{item.label}</p>
                          <p className="truncate text-[11px] text-slate-400">{item.quote}</p>
                        </div>
                        <StatusBadge status={item.status} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-4">
                  <ScoreBar readiness={HERO_ILLUSTRATIVE_READINESS} compact />
                  <p className="mt-2 text-right text-xs font-semibold text-rose-300">
                    Project Readiness: 40/100 RED
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5-STEP HOW IT WORKS STRIP */}
      <section aria-label="How it works" className="border-b border-slate-800/80 bg-navy-950/70 py-6">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="mb-3 text-center text-[11px] font-bold uppercase tracking-widest text-blue-300">
            How BriefReady Works
          </p>
          <div className="grid gap-2.5 sm:grid-cols-5">
            {[
              { step: '1. Paste', desc: 'Messy WhatsApp, email, or chat thread' },
              { step: '2. Extract', desc: 'AI maps claims into 5 scope pillars' },
              { step: '3. Verify', desc: 'Trust Layer checks exact quote + meaning' },
              { step: '4. Ask', desc: 'Send ranked questions & merge replies' },
              { step: '5. Safe-to-Start', desc: 'RED / AMBER / GREEN sign-off gate' },
            ].map((s) => (
              <div
                key={s.step}
                className="rounded-xl border border-slate-800 bg-navy-900/80 px-3.5 py-2.5 text-center"
              >
                <p className="text-xs font-extrabold text-white">{s.step}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 2. PROBLEM */}
      <section className="border-b border-slate-800/80 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">The Problem</p>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-white">
              Most project failures start before development.
            </h2>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              {
                icon: MessageSquareWarning,
                title: 'Missing Requirements',
                desc: 'Critical items like product counts, asset ownership, hosting, and launch dates are omitted from initial chats — surfacing mid-sprint.',
              },
              {
                icon: Sparkles,
                title: 'Hidden Assumptions',
                desc: 'Both developers and AI assistants silently fill in gaps (like logins, wishlists, or gateways) and treat guesses as client promises.',
              },
              {
                icon: AlertOctagon,
                title: 'Costly Rework',
                desc: 'Quoting or building on subjective words like "modern", "quickly", and "reasonable budget" leads to scope disputes and unpaid revisions.',
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="rounded-xl border border-slate-800 bg-navy-900/70 p-6 transition hover:border-slate-700"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-lg font-bold text-white">{card.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">{card.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. WORKFLOW */}
      <section className="border-b border-slate-800/80 bg-navy-950/50 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-400">
              Verification Pipeline
            </p>
            <h2 className="mt-2 text-3xl font-bold text-white">
              BriefReady never blindly trusts AI output.
            </h2>
            <p className="mt-3 text-sm text-slate-400">
              Every extracted requirement passes deterministic backend checks and human approval
              before entering your confirmed brief.
            </p>
          </div>

          <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            {[
              { icon: FileText, label: 'Client Message' },
              { icon: Sparkles, label: 'AI Extraction' },
              { icon: ShieldCheck, label: 'Trust Verification' },
              { icon: HelpCircle, label: 'Clarification' },
              { icon: UserCheck, label: 'Human Approval' },
              { icon: ClipboardCheck, label: 'Project Brief' },
            ].map((node, idx, arr) => {
              const Icon = node.icon;
              return (
                <div key={node.label} className="relative flex items-center gap-2">
                  <div className="flex w-full flex-col items-center rounded-xl border border-slate-800 bg-navy-900/85 p-4 text-center">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="mt-2.5 text-xs font-semibold text-white">{node.label}</span>
                  </div>
                  {idx < arr.length - 1 && (
                    <ArrowRight className="hidden h-4 w-4 shrink-0 text-slate-600 lg:block" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. HOW IT WORKS */}
      <section id="how-it-works" className="border-b border-slate-800/80 py-16 scroll-mt-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">How It Works</p>
            <h2 className="mt-2 text-3xl font-bold text-white">Five steps from messy thread to verified brief.</h2>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-5">
            {[
              { step: '01', title: 'Paste', desc: 'Paste raw WhatsApp chats, emails, or notes. Noise and signatures are stripped automatically.' },
              { step: '02', title: 'Extract', desc: 'Extract requirements across 10 website/app categories while flagging vague terms and gaps.' },
              { step: '03', title: 'Verify', desc: 'Backend checks exact quotes and surrounding meaning before anything is marked Confirmed.' },
              { step: '04', title: 'Ask Better Questions', desc: 'Send ranked, single-issue questions and merge client replies with before/after diffs.' },
              { step: '05', title: 'Generate the Brief', desc: 'Pass the Safe-to-Start Gate and export a versioned brief in PDF, Markdown, or JSON.' },
            ].map((item) => (
              <div key={item.step} className="rounded-xl border border-slate-800 bg-navy-900/75 p-5">
                <span className="font-mono text-xs font-bold text-blue-400">STEP {item.step}</span>
                <h3 className="mt-2 text-base font-bold text-white">{item.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. TRUST LAYER */}
      <section id="trust-layer" className="border-b border-slate-800/80 bg-navy-950/50 py-16 scroll-mt-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-6">
              <p className="text-xs font-semibold uppercase tracking-wider text-violet-400">
                Dual-Stage Trust Layer
              </p>
              <h2 className="mt-2 text-3xl font-bold text-white">
                AI can misunderstand. Your project brief shouldn&apos;t.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-300">
                A requirement can only become <strong className="text-emerald-300">Confirmed</strong> if
                both backend verification stages pass. Uncertain or contradicted claims require human
                review.
              </p>

              <div className="mt-6 space-y-3">
                <div className="rounded-xl border border-slate-800 bg-navy-900/90 p-4">
                  <h3 className="text-sm font-bold text-white">Stage 1 — Exact Quote Verification</h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Normalizes case, whitespace, and quote marks with an index map back to the
                    original message. Missing quotes cannot be Confirmed and are demoted to suggestions.
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-navy-900/90 p-4">
                  <h3 className="text-sm font-bold text-white">Stage 2 — Meaning Verification</h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Inspects the claim alongside surrounding sentences and outputs{' '}
                    <span className="text-emerald-300 font-semibold">Supported</span>,{' '}
                    <span className="text-rose-300 font-semibold">Contradicted</span>, or{' '}
                    <span className="text-amber-300 font-semibold">Uncertain</span>.
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-slate-800 bg-navy-900/95 p-6">
                <span className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                  Negation Catch Example
                </span>
                <div className="mt-3 rounded-xl border border-slate-800 bg-navy-950 p-4 font-mono text-xs text-slate-200">
                  Client said: &quot;...we <span className="text-rose-300 font-bold">don&apos;t need</span>{' '}
                  <span className="underline decoration-blue-400">online payment</span> for now.&quot;
                </div>

                <div className="mt-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5">
                    <span className="font-medium text-emerald-200">
                      Stage 1 Quote Check (&quot;online payment&quot;)
                    </span>
                    <span className="font-mono font-bold text-emerald-300">PASS (Quote exists)</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5">
                    <span className="font-medium text-rose-200">
                      Stage 2 Meaning Check (Claim: Enable online payment)
                    </span>
                    <span className="font-mono font-bold text-rose-300">CONTRADICTED</span>
                  </div>
                  <div className="rounded-lg border border-violet-500/35 bg-violet-500/10 px-3.5 py-2.5 text-violet-200">
                    Outcome: Blocked from Confirmed → flagged <strong>Pending Review</strong> for human decision.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. ASSUMPTION FIREWALL */}
      <section className="border-b border-slate-800/80 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              Assumption Firewall
            </p>
            <h2 className="mt-2 text-3xl font-bold text-white">
              Keep assumptions separate from client promises.
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              Approving an AI suggestion marks it &quot;Approved suggestion&quot; — it never masquerades as something the client asked for.
            </p>
          </div>

          <div className="mt-8 grid gap-6 md:grid-cols-2">
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-950/15 p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-emerald-200">Client-Confirmed Requirements</h3>
                <ProvenanceBadge provenance="client_said" />
              </div>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li className="rounded-lg border border-emerald-500/25 bg-navy-950/80 p-3 text-slate-200">
                  <strong>Payment Gateway</strong> — Verified quote from client message/reply.
                </li>
                <li className="rounded-lg border border-emerald-500/25 bg-navy-950/80 p-3 text-slate-200">
                  <strong>Product Catalogue</strong> — Verified client scope for ~80 apparel products.
                </li>
              </ul>
            </div>

            <div className="rounded-2xl border border-violet-500/35 bg-violet-950/15 p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-violet-200">AI Suggestions (Quarantined)</h3>
                <ProvenanceBadge provenance="to_be_confirmed" />
              </div>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li className="rounded-lg border border-violet-500/25 bg-navy-950/80 p-3 text-slate-300">
                  <strong>Customer Wishlist</strong> — Useful UX idea, not requested by client.
                </li>
                <li className="rounded-lg border border-violet-500/25 bg-navy-950/80 p-3 text-slate-300">
                  <strong>Product Filters</strong> — Suggested enhancement; convert to question or approve explicitly.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* 7. SAFE-TO-START */}
      <section className="border-b border-slate-800/80 bg-navy-950/50 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              Deterministic Readiness Gate
            </p>
            <h2 className="mt-2 text-3xl font-bold text-white">
              Know whether the project is actually ready to begin.
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              Scores are computed strictly by deterministic backend weights — never guessed by an LLM.
              A missing critical item (Core Deliverable, Deadline, or Budget) blocks GREEN even at 90/100.
            </p>
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-7">
              <ScoreBar readiness={SAMPLE_GATE_READINESS} />
            </div>
            <div className="lg:col-span-5 space-y-3 text-xs">
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4">
                <span className="font-bold text-rose-300">RED (&lt; 45, Missing Critical, or Open Contradiction)</span>
                <p className="mt-1 text-slate-300">Do not quote or build; send Blocking questions first.</p>
              </div>
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                <span className="font-bold text-amber-300">AMBER (45–79 or Unclear Non-Critical Items)</span>
                <p className="mt-1 text-slate-300">Clarify open ambiguities before locking final scope.</p>
              </div>
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                <span className="font-bold text-emerald-300">GREEN (80+ and All 3 Critical Items Confirmed)</span>
                <p className="mt-1 text-slate-300">Proceed to scope sign-off and project kickoff.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 8. TEN FEATURES */}
      <section id="features" className="border-b border-slate-800/80 py-16 scroll-mt-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-400">
              Complete Workflow
            </p>
            <h2 className="mt-2 text-3xl font-bold text-white">
              Ten safeguards built for real client discovery.
            </h2>
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="rounded-xl border border-slate-800 bg-navy-900/75 p-4 transition hover:border-blue-500/40"
                >
                  <Icon className="h-5 w-5 text-blue-400" />
                  <h3 className="mt-3 text-sm font-bold text-white">{f.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{f.benefit}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 9. INTERACTIVE DEMO */}
      <section id="demo" className="border-b border-slate-800/80 bg-navy-950/60 py-16 scroll-mt-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              Try It Live — No Login Required
            </p>
            <h2 className="mt-2 text-3xl font-bold text-white">
              Test BriefReady on a real vague client request.
            </h2>
          </div>
          <InteractiveDemo />
        </div>
      </section>

      {/* 10. FINAL CTA */}
      <section className="py-16">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <div className="rounded-2xl border border-blue-500/30 bg-gradient-to-br from-navy-900 via-navy-900 to-violet-950/40 p-8 sm:p-12">
            <Layers className="mx-auto h-9 w-9 text-blue-400" />
            <h2 className="mt-4 text-3xl font-extrabold text-white">
              Start your next project with clarity.
            </h2>
            <p className="mt-2 text-base text-slate-300">
              Stop guessing. Start with requirements you can verify.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-4">
              <a
                href="#demo"
                className="rounded-xl border border-slate-700 bg-navy-950 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                Try the Demo
              </a>
              <Link
                to="/app/new"
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-6 py-3 text-sm font-semibold text-white shadow-glow transition hover:from-blue-500 hover:to-violet-500"
              >
                <span>Create a Project</span>
                <GitBranch className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 11. MEET TEAM TECH TITANS */}
      <section
        id="team"
        aria-label="Meet Team Tech Titans"
        className="team-section border-t border-slate-800/80 bg-navy-950/60 py-16"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              Meet Team Tech Titans
            </p>
            <h2 className="team-heading mt-2 text-3xl font-extrabold tracking-tight text-white">
              Team Tech Titans
            </h2>
            <p className="team-subtext mt-2 text-sm text-slate-300">
              BriefReady - CodeAstra Round 1 | Problem Statement: Project Brief Review
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
            {[
              {
                initials: 'AK',
                name: 'Akash K',
                role: 'Team Lead - Product and Research',
                institution: 'SRM Institute of Science and Technology',
                isLead: true,
                avatarClass: 'from-blue-500 to-violet-600',
              },
              {
                initials: 'HP',
                name: 'Hari Priya C',
                role: 'Backend and AI Developer',
                institution: 'Bannari Amman Institute of Technology',
                isLead: false,
                avatarClass: 'from-emerald-500 to-cyan-600',
              },
              {
                initials: 'JN',
                name: 'Jeevitha N',
                role: 'Frontend Developer',
                institution: 'Bannari Amman Institute of Technology',
                isLead: false,
                avatarClass: 'from-violet-500 to-fuchsia-600',
              },
              {
                initials: 'SN',
                name: 'Sheerinbanu N',
                role: 'QA and Testing Lead',
                institution: 'Bannari Amman Institute of Technology',
                isLead: false,
                avatarClass: 'from-amber-500 to-orange-600',
              },
            ].map((member) => (
              <article
                key={member.name}
                className="team-card group flex flex-col items-center rounded-2xl border border-slate-800 bg-navy-900/90 p-6 text-center shadow-lg transition duration-200 hover:-translate-y-1 hover:border-blue-500/50 hover:shadow-xl motion-reduce:hover:translate-y-0"
              >
                <div
                  className={`flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br ${member.avatarClass} text-lg font-extrabold tracking-wide text-white shadow-md`}
                  aria-hidden="true"
                >
                  {member.initials}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
                  <h3 className="team-name text-base font-bold text-white">{member.name}</h3>
                  {member.isLead && (
                    <span className="rounded-full border border-blue-500/45 bg-blue-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-blue-300">
                      Team Lead
                    </span>
                  )}
                </div>

                <span className="team-role-badge mt-2 inline-block rounded-lg border border-slate-700 bg-navy-950/90 px-2.5 py-1 text-xs font-semibold text-slate-200">
                  {member.role}
                </span>

                <p className="team-institution mt-3 text-xs leading-relaxed text-slate-400">
                  {member.institution}
                </p>
              </article>
            ))}
          </div>

          <div className="mt-10 text-center">
            <p className="team-heading text-sm font-bold text-white">Built by Team Tech Titans</p>
            <p className="team-subtext mt-1 text-xs text-slate-400">
              Never build on an assumption again.
            </p>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
