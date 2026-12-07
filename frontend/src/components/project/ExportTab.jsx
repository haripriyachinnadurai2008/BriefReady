import { useEffect, useState } from 'react';
import { AlertTriangle, FileCheck2, FileCode2, FileDown, FileText, Loader2 } from 'lucide-react';
import { api } from '../../services/api';

export function ExportTab({ projectId, project }) {
  const [previewFormat, setPreviewFormat] = useState('markdown');
  const [previewText, setPreviewText] = useState('');
  const [loading, setLoading] = useState(false);
  const verdict = project?.readiness_verdict || 'RED';
  const signoffBlocked = verdict === 'RED';

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    api
      .fetchExportText(projectId, previewFormat)
      .then((txt) => {
        if (mounted) setPreviewText(txt);
      })
      .catch(() => {
        if (mounted) setPreviewText('Unable to load export preview.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [projectId, previewFormat]);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-navy-900/85 p-5">
        <h3 className="text-base font-bold text-white">Export Verified Brief</h3>
        <p className="mt-1 text-xs text-slate-400">
          Every export preserves requirement status, provenance labels, exact evidence quotes,
          open questions, assumptions, Safe-to-Start score/verdict, and version number. Unapproved
          items are clearly marked.
        </p>

        <div className="mt-4 flex flex-wrap gap-3">
          <a
            href={api.getExportUrl(projectId, 'pdf')}
            download
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-xs font-semibold text-white hover:from-blue-500 hover:to-violet-500"
          >
            <FileDown className="h-4 w-4" />
            <span>Download Full Brief PDF</span>
          </a>
          {signoffBlocked ? (
            <button
              type="button"
              disabled
              className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-300 opacity-75"
              title="Scope Sign-Off PDF is blocked while Safe-to-Start verdict is RED"
            >
              <AlertTriangle className="h-4 w-4" />
              <span>Sign-Off PDF Blocked (RED)</span>
            </button>
          ) : (
            <a
              href={api.getSignoffExportUrl(projectId)}
              download
              className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
            >
              <FileCheck2 className="h-4 w-4" />
              <span>Download Scope Sign-Off PDF (1-Page)</span>
            </a>
          )}
          <a
            href={api.getExportUrl(projectId, 'markdown')}
            download
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-navy-950 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
          >
            <FileText className="h-4 w-4 text-blue-400" />
            <span>Download Markdown (.md)</span>
          </a>
          <a
            href={api.getExportUrl(projectId, 'json')}
            download
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-navy-950 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
          >
            <FileCode2 className="h-4 w-4 text-violet-400" />
            <span>Download JSON (.json)</span>
          </a>
        </div>

        {signoffBlocked ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>
              <strong>Scope Sign-Off PDF blocked:</strong> Verdict is RED. Raise readiness to 45+,
              resolve missing critical items, and clear open contradictions first.
            </span>
          </div>
        ) : verdict === 'AMBER' ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              <strong>AMBER Warning:</strong> The 1-page Scope Sign-Off PDF will be stamped{' '}
              <em>&quot;OPEN ITEMS REMAIN&quot;</em> and labelled{' '}
              <em>&quot;Scope summary for sign-off, not a legal contract&quot;</em>.
            </span>
          </div>
        ) : null}
      </div>

      <div className="rounded-xl border border-slate-800 bg-navy-900/85 p-5">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Export Preview
          </h4>
          <div className="flex gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setPreviewFormat('markdown')}
              className={`rounded-lg border px-2.5 py-1 ${
                previewFormat === 'markdown'
                  ? 'border-blue-500 bg-blue-500/20 text-blue-200'
                  : 'border-slate-700 text-slate-400'
              }`}
            >
              Markdown
            </button>
            <button
              type="button"
              onClick={() => setPreviewFormat('json')}
              className={`rounded-lg border px-2.5 py-1 ${
                previewFormat === 'json'
                  ? 'border-blue-500 bg-blue-500/20 text-blue-200'
                  : 'border-slate-700 text-slate-400'
              }`}
            >
              JSON
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Generating preview...
          </div>
        ) : (
          <pre className="mt-4 max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-navy-950 p-4 font-mono text-xs leading-relaxed text-slate-200">
            {previewText}
          </pre>
        )}
      </div>
    </div>
  );
}
