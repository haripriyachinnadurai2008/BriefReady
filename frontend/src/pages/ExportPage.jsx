import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  FileDown,
  FileText,
  Link2,
  Loader2,
  Lock,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { BriefDocumentPreview } from '../components/BriefDocumentPreview';
import { AcceptanceCriteriaPanel } from '../components/project/AcceptanceCriteriaPanel';
import { formatQuoteAttribution } from '../utils/formatters';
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
  const [viewMode, setViewMode] = useState('brief'); // brief | signoff_pack
  const [packInfo, setPackInfo] = useState(null);
  const [manualOutOfScope, setManualOutOfScope] = useState('');
  const [packBusy, setPackBusy] = useState(false);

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
      api
        .getCriteria(id)
        .then((res) => setPackInfo(res))
        .catch(() => {});
    }
  }, [project, id, refreshPreview]);

  const handleGeneratePack = async () => {
    setPackBusy(true);
    setError('');
    try {
      const extras = manualOutOfScope
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.generateSignoffPack(id, {
        client_name: options.client_name || undefined,
        manual_out_of_scope: extras,
      });
      if (res?.project) setProject(res.project);
      const refreshed = await api.getCriteria(id);
      setPackInfo(refreshed);
      setToast(`Generated Sign-Off Pack #${res?.pack?.pack_version || 1}.`);
      setTimeout(() => setToast(''), 2500);
    } catch (err) {
      setError(err.message || 'Sign-Off Pack is blocked.');
    } finally {
      setPackBusy(false);
    }
  };

  const handleDownloadPack = async (format) => {
    setPackBusy(true);
    setError('');
    try {
      const out = await api.downloadSignoffPack(id, format);
      const blob =
        format === 'md'
          ? new Blob([out], { type: 'text/markdown;charset=utf-8' })
          : out;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = (options.project_title || project?.name || 'brief')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_');
      a.download = `${slug}_signoff_pack.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      setToast(`Downloaded Sign-Off Pack (${format.toUpperCase()}).`);
      setTimeout(() => setToast(''), 2500);
    } catch (err) {
      setError(err.message || 'Could not export Sign-Off Pack.');
    } finally {
      setPackBusy(false);
    }
  };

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
              <p className="mt-1 text-xs text-slate-400">
                Preview verified scope sections, approve acceptance criteria, and download PDF, Markdown, or a Client Sign-Off Pack when Readiness is GREEN.
              </p>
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

          {/* Switch between existing One-Page Brief Export and FULL GREEN-gated Client Sign-Off Pack */}
          <div role="tablist" aria-label="Export views" className="flex flex-wrap gap-2 border-b border-slate-800 pb-2.5 text-xs">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'brief'}
              onClick={() => setViewMode('brief')}
              className={`rounded-lg border px-3.5 py-2 font-semibold transition ${
                viewMode === 'brief'
                  ? 'border-blue-500/50 bg-blue-600/20 text-blue-200'
                  : 'border-slate-800 bg-navy-900 text-slate-400 hover:text-white'
              }`}
            >
              Brief Export Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'signoff_pack'}
              onClick={() => setViewMode('signoff_pack')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 font-semibold transition ${
                viewMode === 'signoff_pack'
                  ? 'border-emerald-500/50 bg-emerald-600/20 text-emerald-200'
                  : 'border-slate-800 bg-navy-900 text-slate-400 hover:text-white'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Client Sign-Off Pack (GREEN Gate)</span>
            </button>
          </div>

          {viewMode === 'signoff_pack' ? (
            <div data-testid="signoff-pack-view" className="space-y-5">
              {/* GREEN Gate & Outdated Banners */}
              {project.readiness_verdict !== 'GREEN' ? (
                <div
                  role="alert"
                  data-testid="signoff-pack-blocked-banner"
                  className="rounded-2xl border border-rose-500/50 bg-rose-950/20 p-5 text-xs text-rose-100 space-y-2"
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-rose-200">
                    <Lock className="h-4 w-4 text-rose-400" />
                    <span>
                      Client Sign-Off Pack Locked (Current Verdict: {project.readiness_verdict})
                    </span>
                  </div>
                  <p className="text-rose-200/90">
                    The full Client Sign-Off Pack is only unlocked when Safe-to-Start reaches GREEN.
                  </p>
                  {Array.isArray(packInfo?.block_reasons) && packInfo.block_reasons.length > 0 && (
                    <ul className="list-disc pl-5 space-y-1 text-rose-200">
                      {packInfo.block_reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/15 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-emerald-200 font-semibold">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    <span>
                      Safe-to-Start is GREEN ({project.readiness_score}/100) — eligible for Client Sign-Off Pack.
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={packBusy}
                      onClick={handleGeneratePack}
                      className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {packBusy ? 'Generating...' : 'Generate Sign-Off Pack Version'}
                    </button>
                    <button
                      type="button"
                      disabled={packBusy || Boolean(project.pack_outdated)}
                      onClick={() => handleDownloadPack('pdf')}
                      className="rounded-lg border border-blue-500/45 bg-blue-600/20 px-3 py-1.5 font-semibold text-blue-200 hover:bg-blue-600/30 disabled:opacity-50"
                    >
                      Download Pack PDF
                    </button>
                    <button
                      type="button"
                      disabled={packBusy || Boolean(project.pack_outdated)}
                      onClick={() => handleDownloadPack('md')}
                      className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 font-semibold text-slate-200 hover:text-white disabled:opacity-50"
                    >
                      Download Pack Markdown
                    </button>
                  </div>
                </div>
              )}

              {project.pack_outdated && (
                <div
                  role="alert"
                  data-testid="signoff-pack-outdated-banner"
                  className="flex items-center gap-2 rounded-xl border border-amber-500/50 bg-amber-500/15 px-4 py-3 text-xs font-semibold text-amber-100"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                  <span>
                    Outdated: The project changed after the last Sign-Off Pack was generated. Regenerate a new pack version before exporting.
                  </span>
                </div>
              )}

              {/* Inline Acceptance Criteria Review + Out-of-Scope additions */}
              <div className="grid gap-5 lg:grid-cols-12 items-start">
                <div className="space-y-4 lg:col-span-6">
                  <AcceptanceCriteriaPanel
                    project={project}
                    onProjectUpdated={setProject}
                    busy={packBusy}
                  />
                  <div className="rounded-xl border border-slate-800 bg-navy-900/90 p-4 text-xs space-y-2">
                    <label htmlFor="manual-out-of-scope" className="block font-bold text-white">
                      Explicit Out-of-Scope Additions (&quot;You added&quot;, one per line)
                    </label>
                    <textarea
                      id="manual-out-of-scope"
                      rows={3}
                      value={manualOutOfScope}
                      onChange={(e) => setManualOutOfScope(e.target.value)}
                      placeholder="e.g. Native iOS/Android mobile app is deferred to Phase 2."
                      className="w-full rounded-lg border border-slate-700 bg-navy-950 p-2.5 text-white placeholder:text-slate-500"
                    />
                  </div>
                </div>

                {/* Right: Generated Immutable Pack Preview */}
                <div className="space-y-4 lg:col-span-6">
                  {(() => {
                    const packs = project.signoff_packs || packInfo?.signoff_packs || [];
                    const latestPack = packs[packs.length - 1];
                    if (!latestPack) {
                      return (
                        <div className="rounded-2xl border border-dashed border-slate-700 bg-navy-900/60 p-8 text-center text-xs text-slate-400">
                          Review &amp; approve acceptance criteria on the left, then click &quot;Generate Sign-Off Pack Version&quot; when verdict is GREEN to preview and export the immutable document.
                        </div>
                      );
                    }
                    const pd = latestPack.pack_data || {};
                    return (
                      <div className="rounded-2xl border border-slate-700 bg-white p-6 text-xs text-slate-900 space-y-4 shadow-md">
                        <div className="border-b border-slate-200 pb-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-base font-extrabold text-slate-950">
                              Client Sign-Off Pack — {pd.project_name}
                            </h3>
                            <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                              Pack #{latestPack.pack_version} · GREEN ({pd.readiness_score}/100)
                            </span>
                          </div>
                          <p className="mt-1 font-mono text-[10px] text-slate-500">
                            SHA-256: {latestPack.content_hash}
                          </p>
                          <p className="mt-2 rounded bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                            {pd.disclaimer}
                          </p>
                        </div>

                        {(pd.agreed_deadline || pd.agreed_budget) && (
                          <div className="space-y-1">
                            <p className="font-bold uppercase tracking-wider text-slate-700">
                              Agreed Deadline &amp; Budget
                            </p>
                            {pd.agreed_deadline && (
                              <p>
                                <strong>Deadline:</strong> {pd.agreed_deadline.statement} (
                                <em>&quot;{pd.agreed_deadline.evidence_quote}&quot; — {formatQuoteAttribution(pd.agreed_deadline)}</em>)
                              </p>
                            )}
                            {pd.agreed_budget && (
                              <p>
                                <strong>Budget:</strong> {pd.agreed_budget.statement} (
                                <em>&quot;{pd.agreed_budget.evidence_quote}&quot; — {formatQuoteAttribution(pd.agreed_budget)}</em>)
                              </p>
                            )}
                          </div>
                        )}

                        <div className="space-y-2">
                          <p className="font-bold uppercase tracking-wider text-slate-700">
                            Confirmed Requirements &amp; Approved Criteria
                          </p>
                          {(pd.confirmed_requirements || []).map((req) => (
                            <div key={req.requirement_id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1">
                              <p className="font-bold text-slate-950">
                                {req.requirement_id}: {req.title}
                              </p>
                              <p className="text-slate-700">{req.statement}</p>
                              {req.evidence_quote && (
                                <p className="font-mono text-[10px] text-slate-600">
                                  Quote ({formatQuoteAttribution(req)}): &quot;{req.evidence_quote}&quot;
                                </p>
                              )}
                              {req.criteria?.length > 0 ? (
                                <ul className="list-disc pl-4 text-slate-800">
                                  {req.criteria.map((c) => (
                                    <li key={c.criterion_id}>
                                      [{c.provenance}] {c.text}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="italic text-slate-500">No acceptance criteria yet</p>
                              )}
                            </div>
                          ))}
                        </div>

                        <div className="space-y-1">
                          <p className="font-bold uppercase tracking-wider text-slate-700">
                            Explicit Out-of-Scope List
                          </p>
                          {(pd.out_of_scope || []).length === 0 ? (
                            <p className="text-slate-500">None recorded.</p>
                          ) : (
                            <ul className="list-disc pl-4 space-y-0.5">
                              {pd.out_of_scope.map((ex, i) => (
                                <li key={i}>
                                  <strong>[{ex.provenance}] {ex.label}:</strong> {ex.detail}
                                  {ex.evidence_quote ? ` ("${ex.evidence_quote}" — ${formatQuoteAttribution(ex)})` : ''}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-4 border-t border-slate-200 pt-3 text-[11px]">
                          <div>
                            <p className="font-bold">Client Sign-Off</p>
                            <p className="mt-3 border-b border-slate-400 pb-0.5">{pd.client_name}</p>
                            <p className="mt-1 text-slate-500">Signature &amp; Date</p>
                          </div>
                          <div>
                            <p className="font-bold">Builder Sign-Off</p>
                            <p className="mt-3 border-b border-slate-400 pb-0.5">&nbsp;</p>
                            <p className="mt-1 text-slate-500">Signature &amp; Date</p>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          ) : (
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
                    {versions.map((v, idx) => (
                      <option key={v.id ?? v.version_number ?? idx} value={v.version_number}>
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
          )}
        </div>
      )}
    </AppLayout>
  );
}
