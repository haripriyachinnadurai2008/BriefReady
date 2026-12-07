import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ExternalLink,
  FileDown,
  FileText,
  FolderPlus,
  Printer,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { VerdictBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { formatRelativeTime, formatScore } from '../utils/formatters';

export function BriefsPage() {
  const [briefs, setBriefs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api
      .getFinalBriefs()
      .then((res) => {
        if (active) setBriefs(res?.briefs || []);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load final briefs.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-white">
              <FileText className="h-6 w-6 text-blue-400" aria-hidden="true" />
              <span>Final Briefs</span>
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Review verified client briefs across all projects, download PDFs/Markdown, or open client confirmation links.
            </p>
          </div>
          <Link
            to="/new"
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:from-blue-500 hover:to-violet-500"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <span>Create New Brief</span>
          </Link>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading briefs">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-navy-900/70" />
            ))}
          </div>
        ) : briefs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-700 bg-navy-900/60 p-10 text-center">
            <p className="text-sm font-bold text-white">No briefs created yet</p>
            <p className="mt-1 text-xs text-slate-400">
              Start a new project brief to extract, verify, and export scope documents.
            </p>
            <Link
              to="/new"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create New Brief</span>
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {briefs.map((b) => (
              <article
                key={b.project_id}
                className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-navy-900/90 p-5 text-xs"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-bold text-white">{b.project_name}</h2>
                      <p className="text-[11px] text-slate-400">
                        {b.client_name || 'Client'} · v{b.version_number}
                      </p>
                    </div>
                    <VerdictBadge verdict={b.readiness_verdict} showFull={false} />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
                      {b.confirmed_count} Confirmed
                    </span>
                    <span className="rounded bg-violet-500/15 px-2 py-0.5 font-semibold text-violet-300">
                      {b.approved_suggestions_count} Approved Suggestions
                    </span>
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-300">
                      {b.pending_count} Pending
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      Readiness: <strong className="font-mono text-white">{formatScore(b.readiness_score)}/100</strong>
                    </span>
                    <span>
                      Client approval:{' '}
                      <strong className="text-slate-200">{b.approval_label}</strong>
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
                  <Link
                    to={`/project/${b.project_id}/export`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preview &amp; Export</span>
                  </Link>
                  <button
                    type="button"
                    onClick={async () => {
                      const blob = await api.downloadProjectExport(b.project_id, 'pdf');
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${(b.project_name || 'brief').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(url);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-slate-200 hover:border-slate-500"
                  >
                    <FileDown className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const blob = await api.downloadProjectExport(b.project_id, 'markdown');
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${(b.project_name || 'brief').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.md`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(url);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-slate-200 hover:border-slate-500"
                  >
                    <span>MD</span>
                  </button>
                  {b.share_path && (
                    <Link
                      to={b.share_path}
                      className="inline-flex items-center gap-1 text-blue-300 hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      <span>Share</span>
                    </Link>
                  )}
                  <span className="ml-auto text-[10px] text-slate-500">
                    {formatRelativeTime(b.updated_at)}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
