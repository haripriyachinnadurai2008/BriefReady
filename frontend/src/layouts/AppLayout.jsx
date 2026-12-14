import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertOctagon,
  ChevronLeft,
  ChevronRight,
  FileDown,
  FileText,
  FolderKanban,
  FolderPlus,
  Gauge,
  GitMerge,
  HelpCircle,
  History,
  Info,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SplitSquareHorizontal,
  Sun,
  X,
} from 'lucide-react';
import { ModeBadge } from '../components/ModeBadge';
import GuidedTour from '../components/onboarding/GuidedTour';
import { VerdictBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useOnboarding } from '../context/OnboardingContext';
import { useProject } from '../context/ProjectContext';
import { useSettings } from '../context/SettingsContext';
import { useModeStatus } from '../hooks/useModeStatus';
import { formatScore } from '../utils/formatters';

const SIDEBAR_GUIDANCE = {
  Dashboard: 'Shows all projects, readiness distribution, recent activity, and your next recommended step. Next: open a project or click Create New Brief.',
  'All Projects': 'Search and filter every saved project by RED, AMBER, or GREEN verdict. Next: open any workspace to verify requirements.',
  'New Brief': 'Paste messages or import WhatsApp, .eml email, or Slack exports and assign who is the Client. Next: review verified claims in Brief Workspace.',
  'Brief Workspace': 'Inspect extracted requirements beside exact highlighted client quotes and resolve unclear items. Next: review AI ideas in Assumption Firewall.',
  'Assumption Firewall': 'Approve, edit, reject, or ask the client about AI suggestions and builder proposals kept out of confirmed scope. Next: clear Debt Tracker.',
  'Debt Tracker': 'Track unmade decisions and blocking ambiguities grouped by severity. Next: generate Clarification Questions to ask the client.',
  Readiness: 'Deterministic /100 Safe-to-Start gate across 5 pillars with blockers and What-If checks. Next: reach GREEN to unlock the Sign-Off Pack.',
  'Clarification Questions': 'Copy prioritized Blocking/Important questions for WhatsApp or email and create answer links. Next: paste client answers into Reply Merge.',
  'Reply Merge': 'Run Trust Layer verification on new client replies and resolve contradictions before saving a version. Next: re-check Readiness.',
  'Final Briefs': 'Browse verified briefs across projects and check client confirmation status. Next: open a project Export Brief view.',
  'Version History': 'Compare immutable requirement snapshots across replies and restore any earlier version safely. Next: re-check Readiness or export.',
  'Export Brief': 'Preview verified brief sections, approve acceptance criteria, and download PDF, Markdown, or Sign-Off Pack at GREEN. Next: share with client.',
  Settings: 'Configure theme, AI mode, accessibility options, PII redaction defaults, and readiness weights. Returns you to your workspace anytime.',
};

function buildSidebarGroups(projectId) {
  return [
    {
      heading: 'Workspace',
      items: [{ label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, scoped: false }],
    },
    {
      heading: 'Projects',
      items: [
        { label: 'All Projects', to: '/projects', icon: FolderKanban, scoped: false },
        { label: 'New Brief', to: '/new', icon: FolderPlus, scoped: false, tourId: 'sidebar-new-brief' },
      ],
    },
    {
      heading: 'Analysis',
      items: [
        {
          label: 'Brief Workspace',
          to: projectId ? `/project/${projectId}/workspace` : null,
          icon: SplitSquareHorizontal,
          scoped: true,
          tourId: 'sidebar-workspace',
        },
        {
          label: 'Assumption Firewall',
          to: projectId ? `/project/${projectId}/firewall` : null,
          icon: ShieldAlert,
          scoped: true,
          tourId: 'sidebar-firewall',
        },
      ],
    },
    {
      heading: 'Risk Management',
      items: [
        {
          label: 'Debt Tracker',
          to: projectId ? `/project/${projectId}/debt` : null,
          icon: AlertOctagon,
          scoped: true,
        },
        {
          label: 'Readiness',
          to: projectId ? `/project/${projectId}/readiness` : null,
          icon: Gauge,
          scoped: true,
          tourId: 'sidebar-readiness',
        },
      ],
    },
    {
      heading: 'Communication',
      items: [
        {
          label: 'Clarification Questions',
          to: projectId ? `/project/${projectId}/questions` : null,
          icon: HelpCircle,
          scoped: true,
          tourId: 'sidebar-questions',
        },
        {
          label: 'Reply Merge',
          to: projectId ? `/project/${projectId}/reply` : null,
          icon: GitMerge,
          scoped: true,
        },
      ],
    },
    {
      heading: 'Documents',
      items: [
        { label: 'Final Briefs', to: '/briefs', icon: FileText, scoped: false },
        {
          label: 'Version History',
          to: projectId ? `/project/${projectId}/versions` : null,
          icon: History,
          scoped: true,
        },
        {
          label: 'Export Brief',
          to: projectId ? `/project/${projectId}/export` : null,
          icon: FileDown,
          scoped: true,
          tourId: 'sidebar-export',
        },
      ],
    },
    {
      heading: 'Preferences',
      items: [{ label: 'Settings', to: '/settings', icon: Settings, scoped: false }],
    },
  ];
}

