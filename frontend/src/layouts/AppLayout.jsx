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
import { VerdictBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useProject } from '../context/ProjectContext';
import { useSettings } from '../context/SettingsContext';
import { useModeStatus } from '../hooks/useModeStatus';
import { formatScore } from '../utils/formatters';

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
        { label: 'New Brief', to: '/new', icon: FolderPlus, scoped: false },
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
        },
        {
          label: 'Assumption Firewall',
          to: projectId ? `/project/${projectId}/firewall` : null,
          icon: ShieldAlert,
          scoped: true,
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
  const { settings, updateSettings } = useSettings();
  const { projects, currentProject, currentProjectId, setActiveProjectId } = useProject();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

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
              <p className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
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

                if (disabled) {
                  return (
                    <li key={item.label}>
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        title="Open a project first"
                        className="flex w-full cursor-not-allowed items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-500 opacity-50"
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {(!sidebarCollapsed || mobile) && (
                          <span className="truncate">{item.label}</span>
                        )}
                      </button>
                    </li>
                  );
                }

                return (
                  <li key={item.label}>
                    <Link
                      to={item.to}
                      onClick={() => mobile && setMobileOpen(false)}
                      title={sidebarCollapsed && !mobile ? item.label : undefined}
                      className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
                        isActive
                          ? 'border border-blue-500/40 bg-blue-600/20 text-blue-200'
                          : 'border border-transparent text-slate-300 hover:bg-navy-900 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {(!sidebarCollapsed || mobile) && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </Link>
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
    <div className="flex min-h-screen bg-[#070B14] text-slate-100">
      {/* Persistent Collapsible Left Sidebar (Desktop) */}
      <aside
        aria-label="Sidebar navigation"
        className={`hidden shrink-0 flex-col border-r border-slate-800/90 bg-[#0B1120] transition-all duration-200 lg:flex ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-800 px-3">
          <Link to="/" className="flex items-center gap-2.5 overflow-hidden text-white">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600">
              <ShieldCheck className="h-4 w-4 text-white" aria-hidden="true" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <span className="block text-sm font-extrabold tracking-tight text-white">
                  BriefReady
                </span>
                <span className="block truncate text-[10px] text-slate-400">
                  Verified Briefs
                </span>
              </div>
            )}
          </Link>
          <button
            type="button"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="rounded-lg border border-slate-800 p-1 text-slate-400 hover:text-white"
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
            className="relative z-10 flex w-64 flex-col border-r border-slate-800 bg-[#0B1120]"
          >
            <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
              <Link to="/" onClick={() => setMobileOpen(false)} className="flex items-center gap-2 text-white">
                <ShieldCheck className="h-5 w-5 text-blue-400" aria-hidden="true" />
                <span className="text-sm font-extrabold">BriefReady</span>
              </Link>
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-white"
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
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-800/80 bg-[#070B14]/95 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="inline-flex items-center justify-center rounded-lg border border-slate-800 bg-navy-900 p-1.5 text-slate-300 hover:text-white lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <label className="inline-flex items-center gap-2 text-xs">
              <span className="hidden font-semibold text-slate-400 sm:inline">Project:</span>
              <select
                aria-label="Switch active project"
                value={activeProjectId || ''}
                onChange={(e) => handleProjectSwitch(e.target.value)}
                className="max-w-[200px] truncate rounded-lg border border-slate-700 bg-navy-900 px-2.5 py-1.5 text-xs font-semibold text-white"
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
              className="hidden items-center rounded-lg border border-slate-800 bg-navy-900 p-0.5 text-[11px] sm:inline-flex"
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
                      active ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    <span className="hidden md:inline">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {modeInfo && <ModeBadge mode={modeInfo.mode} notice={modeInfo.notice} />}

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
            className="border-b border-slate-800/80 bg-navy-950/85 px-4 py-2.5 sm:px-6"
          >
            <div className="mx-auto flex max-w-7xl flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="font-bold text-white">
                  {activeSummary?.name || 'Active Project'}
                </span>
                {activeSummary?.readiness_verdict && (
                  <VerdictBadge verdict={activeSummary.readiness_verdict} showFull={false} />
                )}
                {activeSummary?.readiness_score !== undefined && (
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono font-bold text-slate-200">
                    {formatScore(activeSummary.readiness_score)}/100
                  </span>
                )}
                <span className="rounded bg-blue-500/15 px-2 py-0.5 font-mono font-semibold text-blue-300">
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
                            ? 'border-blue-500 bg-blue-600/25 text-white'
                            : st.done
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                              : 'border-slate-800 bg-navy-900 text-slate-400 hover:text-white'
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
          {children}
        </main>
      </div>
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
        className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-navy-900 px-2 py-1 text-xs text-slate-200 transition hover:border-slate-500 hover:text-white"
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
            className="absolute right-0 z-50 mt-2 w-60 rounded-xl border border-slate-800 bg-navy-900 p-2 shadow-2xl"
          >
            <div className="border-b border-slate-800 px-3 py-2">
              <p className="truncate text-xs font-bold text-white">{user.name}</p>
              <p className="truncate text-[11px] text-slate-400">{user.email}</p>
              <span className="mt-1 inline-block rounded-full border border-blue-500/35 bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-300">
                {user.role}
              </span>
            </div>
            <div className="mt-1 space-y-1">
              <Link
                to="/settings"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white"
              >
                <Settings className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>Settings</span>
              </Link>
              <button
                type="button"
                role="menuitem"
                onClick={handleLogout}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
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
