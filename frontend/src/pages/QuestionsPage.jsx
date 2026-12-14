import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { QuestionsTab } from '../components/project/QuestionsTab';
import { ScoreBar } from '../components/ScoreBar';
import { VerdictBadge } from '../components/StatusBadge';
import { api } from '../services/api';

export function QuestionsPage() {
  const { id } = useParams();
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadProject = useCallback(async () => {
    setError('');
    try {
      const data = await api.getProject(id);
      setProject(data);
    } catch (err) {
      setError(err.message || 'Could not load clarification questions.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadProject();
  }, [loadProject]);

  return (
    <AppLayout>
      {loading ? (
        <div className="space-y-4" aria-label="Loading Clarification Questions">
          <div className="h-12 w-64 animate-pulse rounded-xl bg-navy-900/70" />
          <div className="h-72 animate-pulse rounded-2xl border border-slate-800 bg-navy-900/70" />
        </div>
      ) : error || !project ? (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-8 text-center">
          <p className="text-sm font-bold text-rose-200">{error || 'Project not found.'}</p>
          <Link
            to="/dashboard"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Dashboard</span>
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <Link
                to={`/project/${project.id}/workspace`}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Split Workspace</span>
              </Link>
              <h1 className="mt-1.5 flex items-center gap-2 text-2xl font-extrabold tracking-tight text-white">
                <MessageSquare className="h-6 w-6 text-blue-400" aria-hidden="true" />
                <span>Clarification Questions — {project.name}</span>
              </h1>
              <p className="mt-1 text-xs text-slate-400">
                Prioritized questions derived from open blockers. Copy them for WhatsApp or email, then merge client answers in Reply Merge.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to={`/project/${project.id}/debt`}
                className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                Debt Tracker
              </Link>
              <VerdictBadge verdict={project.readiness_verdict} showFull={false} />
            </div>
          </div>

          <ScoreBar readiness={project.readiness_data || {}} />

          <QuestionsTab project={project} onProjectUpdated={setProject} />
        </div>
      )}
    </AppLayout>
  );
}
