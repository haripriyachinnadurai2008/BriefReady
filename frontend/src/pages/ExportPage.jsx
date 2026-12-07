import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Copy,
  FileDown,
  FileText,
  Link2,
  Loader2,
  Printer,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { BriefDocumentPreview } from '../components/BriefDocumentPreview';
import { api } from '../services/api';

const INCLUDE_TOGGLES = [
  { key: 'include_confirmed_scope', label: 'Confirmed scope' },
  { key: 'include_pending_requirements', label: 'Pending requirements' },
  { key: 'include_assumptions_approved', label: 'Assumptions approved' },
  { key: 'include_open_decisions', label: 'Open decisions' },
  { key: 'include_evidence_quotes', label: 'Evidence quotes' },
  { key: 'include_readiness_summary', label: 'Readiness summary' },
  { key: 'include_version_history', label: 'Version history' },
];

export function ExportPage() {
  const { id } = useParams();
  const [project, setProject] = useState(null);
  const [versions, setVersions] = useState([]);
  const [options, setOptions] = useState({
    version_number: null,
    template: 'full_brief',
    client_name: '',
    project_title: '',
    include_confirmed_scope: true,
    include_pending_requirements: true,
    include_assumptions_approved: true,
    include_open_decisions: true,
    include_evidence_quotes: true,
    include_readiness_summary: true,
    include_version_history: false,
  });

  const [docData, setDocData] = useState(null);
  const [markdown, setMarkdown] = useState('');
  const [loading, setLoading] = useState(true);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [shareUrl, setShareUrl] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([api.getProject(id), api.getVersions(id)])
      .then(([proj, vers]) => {
        if (!active) return;
        setProject(proj);
        const list = Array.isArray(vers) ? vers : [];
        setVersions(list);
        setOptions((prev) => ({
          ...prev,
          version_number: list[0]?.version_number || null,
          client_name: proj?.client_name || '',
          project_title: proj?.name || '',
        }));
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load project export.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const refreshPreview = useCallback(async () => {
    if (!project) return;
    setPreviewBusy(true);
    try {
      const res = await api.previewCustomExport(id, {
        ...options,
        version_number: options.version_number ? Number(options.version_number) : null,
      });
      setDocData(res.document);
      setMarkdown(res.markdown || '');
      if (res.document?.client_approval?.share_path && typeof window !== 'undefined') {
        setShareUrl(`${window.location.origin}${res.document.client_approval.share_path}`);
      }
    } catch (err) {
      setError(err.message || 'Failed to build export preview.');
    } finally {
      setPreviewBusy(false);
    }
  }, [id, project, options]);

  useEffect(() => {
    if (project) {
      refreshPreview();
    }
  }, [project, refreshPreview]);

  const handleToggle = (key) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDownloadPdf = async () => {
    setExportBusy(true);
    setError('');
    try {
      const blob = await api.downloadCustomPdf(id, {
        ...options,
        version_number: options.version_number ? Number(options.version_number) : null,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(options.project_title || 'brief').toLowerCase().replace(/[^a-z0-9]+/g, '_')}_v${options.version_number || 1}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setToast('PDF downloaded.');
      setTimeout(() => setToast(''), 2200);
    } catch (err) {
      setError(err.message || 'Could not download PDF.');
    } finally {
      setExportBusy(false);
    }
  };

  const handleDownloadMarkdown = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(options.project_title || 'brief').toLowerCase().replace(/[^a-z0-9]+/g, '_')}_v${options.version_number || 1}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setToast('Markdown downloaded.');
    setTimeout(() => setToast(''), 2200);
  };

  const handleCopyClipboard = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
    } catch {}
    setToast('Brief copied to clipboard.');
    setTimeout(() => setToast(''), 2200);
  };

  const handleCreateShareLink = async () => {
    setExportBusy(true);
    setError('');
    try {
      const res = await api.createBriefShareLink(id, {
        ...options,
        version_number: options.version_number ? Number(options.version_number) : null,
      });
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      setShareUrl(`${origin}${res.share_path}`);
      setToast('Client confirmation link generated.');
      await refreshPreview();
    } catch (err) {
      setError(err.message || 'Could not create share confirmation link.');
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <AppLayout>
      {loading ? (
        <div className="space-y-4" aria-label="Loading Brief Export">
          <div className="h-12 w-64 animate-pulse rounded-xl bg-navy-900/70" />
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="h-96 animate-pulse rounded-2xl border border-slate-800 bg-navy-900/70 lg:col-span-4" />
            <div className="h-96 animate-pulse rounded-2xl border border-slate-800 bg-navy-900/70 lg:col-span-8" />
          </div>
        </div>
      ) : !project ? (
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
                <Printer className="h-6 w-6 text-blue-400" aria-hidden="true" />
                <span>Brief Export — {project.name}</span>
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {toast && (
                <span role="status" className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-200">
                  <Check className="h-3.5 w-3.5" />
                  <span>{toast}</span>
                </span>
              )}
              <Link
                to={`/project/${project.id}/readiness`}
                className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                Readiness
              </Link>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            {/* LEFT: Export Options Panel */}
            <aside className="space-y-4 lg:col-span-4">
              <div className="space-y-4 rounded-2xl border border-slate-800 bg-navy-900/90 p-5 text-xs">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Export Options
                </h2>

                {/* Version Selector */}
                <label className="block">
                  <span className="mb-1 block font-semibold text-slate-300">Version</span>
                  <select
                    aria-label="Export version selector"
                    value={options.version_number || ''}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        version_number: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={v.version_number}>
                        v{v.version_number} — {v.change_summary}
                      </option>
                    ))}
                  </select>
                </label>

                {/* Template Selector */}
                <div>
                  <span className="mb-1 block font-semibold text-slate-300">Template</span>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'short_summary', label: 'Short summary' },
                      { id: 'full_brief', label: 'Full brief' },
                    ].map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => setOptions((prev) => ({ ...prev, template: tpl.id }))}
                        className={`rounded-lg border px-3 py-2 font-semibold transition ${
                          options.template === tpl.id
                            ? 'border-blue-500 bg-blue-600/20 text-white'
                            : 'border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Project Title & Client Name */}
                <label className="block">
                  <span className="mb-1 block font-semibold text-slate-300">Project title</span>
                  <input
                    type="text"
                    value={options.project_title}
                    onChange={(e) => setOptions((prev) => ({ ...prev, project_title: e.target.value }))}
                    className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block font-semibold text-slate-300">Client name</span>
                  <input
                    type="text"
                    placeholder="e.g. Riya (Clothing Store)"
                    value={options.client_name}
                    onChange={(e) => setOptions((prev) => ({ ...prev, client_name: e.target.value }))}
                    className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                  />
                </label>

                {/* Section Toggles */}
                <div>
                  <span className="mb-2 block font-semibold text-slate-300">Include sections</span>
                  <div className="space-y-1.5">
                    {INCLUDE_TOGGLES.map((t) => (
                      <label
                        key={t.key}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-navy-950/70 px-3 py-1.5 text-slate-200 hover:border-slate-600"
                      >
                        <input
                          type="checkbox"
                          checked={!!options[t.key]}
                          onChange={() => handleToggle(t.key)}
                          className="h-3.5 w-3.5 accent-blue-500"
                        />
                        <span>{t.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Download & Copy Buttons */}
                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={handleDownloadPdf}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 font-semibold text-white hover:from-blue-500 hover:to-violet-500 disabled:opacity-50"
                  >
                    <FileDown className="h-4 w-4" aria-hidden="true" />
                    <span>Download PDF</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadMarkdown}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-navy-950 px-3 py-2 font-semibold text-slate-200 hover:border-slate-500"
                    >
                      <FileText className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                      <span>Download Markdown</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyClipboard}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-navy-950 px-3 py-2 font-semibold text-slate-200 hover:border-slate-500"
                    >
                      <Copy className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span>Copy to clipboard</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={handleCreateShareLink}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    <Link2 className="h-4 w-4" aria-hidden="true" />
                    <span>Generate client confirmation link</span>
                  </button>

                  {shareUrl && (
                    <div className="rounded-lg border border-slate-700 bg-navy-950 p-2.5">
                      <p className="text-[11px] font-semibold text-slate-400">
                        Public Read-Only Client Brief Link:
                      </p>
                      <a
                        href={shareUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 block truncate font-mono text-[11px] text-blue-300 underline"
                      >
                        {shareUrl}
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </aside>

            {/* RIGHT: Live A4 Preview */}
            <main className="lg:col-span-8">
              {previewBusy && !docData ? (
                <div className="flex items-center justify-center rounded-2xl border border-slate-800 bg-navy-900/70 py-24 text-xs text-slate-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Rendering A4 brief preview...
                </div>
              ) : (
                <BriefDocumentPreview documentData={docData} />
              )}
            </main>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
