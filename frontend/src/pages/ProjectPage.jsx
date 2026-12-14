import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ShieldAlert, Users } from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { ModeBadge } from '../components/ModeBadge';
import { PathToGreenPanel } from '../components/PathToGreenPanel';
import { ScoreBar } from '../components/ScoreBar';
import { ScoreGauge } from '../components/ScoreGauge';
import { VerdictBadge } from '../components/StatusBadge';
import { CaughtByBriefReadyPanel, TrustPipelineBanner } from '../components/TrustPipelineBanner';
import WhatHappensNextCard from '../components/onboarding/WhatHappensNextCard';
import ProjectWorkflowIndicator from '../components/onboarding/ProjectWorkflowIndicator';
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
  const [showRolesEditor, setShowRolesEditor] = useState(false);
  const [roleDraft, setRoleDraft] = useState({});

  const loadProject = useCallback(async () => {
    setError('');
    try {
      const data = await api.getProject(id);
      setProject(data);
      setRoleDraft(data.participant_roles || {});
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

  const handleSaveParticipantRoles = async () => {
    setBusy(true);
    setError('');
    try {
      const updated = await api.updateParticipants(id, roleDraft);
      setProject(updated);
      setRoleDraft(updated.participant_roles || {});
      setShowRolesEditor(false);
    } catch (err) {
      setError(err.message || 'Could not update participant roles.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <AppLayout>
        <div className="space-y-4" aria-label="Loading project workspace">
          <div className="h-10 w-64 animate-pulse rounded-xl bg-slate-200 dark:bg-navy-900/80" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70" />
            ))}
          </div>
          <div className="h-32 animate-pulse rounded-xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70" />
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
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Dashboard</span>
            </Link>
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-extrabold tracking-tight text-[#172033] dark:text-white">{project.name}</h1>
              {project.client_name && (
                <span className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-0.5 text-xs font-medium text-[#334155] dark:border-slate-700 dark:bg-navy-900 dark:text-slate-200">
                  {project.client_name}
                </span>
              )}
              <span className="rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-[#334155] dark:bg-slate-800 dark:text-slate-300">
                {project.category}
              </span>
              <ModeBadge mode={project.analysis_mode} notice={project.mode_notice} />
            </div>
            <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
              Review extracted requirements alongside exact client quotes, approve or edit items, and see what blocks sign-off. Next: review Assumptions or check Readiness.
            </p>
          </div>

          <div
            data-testid="workspace-counts-strip"
            className="flex flex-wrap items-center gap-2 text-xs font-semibold"
          >
            <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200">
              {confirmedCount} Confirmed
            </span>
            <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
              {unclearCount} Unclear
            </span>
            <span className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200">
              {missingCount} Missing
            </span>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            {error}
          </div>
        )}

        {/* Top Summary Cards */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-navy-900/85 dark:shadow-none">
            <ScoreGauge score={readiness.overall_score ?? project.readiness_score} verdict={readiness.verdict || project.readiness_verdict} size={68} />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                Readiness
              </p>
              <p className="font-mono text-lg font-extrabold text-[#172033] dark:text-white">
                {formatScore(readiness.overall_score ?? project.readiness_score)}/100
              </p>
            </div>
          </div>

          <div className="flex flex-col justify-center rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-navy-900/85 dark:shadow-none">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              Safe-to-Start Verdict
            </p>
            <div className="mt-1.5">
              <VerdictBadge verdict={readiness.verdict || project.readiness_verdict} showFull={false} />
            </div>
          </div>

          <div className="flex flex-col justify-center rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-navy-900/85 dark:shadow-none">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              Open Blockers
            </p>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-xl font-extrabold text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              <span>
                {(project.questions || []).filter((q) => q.status !== 'answered' && q.status !== 'removed' && q.priority === 'blocking').length}
              </span>
            </p>
          </div>

          <div className="flex flex-col justify-center rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-navy-900/85 dark:shadow-none">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              Claims Caught
            </p>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-xl font-extrabold text-amber-700 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span>{project.pipeline_stats?.rejected_claims?.length ?? 0}</span>
            </p>
          </div>
        </div>

        <TrustPipelineBanner stats={project.pipeline_stats} />

        <WhatHappensNextCard project={project} projectsCount={1} compact />

        <ProjectWorkflowIndicator project={project} />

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

        {project.pipeline_stats?.chunked && project.pipeline_stats?.chunk_notice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/40 bg-blue-500/10 p-3 text-xs text-blue-800 dark:text-blue-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <span>{project.pipeline_stats.chunk_notice}</span>
          </div>
        )}

        {(project.participants?.length > 1 || Object.keys(project.participant_roles || {}).length > 0) && (
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-xs shadow-sm dark:border-slate-800 dark:bg-navy-900/85 dark:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span className="font-bold text-[#172033] dark:text-white">
                  Participants ({project.participants?.length || Object.keys(project.participant_roles || {}).length})
                </span>
                <span className="text-[#64748B] dark:text-slate-400">
                  Only participants marked <strong>Client</strong> produce evidence quotes.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowRolesEditor((v) => !v)}
                className="rounded-lg border border-[#CBD5E1] px-2.5 py-1 font-semibold text-[#172033] hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-navy-950"
              >
                {showRolesEditor ? 'Hide roles' : 'Edit participant roles'}
              </button>
            </div>
            {showRolesEditor && (
              <div className="mt-3 space-y-2.5 border-t border-[#E2E8F0] pt-3 dark:border-slate-800">
                <div className="grid gap-2 sm:grid-cols-2">
                  {(project.participants || []).map((pt) => (
                    <div
                      key={pt.sender}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 dark:border-slate-800 dark:bg-navy-950"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#172033] dark:text-white">{pt.sender}</p>
                        <p className="text-[10px] text-[#64748B] dark:text-slate-400">
                          {pt.message_count} msg(s)
                        </p>
                      </div>
                      <select
                        aria-label={`Role for ${pt.sender}`}
                        value={roleDraft[pt.sender] || pt.role || 'client'}
                        onChange={(e) => setRoleDraft((prev) => ({ ...prev, [pt.sender]: e.target.value }))}
                        className="rounded-md border border-[#CBD5E1] bg-white px-2 py-1 text-xs text-[#172033] dark:border-slate-700 dark:bg-navy-900 dark:text-white"
                      >
                        <option value="client">Client</option>
                        <option value="builder">Builder / team</option>
                        <option value="other">Other</option>
                        <option value="ignore">Ignore</option>
                      </select>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveParticipantRoles}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                >
                  Re-verify with updated roles
                </button>
              </div>
            )}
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
