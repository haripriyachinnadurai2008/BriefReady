import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  FolderKanban,
  FolderPlus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { VerdictBadge } from '../components/StatusBadge';
import { useProject } from '../context/ProjectContext';
import { api } from '../services/api';
import { formatRelativeTime, formatScore } from '../utils/formatters';

export function ProjectsPage() {
  const navigate = useNavigate();
  const { setActiveProjectId, refreshProjects } = useProject();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [verdictFilter, setVerdictFilter] = useState('ALL');

  const loadList = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.listProjects();
      setProjects(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'Could not load projects.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, []);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (verdictFilter !== 'ALL' && p.readiness_verdict !== verdictFilter) return false;
      if (!q) return true;
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.client_name || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [projects, searchQuery, verdictFilter]);

  const handleOpen = (projId) => {
    setActiveProjectId(projId);
    navigate(`/project/${projId}/workspace`);
  };

  const handleDelete = async (projId, name) => {
    setBusyId(projId);
    setError('');
    try {
      await api.deleteProject(projId);
      setProjects((prev) => prev.filter((p) => p.id !== projId));
      await refreshProjects();
    } catch (err) {
      setError(err.message || `Could not delete ${name}.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadSample = async () => {
    setBusyId('sample');
    setError('');
    try {
      const created = await api.loadExampleProject();
      await refreshProjects();
      navigate(`/project/${created.id}/workspace`);
    } catch (err) {
      setError(err.message || 'Could not load sample project.');
      setBusyId(null);
    }
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-[#172033] dark:text-white">
              <FolderKanban className="h-6 w-6 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
              <span>All Projects</span>
            </h1>
            <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
              Search, filter by Safe-to-Start verdict, open workspaces, or manage saved client briefs.
            </p>
          </div>
          <Link
            to="/new"
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:from-blue-500 hover:to-violet-500"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <span>New Brief</span>
          </Link>
        </div>

        {/* Search + Verdict Filter */}
        <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-navy-900/80 dark:shadow-none sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B] dark:text-slate-400" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search all projects"
              placeholder="Search by project name, client, or category..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-[#CBD5E1] bg-white py-2 pl-9 pr-3 text-xs text-[#172033] placeholder:text-[#64748B] dark:border-slate-700 dark:bg-navy-950 dark:text-white dark:placeholder:text-slate-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {['ALL', 'RED', 'AMBER', 'GREEN'].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setVerdictFilter(v)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  verdictFilter === v
                    ? 'bg-[#2563EB] text-white dark:bg-blue-600'
                    : 'border border-[#CBD5E1] bg-white text-[#334155] hover:border-slate-400 dark:border-slate-700 dark:bg-navy-950 dark:text-slate-300 dark:hover:border-slate-500'
                }`}
              >
                {v === 'ALL' ? 'All Verdicts' : v}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-3" aria-label="Loading projects">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-16 animate-pulse rounded-xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center dark:border-slate-700 dark:bg-navy-900/60">
            <p className="text-sm font-bold text-[#172033] dark:text-white">No matching projects found</p>
            <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
              Create a new verified brief or load the seeded Clothing Store sample.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <Link
                to="/new"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 dark:bg-blue-600"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create New Brief</span>
              </Link>
              <button
                type="button"
                disabled={busyId === 'sample'}
                onClick={handleLoadSample}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-2 text-xs font-semibold text-[#172033] hover:border-slate-400 dark:border-slate-700 dark:bg-navy-950 dark:text-slate-200 dark:hover:border-slate-500"
              >
                <Sparkles className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                <span>Load sample project</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white shadow-sm dark:border-slate-800 dark:bg-navy-900/85 dark:shadow-none">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] uppercase tracking-wider text-[#64748B] dark:border-slate-800 dark:bg-navy-950/75 dark:text-slate-400">
                  <th className="px-4 py-3 font-semibold">Project &amp; Client</th>
                  <th className="px-4 py-3 font-semibold">Readiness Score</th>
                  <th className="px-4 py-3 font-semibold">Verdict</th>
                  <th className="px-4 py-3 font-semibold">Open Blockers</th>
                  <th className="px-4 py-3 font-semibold">Last Updated</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800/80">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F8FAFC] dark:hover:bg-navy-950/40">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => handleOpen(p.id)}
                        className="text-left font-bold text-[#172033] hover:text-[#2563EB] dark:text-white dark:hover:text-blue-300"
                      >
                        {p.name}
                      </button>
                      <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                        {p.client_name || 'Client unspecified'} · {p.category}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-[#172033] dark:text-white">
                      {formatScore(p.readiness_score)}/100
                    </td>
                    <td className="px-4 py-3">
                      <VerdictBadge verdict={p.readiness_verdict} showFull={false} />
                    </td>
                    <td className="px-4 py-3 font-semibold text-amber-700 dark:text-amber-300">
                      {p.open_blockers_count ?? 0} blockers
                    </td>
                    <td className="px-4 py-3 text-[#64748B] dark:text-slate-400">
                      {formatRelativeTime(p.updated_at || p.created_at)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpen(p.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-[#2563EB] hover:bg-blue-100 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-200 dark:hover:bg-blue-500/25"
                        >
                          <span>Open</span>
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          aria-label={`Delete ${p.name}`}
                          onClick={() => handleDelete(p.id, p.name)}
                          className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-1.5 text-[#64748B] hover:border-rose-300 hover:text-rose-700 disabled:opacity-50 dark:border-slate-700 dark:bg-navy-950 dark:text-slate-400 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