export function AppLayout({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useParams();
  const modeInfo = useModeStatus();
  const { startTour, tourActive } = useOnboarding();
  const { settings, updateSettings } = useSettings();
  const { projects, currentProject, currentProjectId, setActiveProjectId } = useProject();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGuidance, setOpenGuidance] = useState(null);

  useEffect(() => {
    if (tourActive && typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileOpen(true);
    }
  }, [tourActive]);

  useEffect(() => {
    if (!openGuidance) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpenGuidance(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openGuidance]);

  // If current route carries a project ID, keep shared active project synced
  const routeProjectId = params.id && location.pathname.includes('/project') ? params.id : null;
  const activeProjectId = routeProjectId || currentProjectId || projects[0]?.id || null;

  useEffect(() => {
    if (routeProjectId && routeProjectId !== currentProjectId) {
      setActiveProjectId(routeProjectId);
    }
  }, [routeProjectId, currentProjectId, setActiveProjectId]);

  const activeSummary = useMemo(() => {
    if (currentProject && currentProject.id === activeProjectId) return currentProject;
    return projects.find((p) => p.id === activeProjectId) || null;
  }, [currentProject, projects, activeProjectId]);

  const isProjectPage =
    location.pathname.startsWith('/project/') || location.pathname.startsWith('/app/projects/');

  const sidebarGroups = useMemo(() => buildSidebarGroups(activeProjectId), [activeProjectId]);

  const journeySteps = useMemo(() => {
    if (!activeProjectId) return [];
    const reqs = activeSummary?.requirements || [];
    const sugs = activeSummary?.ai_suggestions || [];
    const debt = activeSummary?.debt_items || [];
    const qs = activeSummary?.questions || [];
    const replies = activeSummary?.replies || [];
    const verdict = activeSummary?.readiness_verdict || 'RED';

    const analysedDone = reqs.length > 0;
    const reviewedDone = sugs.some((s) => s.status !== 'suggested');
    const debtDone = debt.length > 0 && debt.every((d) => d.status === 'resolved');
    const questionsDone = qs.some((q) => q.status === 'sent' || q.status === 'answered');
    const replyDone = replies.length > 0;
    const readyDone = verdict === 'GREEN';
    const exportedDone = location.pathname.endsWith('/export');

    return [
      { key: 'workspace', label: 'Analysed', to: `/project/${activeProjectId}/workspace`, done: analysedDone },
      { key: 'firewall', label: 'Reviewed', to: `/project/${activeProjectId}/firewall`, done: reviewedDone },
      { key: 'debt', label: 'Debt cleared', to: `/project/${activeProjectId}/debt`, done: debtDone },
      { key: 'questions', label: 'Questions sent', to: `/project/${activeProjectId}/questions`, done: questionsDone },
      { key: 'reply', label: 'Reply merged', to: `/project/${activeProjectId}/reply`, done: replyDone },
      { key: 'readiness', label: 'Ready', to: `/project/${activeProjectId}/readiness`, done: readyDone },
      { key: 'export', label: 'Exported', to: `/project/${activeProjectId}/export`, done: exportedDone },
    ];
  }, [activeProjectId, activeSummary, location.pathname]);

  const handleProjectSwitch = (nextId) => {
    if (!nextId) return;
    setActiveProjectId(nextId);
    const subRouteMatch = location.pathname.match(/^\/project\/[^/]+\/(.+)$/);
    const targetSub = subRouteMatch ? subRouteMatch[1] : 'workspace';
    navigate(`/project/${nextId}/${targetSub}`);
  };

  const renderSidebarNav = (mobile = false) => (
    <div className="flex flex-1 flex-col justify-between overflow-y-auto px-2.5 py-4">
      <div className="space-y-4">
        {sidebarGroups.map((group) => (
          <div key={group.heading}>
            {(!sidebarCollapsed || mobile) && (
              <p className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-500">
                {group.heading}
              </p>
            )}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const disabled = item.scoped && !item.to;
                const isActive =
                  item.to &&
                  (location.pathname === item.to ||
                    (item.to.endsWith('/workspace') &&
                      location.pathname.startsWith('/app/projects/')));

                const guidanceText = SIDEBAR_GUIDANCE[item.label];
                const infoOpen = openGuidance === item.label;

                if (disabled) {
                  return (
                    <li key={item.label} className="relative">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          data-tour={item.tourId}
                          title="Open a project first"
                          className="flex min-w-0 flex-1 cursor-not-allowed items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[#64748B] opacity-50 dark:text-slate-500"
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          {(!sidebarCollapsed || mobile) && (
                            <span className="truncate">{item.label}</span>
                          )}
                        </button>
                        {(!sidebarCollapsed || mobile) && guidanceText && (
                          <button
                            type="button"
                            aria-label={`${item.label} info`}
                            aria-expanded={infoOpen}
                            title={guidanceText}
                            onClick={() => setOpenGuidance(infoOpen ? null : item.label)}
                            className="shrink-0 rounded p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#172033] focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <Info className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      {infoOpen && guidanceText && (
                        <div
                          role="tooltip"
                          className="mt-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2 text-[11px] leading-relaxed text-[#334155] shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          {guidanceText}
                        </div>
                      )}
                    </li>
                  );
                }

                return (
                  <li key={item.label} className="relative">
                    <div className="flex items-center gap-1">
                      <Link
                        to={item.to}
                        data-tour={item.tourId}
                        onClick={() => {
                          if (mobile) setMobileOpen(false);
                          setOpenGuidance(null);
                        }}
                        title={sidebarCollapsed && !mobile ? item.label : undefined}
                        className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
                          isActive
                            ? 'border border-blue-200 bg-blue-50 text-[#2563EB] dark:border-blue-500/40 dark:bg-blue-600/20 dark:text-blue-200'
                            : 'border border-transparent text-[#334155] hover:bg-slate-100 hover:text-[#172033] dark:text-slate-300 dark:hover:bg-navy-900 dark:hover:text-white'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {(!sidebarCollapsed || mobile) && (
                          <span className="truncate">{item.label}</span>
                        )}
                      </Link>
                      {(!sidebarCollapsed || mobile) && guidanceText && (
                        <button
                          type="button"
                          aria-label={`${item.label} info`}
                          aria-expanded={infoOpen}
                          title={guidanceText}
                          onClick={() => setOpenGuidance(infoOpen ? null : item.label)}
                          className="shrink-0 rounded p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#172033] focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        >
                          <Info className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {infoOpen && guidanceText && (
                      <div
                        role="tooltip"
                        className="mt-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2 text-[11px] leading-relaxed text-[#334155] shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        {guidanceText}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F7FB] text-[#172033] dark:bg-[#070B14] dark:text-slate-100">
      {/* Persistent Collapsible Left Sidebar (Desktop) */}
      <aside
        aria-label="Sidebar navigation"
        className={`hidden shrink-0 flex-col border-r border-[#E2E8F0] bg-white transition-all duration-200 dark:border-slate-800/90 dark:bg-[#0B1120] lg:flex ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-[#E2E8F0] px-3 dark:border-slate-800">
          <Link to="/" className="flex items-center gap-2.5 overflow-hidden text-[#172033] dark:text-white">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600">
              <ShieldCheck className="h-4 w-4 text-white" aria-hidden="true" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <span className="block text-sm font-extrabold tracking-tight text-[#172033] dark:text-white">
                  BriefReady
                </span>
                <span className="block truncate text-[10px] text-[#64748B] dark:text-slate-400">
                  Verified Briefs
                </span>
              </div>
            )}
          </Link>
          <button
            type="button"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="rounded-lg border border-[#E2E8F0] p-1 text-[#64748B] hover:text-[#172033] dark:border-slate-800 dark:text-slate-400 dark:hover:text-white"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
        {renderSidebarNav(false)}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile navigation drawer"
            className="relative z-10 flex w-64 flex-col border-r border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-[#0B1120]"
          >
            <div className="flex h-14 items-center justify-between border-b border-[#E2E8F0] px-4 dark:border-slate-800">
              <Link to="/" onClick={() => setMobileOpen(false)} className="flex items-center gap-2 text-[#172033] dark:text-white">
                <ShieldCheck className="h-5 w-5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                <span className="text-sm font-extrabold">BriefReady</span>
              </Link>
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1 text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {renderSidebarNav(true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar: Mobile Toggle, Project Switcher, Theme Toggle, ModeBadge, Create CTA */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white/95 px-4 backdrop-blur-md dark:border-slate-800/80 dark:bg-[#070B14]/95 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-white p-1.5 text-[#334155] hover:text-[#172033] dark:border-slate-800 dark:bg-navy-900 dark:text-slate-300 dark:hover:text-white lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <label className="inline-flex items-center gap-2 text-xs">
              <span className="hidden font-semibold text-[#64748B] dark:text-slate-400 sm:inline">Project:</span>
              <select
                aria-label="Switch active project"
                value={activeProjectId || ''}
                onChange={(e) => handleProjectSwitch(e.target.value)}
                className="max-w-[200px] truncate rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#172033] dark:border-slate-700 dark:bg-navy-900 dark:text-white"
              >
                <option value="" disabled>
                  — Select project —
                </option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.readiness_verdict})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Theme Toggle (Dark / Light / System) */}
            <div
              role="group"
              aria-label="Theme switcher"
              className="hidden items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px] dark:border-slate-800 dark:bg-navy-900 sm:inline-flex"
            >
              {[
                { id: 'dark', label: 'Dark', icon: Moon },
                { id: 'light', label: 'Light', icon: Sun },
                { id: 'system', label: 'System', icon: Monitor },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = settings.theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-label={`${opt.label} theme`}
                    onClick={() => updateSettings({ theme: opt.id })}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                      active
                        ? 'bg-[#2563EB] text-white dark:bg-blue-600'
                        : 'text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    <span className="hidden md:inline">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {modeInfo && <ModeBadge mode={modeInfo.mode} notice={modeInfo.notice} modeBadge={modeInfo.mode_badge} />}

            <button
              type="button"
              onClick={() => startTour(0)}
              className="hidden items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172033] transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 md:inline-flex"
              title="Start the guided tour"
            >
              Take a tour
            </button>

            <Link
              to="/help"
              className="hidden items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172033] transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 sm:inline-flex"
              title="How BriefReady works & glossary"
            >
              <HelpCircle className="h-3.5 w-3.5 text-[#64748B] dark:text-slate-400" aria-hidden="true" />
              <span className="hidden lg:inline">How it works</span>
            </Link>

            <Link
              to="/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:from-blue-500 hover:to-violet-500"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Create New Brief</span>
            </Link>

            <UserAccountMenu />
          </div>
        </header>

        {/* Current Project Context Bar + 7-Step Journey Stepper (on /project/:id/*) */}
        {isProjectPage && activeProjectId && (
          <div
            aria-label="Current project journey bar"
            className="border-b border-[#E2E8F0] bg-white px-4 py-2.5 dark:border-slate-800/80 dark:bg-navy-950/85 sm:px-6"
          >
            <div className="mx-auto flex max-w-7xl flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="font-bold text-[#172033] dark:text-white">
                  {activeSummary?.name || 'Active Project'}
                </span>
                {activeSummary?.readiness_verdict && (
                  <VerdictBadge verdict={activeSummary.readiness_verdict} showFull={false} />
                )}
                {activeSummary?.readiness_score !== undefined && (
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-[#172033] dark:bg-slate-800 dark:text-slate-200">
                    {formatScore(activeSummary.readiness_score)}/100
                  </span>
                )}
                <span className="rounded bg-blue-50 px-2 py-0.5 font-mono font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                  v{Math.max(1, (activeSummary?.replies?.length || 0) + 1)}
                </span>
              </div>

              {/* Journey Stepper */}
              <ol className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {journeySteps.map((st, idx) => {
                  const isCurrentRoute = location.pathname.endsWith(`/${st.key}`);
                  return (
                    <li key={st.key} className="inline-flex items-center gap-1">
                      <Link
                        to={st.to}
                        className={`rounded-md border px-2 py-0.5 font-semibold transition ${
                          isCurrentRoute
                            ? 'border-[#2563EB] bg-blue-50 text-[#2563EB] dark:border-blue-500 dark:bg-blue-600/25 dark:text-white'
                            : st.done
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/20'
                              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] hover:text-[#172033] dark:border-slate-800 dark:bg-navy-900 dark:text-slate-400 dark:hover:text-white'
                        }`}
                      >
                        {idx + 1}. {st.label}
                      </Link>
                      {idx < journeySteps.length - 1 && (
                        <span className="text-slate-600" aria-hidden="true">
                          →
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {modeInfo?.storage_warning && (
            <div
              role="alert"
              data-testid="vercel-sqlite-warning-banner"
              className="mb-4 flex items-center gap-2 rounded-xl border border-rose-400/50 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200"
            >
              <span>{modeInfo.storage_warning}</span>
            </div>
          )}
          {modeInfo?.simulate_provider_down && (
            <div
              role="status"
              data-testid="simulate-provider-down-banner"
              className="mb-4 flex items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200"
            >
              <span>
                Dev Flag Active: SIMULATE_PROVIDER_DOWN={modeInfo.simulate_provider_down} — failover testing enabled.
              </span>
            </div>
          )}
          {children}
        </main>
      </div>
      <GuidedTour />
    </div>
  );
}

function getInitials(name, email) {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function UserAccountMenu() {
  const navigate = useNavigate();
  const { user, isAuthenticated, logout } = useAuth();
  const [open, setOpen] = useState(false);

  if (!isAuthenticated || !user) {
    return null;
  }

  const handleLogout = async () => {
    setOpen(false);
    await logout();
    navigate('/login', {
      replace: true,
      state: { toast: 'Logged out successfully' },
    });
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="User account menu"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#172033] transition hover:border-[#CBD5E1] dark:border-slate-700 dark:bg-navy-900 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:text-white"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-violet-600 text-[10px] font-bold text-white">
          {getInitials(user.name, user.email)}
        </span>
        <span className="hidden max-w-[110px] truncate font-semibold md:inline">{user.name}</span>
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            role="menu"
            aria-label="Account options"
            className="absolute right-0 z-50 mt-2 w-60 rounded-xl border border-[#E2E8F0] bg-white p-2 shadow-xl dark:border-slate-800 dark:bg-navy-900 dark:shadow-2xl"
          >
            <div className="border-b border-[#E2E8F0] px-3 py-2 dark:border-slate-800">
              <p className="truncate text-xs font-bold text-[#172033] dark:text-white">{user.name}</p>
              <p className="truncate text-[11px] text-[#64748B] dark:text-slate-400">{user.email}</p>
              <span className="mt-1 inline-block rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-500/35 dark:bg-blue-500/10 dark:text-blue-300">
                {user.role}
              </span>
            </div>
            <div className="mt-1 space-y-1">
              <Link
                to="/settings"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#334155] hover:bg-slate-100 hover:text-[#172033] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <Settings className="h-3.5 w-3.5 text-[#64748B] dark:text-slate-400" aria-hidden="true" />
                <span>Settings</span>
              </Link>
              <button
                type="button"
                role="menuitem"
                onClick={handleLogout}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15 dark:hover:text-rose-200"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Logout</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
