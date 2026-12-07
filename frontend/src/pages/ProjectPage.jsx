import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ShieldAlert } from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { ModeBadge } from '../components/ModeBadge';
import { PathToGreenPanel } from '../components/PathToGreenPanel';
import { ScoreBar } from '../components/ScoreBar';
import { ScoreGauge } from '../components/ScoreGauge';
import { VerdictBadge } from '../components/StatusBadge';
import { CaughtByBriefReadyPanel, TrustPipelineBanner } from '../components/TrustPipelineBanner';
import { RequirementsTab } from '../components/project/RequirementsTab';
import { FirewallTab } from '../components/project/FirewallTab';
import { DebtTrackerTab } from '../components/project/DebtTrackerTab';
import { QuestionsTab } from '../components/project/QuestionsTab';
import { ReplyMergeTab } from '../components/project/ReplyMergeTab';
import { BriefTab } from '../components/project/BriefTab';
import { VersionsTab } from '../components/project/VersionsTab';
import { ExportTab } from '../components/project/ExportTab';
import { api } from '../services/api';
import { formatScore } from '../utils/formatters';

const TABS = [
  { id: 'requirements', label: 'Requirements' },
  { id: 'caught', label: 'Caught by BriefReady' },
  { id: 'path', label: 'Path to Green' },
  { id: 'firewall', label: 'Assumption Firewall' },
  { id: 'debt', label: 'Debt Tracker' },
  { id: 'questions', label: 'Questions' },
  { id: 'reply-merge', label: 'Reply Merge' },
  { id: 'brief', label: 'Brief' },
  { id: 'versions', label: 'Versions' },
  { id: 'export', label: 'Export' },
];

