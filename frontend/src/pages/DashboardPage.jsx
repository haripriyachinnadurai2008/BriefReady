import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  FolderKanban,
  FolderPlus,
  GitMerge,
  Loader2,
  PieChart,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import WelcomePanel from '../components/onboarding/WelcomePanel';
import WhatHappensNextCard from '../components/onboarding/WhatHappensNextCard';
import { VerdictBadge } from '../components/StatusBadge';
import { useProject } from '../context/ProjectContext';
import { api } from '../services/api';
import { formatDateTime, formatRelativeTime, formatScore } from '../utils/formatters';

function AnimatedCount({ value = 0, durationMs = 280 }) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    if (target <= 0) {
      setDisplay(0);
      return;
    }
    let rafId = null;
    const start = performance.now();

    const step = (now) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(target * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setDisplay(target);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [target, durationMs]);

  return <span>{display}</span>;
}

function ReadinessDonutChart({ distribution }) {
  const red = distribution?.RED ?? 0;
  const amber = distribution?.AMBER ?? 0;
  const green = distribution?.GREEN ?? 0;
  const total = red + amber + green;

  const radius = 40;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    if (total === 0) return [];
    const items = [
      { key: 'RED', count: red, color: '#f43f5e' },
      { key: 'AMBER', count: amber, color: '#f59e0b' },
      { key: 'GREEN', count: green, color: '#10b981' },
    ].filter((s) => s.count > 0);

    let offset = 0;
    return items.map((item) => {
      const len = (item.count / total) * circumference;
      const seg = {
        ...item,
        dashArray: `${len} ${Math.max(0, circumference - len)}`,
        dashOffset: -offset,
      };
      offset += len;
      return seg;
    });
  }, [red, amber, green, total, circumference]);

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative h-28 w-28 shrink-0">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-label="Readiness distribution donut chart">
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="transparent"
            stroke="var(--gauge-track, #1e293b)"
            strokeWidth="12"
          />
          {segments.map((seg) => (
            <circle
              key={seg.key}
              cx="50"
              cy="50"
              r={radius}
              fill="transparent"
              stroke={seg.color}
              strokeWidth="12"
              strokeDasharray={seg.dashArray}
              strokeDashoffset={seg.dashOffset}
              strokeLinecap="butt"
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-xl font-extrabold text-[#172033] dark:text-white">{total}</span>
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            Briefs
          </span>
        </div>
      </div>

      <ul className="flex-1 space-y-2 text-xs w-full">
        <li className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 dark:border-rose-500/25 dark:bg-rose-950/20">
          <span className="flex items-center gap-2 font-medium text-rose-800 dark:text-rose-200">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" aria-hidden="true" />
            <span>RED — Not Safe to Start</span>
          </span>
          <span className="font-mono font-bold text-[#172033] dark:text-white">{red}</span>
        </li>
        <li className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 dark:border-amber-500/25 dark:bg-amber-950/20">
          <span className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-200">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" aria-hidden="true" />
            <span>AMBER — Needs Clarification</span>
          </span>
          <span className="font-mono font-bold text-[#172033] dark:text-white">{amber}</span>
        </li>
        <li className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 dark:border-emerald-500/25 dark:bg-emerald-950/20">
          <span className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-200">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" aria-hidden="true" />
            <span>GREEN — Ready to Start</span>
          </span>
          <span className="font-mono font-bold text-[#172033] dark:text-white">{green}</span>
        </li>
      </ul>
    </div>
  );
}

function ActivityIcon({ eventType }) {
  if (eventType === 'reply_merged' || eventType === 'client_reply_received') {
    return <GitMerge className="h-4 w-4 text-blue-600 dark:text-blue-300" />;
  }
  if (eventType === 'suggestion_approved') {
    return <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-300" />;
  }
  if (eventType === 'brief_exported') {
    return <FileText className="h-4 w-4 text-emerald-600 dark:text-emerald-300" />;
  }
  return <Activity className="h-4 w-4 text-[#64748B] dark:text-slate-300" />;
}

export function DashboardPage() {
  const [projects, setProjects] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [loadingExample, setLoadingExample] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [verdictFilter, setVerdictFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('updated_desc');

  const navigate = useNavigate();
  const { currentProject } = useProject();

  const loadDashboard = async () => {
    setLoading(true);
    setError('');
    try {
      const [projData, summaryData] = await Promise.all([
        api.listProjects(),
        api.getDashboardSummary().catch(() => null),
      ]);
      setProjects(Array.isArray(projData) ? projData : []);
      if (summaryData && typeof summaryData.total_projects === 'number') {
        setSummary(summaryData);
      } else {
        setSummary(null);
      }
    } catch (err) {
      setError(err.message || 'Could not load projects from backend.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const derivedSummary = useMemo(() => {
    if (summary) return summary;
    const red = projects.filter((p) => (p.readiness_verdict || 'RED') === 'RED').length;
    const amber = projects.filter((p) => p.readiness_verdict === 'AMBER').length;
    const green = projects.filter((p) => p.readiness_verdict === 'GREEN').length;
    return {
      total_projects: projects.length,
      awaiting_clarification: red + amber,
      ready_to_start: green,
      distribution: { RED: red, AMBER: amber, GREEN: green },
      recent_activity: [],
    };
  }, [summary, projects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (verdictFilter !== 'ALL' && p.readiness_verdict !== verdictFilter) return false;
      if (!q) return true;
      const haystack = `${p.name || ''} ${p.client_name || ''} ${p.category || ''}`.toLowerCase();
      return haystack.includes(q);
    });

    const sorted = [...list];
    if (sortBy === 'score_desc') {
      sorted.sort((a, b) => (b.readiness_score ?? 0) - (a.readiness_score ?? 0));
    } else if (sortBy === 'score_asc') {
      sorted.sort((a, b) => (a.readiness_score ?? 0) - (b.readiness_score ?? 0));
    } else if (sortBy === 'blockers_desc') {
      sorted.sort((a, b) => (b.open_blockers_count ?? 0) - (a.open_blockers_count ?? 0));
    } else if (sortBy === 'name_asc') {
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    } else {
      sorted.sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime());
    }
    return sorted;
  }, [projects, searchQuery, verdictFilter, sortBy]);

  const startRename = (e, proj) => {
    e.stopPropagation();
    setRenamingId(proj.id);
    setRenameText(proj.name);
  };

  const submitRename = async (e, id) => {
    e.stopPropagation();
    if (!renameText.trim()) return;
    setBusyId(id);
    try {
      await api.updateProject(id, {
        name: renameText.trim(),
        change_summary: 'Renamed project',
        change_reason: 'Dashboard rename',
      });
      setRenamingId(null);
      await loadDashboard();
    } catch (err) {
      setError(err.message || 'Rename failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadExample = async () => {
    setLoadingExample(true);
    setError('');
    try {
      const created = await api.loadExampleProject();
      navigate(`/project/${created.id}/workspace`);
    } catch (err) {
      setError(err.message || 'Could not create example project.');
    } finally {
      setLoadingExample(false);
    }
  };

  const handleDelete = async (e, proj) => {
    e.stopPropagation();
    if (!window.confirm(`Delete "${proj.name}" permanently? This cannot be undone.`)) return;
    setBusyId(proj.id);
    try {
      await api.deleteProject(proj.id);
      await loadDashboard();
    } catch (err) {
      setError(err.message || 'Delete failed.');
    } finally {
      setBusyId(null);
    }
  };

  const activeNextProject = useMemo(() => {
    if (projects.length === 0) return null;
    if (currentProject && projects.some((p) => p.id === currentProject.id)) {
      return currentProject;
    }
    return projects[0];
  }, [projects, currentProject]);

  const glassCardClass =
    'rounded-2xl border border-[#E2E8F0] bg-white shadow-sm dark:border-slate-700/70 dark:bg-[#0B1120]/85 dark:backdrop-blur-xl dark:shadow-lg';

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[#172033] dark:text-white">
              Projects Dashboard
            </h1>
            <p className="mt-1 text-sm text-[#64748B] dark:text-slate-300">
              Verified workspace tracking briefs, client replies, and readiness status.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/new"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:from-blue-500 hover:to-violet-500"
            >
              <FolderPlus className="h-4 w-4" />
              <span>Create New Brief</span>
            </Link>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-100"
          >
            {error}
          </div>
        )}

        <WelcomePanel />

        {!loading && (
          <WhatHappensNextCard
            project={activeNextProject}
            projectsCount={projects.length}
            onLoadExample={handleLoadExample}
            loadingExample={loadingExample}
          />
        )}

        {loading ? (
          <div aria-label="Loading dashboard" className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-28 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70 lg:col-span-4"
              />
            ))}
            <div className="h-56 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70 lg:col-span-5" />
            <div className="h-56 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70 lg:col-span-7" />
            <div className="h-64 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70 lg:col-span-12" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Top Row: 3 Stat Cards */}
            <div className={`${glassCardClass} p-5 lg:col-span-4`}>
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-300">
                <span>Total Projects</span>
                <FolderKanban className="h-4 w-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
              </div>
              <p className="mt-3 font-mono text-3xl font-extrabold text-[#172033] dark:text-white">
                <AnimatedCount value={derivedSummary.total_projects} />
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">Active verified briefs in workspace</p>
            </div>

            <div className={`${glassCardClass} p-5 lg:col-span-4`}>
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-300">
                <span>Awaiting Clarification</span>
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              </div>
              <p className="mt-3 font-mono text-3xl font-extrabold text-amber-700 dark:text-amber-300">
                <AnimatedCount value={derivedSummary.awaiting_clarification} />
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">Amber / Red briefs with open questions</p>
            </div>

            <div className={`${glassCardClass} p-5 lg:col-span-4`}>
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-300">
                <span>Ready to Start</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              </div>
              <p className="mt-3 font-mono text-3xl font-extrabold text-emerald-700 dark:text-emerald-300">
                <AnimatedCount value={derivedSummary.ready_to_start} />
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">Green briefs cleared for kickoff</p>
            </div>

            {/* Large Card 1: Readiness Distribution */}
            <section className={`${glassCardClass} p-5 lg:col-span-5`}>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[#172033] dark:text-white">
                  <PieChart className="h-4 w-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                  <span>Readiness Distribution</span>
                </h2>
                <span className="text-[11px] text-[#64748B] dark:text-slate-400">Red / Amber / Green</span>
              </div>
              <ReadinessDonutChart distribution={derivedSummary.distribution} />
            </section>

            {/* Large Card 2: Recent Activity Feed */}
            <section className={`${glassCardClass} p-5 lg:col-span-7 flex flex-col`}>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[#172033] dark:text-white">
                  <Activity className="h-4 w-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                  <span>Recent Activity</span>
                </h2>
                <span className="text-[11px] text-[#64748B] dark:text-slate-400">Latest workspace events</span>
              </div>

              {!derivedSummary.recent_activity || derivedSummary.recent_activity.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B] dark:border-slate-700/80 dark:bg-navy-950/50 dark:text-slate-400">
                  No recent activity recorded yet. Create a brief, merge a reply, approve a suggestion, or export a brief to log events.
                </div>
              ) : (
                <ul className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {derivedSummary.recent_activity.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs dark:border-slate-800/90 dark:bg-navy-950/70"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white dark:border-slate-700 dark:bg-navy-900">
                          <ActivityIcon eventType={item.event_type} />
                        </span>
                        <div className="min-w-0">
                          <p className="font-medium text-[#172033] dark:text-slate-100">{item.message}</p>
                          {item.project_id && (
                            <Link
                              to={`/project/${item.project_id}/workspace`}
                              className="mt-0.5 inline-block text-[11px] font-medium text-[#2563EB] hover:underline dark:text-blue-300"
                            >
                              Open workspace →
                            </Link>
                          )}
                        </div>
                      </div>
                      <span
                        title={formatDateTime(item.created_at)}
                        className="shrink-0 whitespace-nowrap font-mono text-[11px] text-[#64748B] dark:text-slate-400"
                      >
                        {formatRelativeTime(item.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Bottom Bento Card: Projects Table / Cards */}
            <section className={`${glassCardClass} p-5 lg:col-span-12`}>
              <div className="flex flex-col gap-3 border-b border-[#E2E8F0] pb-4 dark:border-slate-800 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-[#172033] dark:text-white">
                    Workspace Projects ({filteredProjects.length})
                  </h2>
                  <p className="text-xs text-[#64748B] dark:text-slate-400">
                    Click any project to open its verification workspace.
                  </p>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-slate-400" />
                    <input
                      type="search"
                      aria-label="Search projects"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search project or client..."
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-8 pr-3 py-1.5 text-xs text-[#172033] placeholder:text-[#64748B] dark:border-slate-700 dark:bg-navy-950 dark:text-white dark:placeholder:text-slate-400 sm:w-52"
                    />
                  </div>

                  <select
                    aria-label="Filter by verdict"
                    value={verdictFilter}
                    onChange={(e) => setVerdictFilter(e.target.value)}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#172033] dark:border-slate-700 dark:bg-navy-950 dark:text-slate-100"
                  >
                    <option value="ALL">All Verdicts</option>
                    <option value="RED">Verdict: RED (Not Safe)</option>
                    <option value="AMBER">Verdict: AMBER (Clarify)</option>
                    <option value="GREEN">Verdict: GREEN (Ready)</option>
                  </select>

                  <div className="flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#172033] dark:border-slate-700 dark:bg-navy-950 dark:text-slate-100">
                    <ArrowUpDown className="h-3.5 w-3.5 text-[#64748B] dark:text-slate-400" aria-hidden="true" />
                    <select
                      aria-label="Sort projects"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className="bg-transparent text-xs text-[#172033] focus:outline-none dark:text-slate-100"
                    >
                      <option value="updated_desc" className="bg-white dark:bg-navy-950">Last Updated</option>
                      <option value="score_desc" className="bg-white dark:bg-navy-950">Score (High to Low)</option>
                      <option value="score_asc" className="bg-white dark:bg-navy-950">Score (Low to High)</option>
                      <option value="blockers_desc" className="bg-white dark:bg-navy-950">Open Blockers</option>
                      <option value="name_asc" className="bg-white dark:bg-navy-950">Name (A to Z)</option>
                    </select>
                  </div>
                </div>
              </div>

              {projects.length === 0 ? (
                <div className="mt-5 rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-10 text-center dark:border-slate-700 dark:bg-navy-950/60">
                  <FolderKanban className="mx-auto h-10 w-10 text-[#64748B] dark:text-slate-400" />
                  <h3 className="mt-3 text-lg font-bold text-[#172033] dark:text-white">No projects yet</h3>
                  <p className="mx-auto mt-1 max-w-md text-sm text-[#64748B] dark:text-slate-300">
                    Paste a raw client message to extract verified requirements, track open blockers,
                    and verify Safe-to-Start readiness.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      disabled={loadingExample}
                      onClick={handleLoadExample}
                      className="inline-flex items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 py-2.5 text-sm font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50 dark:border-violet-500/50 dark:bg-violet-600/20 dark:text-violet-100 dark:hover:bg-violet-600/30"
                    >
                      {loadingExample && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>Load sample project</span>
                    </button>
                    <Link
                      to="/new"
                      className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500"
                    >
                      <FolderPlus className="h-4 w-4" />
                      <span>Create New Brief</span>
                    </Link>
                  </div>
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="mt-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-8 text-center text-sm text-[#64748B] dark:border-slate-800 dark:bg-navy-950/60 dark:text-slate-300">
                  No projects match your current search or verdict filter.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {/* Column header on desktop */}
                  <div className="hidden md:grid md:grid-cols-12 md:gap-3 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                    <div className="col-span-3">Project</div>
                    <div className="col-span-2">Client</div>
                    <div className="col-span-2">Readiness</div>
                    <div className="col-span-1">Verdict</div>
                    <div className="col-span-2">Open Blockers</div>
                    <div className="col-span-2 text-right">Last Updated</div>
                  </div>

                  {filteredProjects.map((proj) => (
                    <div
                      key={proj.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (renamingId !== proj.id) {
                          navigate(`/project/${proj.id}/workspace`);
                        }
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && renamingId !== proj.id) {
                          e.preventDefault();
                          navigate(`/project/${proj.id}/workspace`);
                        }
                      }}
                      className="grid grid-cols-1 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-left transition hover:border-[#2563EB]/50 hover:bg-white hover:shadow-sm dark:border-slate-800 dark:bg-navy-950/75 dark:hover:border-blue-500/50 dark:hover:bg-navy-900/90 md:grid-cols-12 md:items-center cursor-pointer"
                    >
                      {/* Name + inline rename */}
                      <div className="md:col-span-3 min-w-0">
                        {renamingId === proj.id ? (
                          <div
                            className="flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="text"
                              value={renameText}
                              onChange={(e) => setRenameText(e.target.value)}
                              className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs text-[#172033] dark:border-slate-700 dark:bg-navy-900 dark:text-white"
                              aria-label="New project name"
                            />
                            <button
                              type="button"
                              disabled={busyId === proj.id}
                              onClick={(e) => submitRename(e, proj.id)}
                              className="rounded-lg bg-emerald-600 p-1.5 text-white hover:bg-emerald-500"
                              aria-label="Save name"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenamingId(null);
                              }}
                              className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#172033] dark:border-slate-700 dark:text-slate-300"
                              aria-label="Cancel rename"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div>
                            <p className="truncate text-sm font-bold text-[#172033] dark:text-white">{proj.name}</p>
                            <span className="mt-1 inline-block rounded bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {proj.category}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Client */}
                      <div className="md:col-span-2 text-xs text-[#334155] dark:text-slate-200">
                        <span className="mr-1.5 text-[#64748B] dark:text-slate-400 md:hidden">Client:</span>
                        {proj.client_name || 'Local client'}
                      </div>

                      {/* Readiness Score */}
                      <div className="md:col-span-2">
                        <div className="flex items-center justify-between text-xs md:justify-start md:gap-2">
                          <span className="text-[#64748B] dark:text-slate-400 md:hidden">Readiness:</span>
                          <span className="font-mono font-bold text-[#172033] dark:text-white">
                            {formatScore(proj.readiness_score)}/100
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full max-w-[120px] overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className={`h-full rounded-full ${
                              proj.readiness_verdict === 'GREEN'
                                ? 'bg-emerald-500 dark:bg-emerald-400'
                                : proj.readiness_verdict === 'AMBER'
                                  ? 'bg-amber-500 dark:bg-amber-400'
                                  : 'bg-rose-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, proj.readiness_score ?? 0))}%` }}
                          />
                        </div>
                      </div>

                      {/* Verdict Chip */}
                      <div className="md:col-span-1">
                        <VerdictBadge verdict={proj.readiness_verdict} showFull={false} />
                      </div>

                      {/* Open Blockers */}
                      <div className="md:col-span-2 text-xs">
                        <span className="mr-1.5 text-[#64748B] dark:text-slate-400 md:hidden">Blockers:</span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            (proj.open_blockers_count ?? 0) > 0
                              ? 'bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:border-rose-500/35'
                              : 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:border-emerald-500/35'
                          }`}
                        >
                          {proj.open_blockers_count ?? 0} blockers
                        </span>
                      </div>

                      {/* Last updated & quick actions */}
                      <div className="flex items-center justify-between gap-2 md:col-span-2 md:justify-end">
                        <span
                          title={formatDateTime(proj.updated_at)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-[#64748B] dark:text-slate-400"
                        >
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatRelativeTime(proj.updated_at)}
                        </span>
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={(e) => startRename(e, proj)}
                            className="rounded-lg border border-[#E2E8F0] bg-white p-1.5 text-[#64748B] hover:text-[#172033] dark:border-slate-700 dark:bg-navy-900 dark:text-slate-300 dark:hover:text-white"
                            aria-label={`Rename ${proj.name}`}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === proj.id}
                            onClick={(e) => handleDelete(e, proj)}
                            className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-500/20"
                            aria-label={`Delete ${proj.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