export function ProjectPage() {
  const { id } = useParams();
  const [project, setProject] = useState(null);
  const [activeTab, setActiveTab] = useState('requirements');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadProject = useCallback(async () => {
    setError('');
    try {
      const data = await api.getProject(id);
      setProject(data);
    } catch (err) {
      setError(err.message || 'Failed to load project.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    loadProject();
  }, [loadProject]);

  const handleApproveAction = async (payload) => {
    setBusy(true);
    setError('');
    try {
      const updated = await api.approveAction(id, payload);
      setProject(updated);
    } catch (err) {
      setError(err.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateProject = async (payload) => {
    setBusy(true);
    setError('');
    try {
      const updated = await api.updateProject(id, payload);
      setProject(updated);
    } catch (err) {
      setError(err.message || 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <AppLayout>
        <div className="space-y-4" aria-label="Loading project workspace">
          <div className="h-10 w-64 animate-pulse rounded-xl bg-navy-900/80" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-xl border border-slate-800 bg-navy-900/70" />
            ))}
          </div>
          <div className="h-32 animate-pulse rounded-xl border border-slate-800 bg-navy-900/70" />
        </div>
      </AppLayout>
    );
  }

  if (!project) {
    return (
      <AppLayout>
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-8 text-center">
          <p className="text-base font-bold text-rose-200">{error || 'Project not found.'}</p>
          <Link
            to="/dashboard"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Dashboard</span>
          </Link>
        </div>
      </AppLayout>
    );
  }

  const readiness = project.readiness_data || {};
  const allReqs = project.requirements || [];
  const confirmedCount = allReqs.filter((r) => r.status === 'confirmed').length;
  const unclearCount = allReqs.filter((r) => r.status === 'unclear' || r.status === 'pending_review').length;
  const missingCount = allReqs.filter((r) => r.status === 'missing').length;

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Dashboard</span>
            </Link>
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-extrabold tracking-tight text-white">{project.name}</h1>
              {project.client_name && (
                <span className="rounded-md border border-slate-700 bg-navy-900 px-2.5 py-0.5 text-xs font-medium text-slate-200">
                  {project.client_name}
                </span>
              )}
              <span className="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-300">
                {project.category}
              </span>
              <ModeBadge mode={project.analysis_mode} notice={project.mode_notice} />
            </div>
          </div>

          <div
            data-testid="workspace-counts-strip"
            className="flex flex-wrap items-center gap-2 text-xs font-semibold"
          >
            <span className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-emerald-200">
              {confirmedCount} Confirmed
            </span>
            <span className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-amber-200">
              {unclearCount} Unclear
            </span>
            <span className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-rose-200">
              {missingCount} Missing
            </span>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Top Summary Cards */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-navy-900/85 p-3.5">
            <ScoreGauge score={readiness.overall_score ?? project.readiness_score} verdict={readiness.verdict || project.readiness_verdict} size={68} />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Readiness
              </p>
              <p className="font-mono text-lg font-extrabold text-white">
                {formatScore(readiness.overall_score ?? project.readiness_score)}/100
              </p>
            </div>
          </div>

          <div className="flex flex-col justify-center rounded-xl border border-slate-800 bg-navy-900/85 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Safe-to-Start Verdict
            </p>
            <div className="mt-1.5">
              <VerdictBadge verdict={readiness.verdict || project.readiness_verdict} showFull={false} />
            </div>
          </div>

          <div className="flex flex-col justify-center rounded-xl border border-slate-800 bg-navy-900/85 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Open Blockers
            </p>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-xl font-extrabold text-rose-300">
              <AlertTriangle className="h-4 w-4 text-rose-400" />
              <span>
                {(project.questions || []).filter((q) => q.status !== 'answered' && q.status !== 'removed' && q.priority === 'blocking').length}
              </span>
            </p>
          </div>

          <div className="flex flex-col justify-center rounded-xl border border-slate-800 bg-navy-900/85 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Claims Caught
            </p>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-xl font-extrabold text-amber-300">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              <span>{project.pipeline_stats?.rejected_claims?.length ?? 0}</span>
            </p>
          </div>
        </div>

        <TrustPipelineBanner stats={project.pipeline_stats} />

        {/* Safe-to-Start Gate Banner */}
        <ScoreBar readiness={readiness} />

        {(readiness.missing_critical_items?.length > 0 || readiness.open_contradictions?.length > 0) && (
          <div className="flex flex-wrap items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="space-y-1">
              {readiness.missing_critical_items?.length > 0 && (
                <p>
                  <strong>Missing critical item(s) blocking GREEN:</strong>{' '}
                  {readiness.missing_critical_items.join(', ')}
                </p>
              )}
              {readiness.open_contradictions?.length > 0 && (
                <p>
                  <strong>Open contradiction(s):</strong> {readiness.open_contradictions.join('; ')}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Project workspace tabs"
          className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-2"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-blue-600/20 text-blue-200 border border-blue-500/40'
                    : 'text-slate-400 hover:bg-navy-900 hover:text-white border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Active Tab Content */}
        <div>
          {activeTab === 'requirements' && (
            <RequirementsTab project={project} onApproveAction={handleApproveAction} busy={busy} />
          )}
          {activeTab === 'caught' && (
            <CaughtByBriefReadyPanel rejectedClaims={project.pipeline_stats?.rejected_claims || []} />
          )}
          {activeTab === 'path' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Link
                  to={`/project/${project.id}/readiness`}
                  className="text-xs font-semibold text-emerald-300 hover:underline"
                >
                  Open full /project/{project.id}/readiness breakdown →
                </Link>
              </div>
              <PathToGreenPanel pathToGreen={project.path_to_green} />
            </div>
          )}
          {activeTab === 'firewall' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Link
                  to={`/project/${project.id}/firewall`}
                  className="text-xs font-semibold text-violet-300 hover:underline"
                >
                  Open dedicated /project/{project.id}/firewall queue →
                </Link>
              </div>
              <FirewallTab project={project} onProjectUpdated={setProject} busy={busy} />
            </div>
          )}
          {activeTab === 'debt' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Link
                  to={`/project/${project.id}/debt`}
                  className="text-xs font-semibold text-amber-300 hover:underline"
                >
                  Open dedicated /project/{project.id}/debt tracker →
                </Link>
              </div>
              <DebtTrackerTab
                project={project}
                onProjectUpdated={setProject}
                onUpdateProject={handleUpdateProject}
                busy={busy}
              />
            </div>
          )}
          {activeTab === 'questions' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Link
                  to={`/project/${project.id}/questions`}
                  className="text-xs font-semibold text-blue-300 hover:underline"
                >
                  Open dedicated /project/{project.id}/questions page →
                </Link>
              </div>
              <QuestionsTab
                project={project}
                onProjectUpdated={setProject}
                onUpdateProject={handleUpdateProject}
                busy={busy}
              />
            </div>
          )}
          {activeTab === 'reply-merge' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Link
                  to={`/project/${project.id}/versions`}
                  className="text-xs font-semibold text-blue-300 hover:underline"
                >
                  Open dedicated /project/{project.id}/versions timeline &amp; merge →
                </Link>
              </div>
              <ReplyMergeTab project={project} onReload={loadProject} />
            </div>
          )}
          {activeTab === 'brief' && (
            <BriefTab project={project} onUpdateProject={handleUpdateProject} busy={busy} />
          )}
          {activeTab === 'versions' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Link
                  to={`/project/${project.id}/versions`}
                  className="text-xs font-semibold text-blue-300 hover:underline"
                >
                  Open dedicated /project/{project.id}/versions timeline &amp; merge →
                </Link>
              </div>
              <VersionsTab projectId={project.id} />
            </div>
          )}
          {activeTab === 'export' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Link
                  to={`/project/${project.id}/export`}
                  className="text-xs font-semibold text-blue-300 hover:underline"
                >
                  Open dedicated /project/{project.id}/export document builder →
                </Link>
              </div>
              <ExportTab projectId={project.id} project={project} />
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
