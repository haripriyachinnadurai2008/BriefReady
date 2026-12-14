import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  GitCompare,
  GitMerge,
  History,
  Loader2,
  Quote,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { EvidenceHighlightText } from '../components/EvidenceHighlightText';
import { ModeBadge } from '../components/ModeBadge';
import { VerdictBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { formatDateTime, formatScore } from '../utils/formatters';

const SAMPLE_REPLY_1 =
  'Launch by 15 January, budget Rs 60,000, about 80 products, we will send photos and descriptions, use Razorpay.';
const SAMPLE_REPLY_2 = 'We like these two reference sites for the design.';

function formatStatusLabel(st) {
  if (!st) return 'None';
  const norm = String(st).toLowerCase();
  if (norm === 'confirmed') return 'Confirmed';
  if (norm === 'unclear') return 'Unclear';
  if (norm === 'missing') return 'Missing';
  if (norm === 'pending_review') return 'To be confirmed';
  return st;
}

export function VersionsPage() {
  const { id } = useParams();
  const location = useLocation();
  const preloadedReply =
    location.state?.preloadedReply ||
    new URLSearchParams(location.search).get('reply') ||
    '';

  const [project, setProject] = useState(null);
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  // Main mode: merge | compare
  const [mode, setMode] = useState('merge');

  // Merge Reply state
  const [replyText, setReplyText] = useState(preloadedReply);
  const [preview, setPreview] = useState(null);
  const [choices, setChoices] = useState({});
  const [mergeBusy, setMergeBusy] = useState(false);

  // Compare Versions state
  const [leftNum, setLeftNum] = useState('');
  const [rightNum, setRightNum] = useState('');
  const [restoringVersion, setRestoringVersion] = useState(null);

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [proj, vers] = await Promise.all([api.getProject(id), api.getVersions(id)]);
      setProject(proj);
      const list = Array.isArray(vers) ? vers : [];
      setVersions(list);
      if (proj?.pending_merge && !preview) {
        setPreview(proj.pending_merge);
      }
      if (list.length >= 2) {
        setRightNum((prev) => prev || String(list[0].version_number));
        setLeftNum((prev) => prev || String(list[1].version_number));
      } else if (list.length === 1) {
        setRightNum((prev) => prev || String(list[0].version_number));
        setLeftNum((prev) => prev || String(list[0].version_number));
      }
    } catch (err) {
      setError(err.message || 'Could not load project versions.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Decide smart default sample reply based on existing replies count
  const recommendedSample = useMemo(() => {
    const repliesCount = project?.replies?.length || 0;
    return repliesCount === 0 ? SAMPLE_REPLY_1 : SAMPLE_REPLY_2;
  }, [project?.replies?.length]);

  const handleAnalyseReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim()) {
      setError('Please paste a client reply before analysing.');
      return;
    }
    setMergeBusy(true);
    setError('');
    setActionNotice('');
    try {
      const res = await api.mergeProjectReply(id, replyText);
      setPreview(res);
      const initChoices = {};
      (res.diff_items || []).forEach((d) => {
        initChoices[d.diff_id] = d.is_contradiction ? 'mark_contradiction' : 'apply';
      });
      setChoices(initChoices);
    } catch (err) {
      setError(err.message || 'Failed to analyse reply.');
    } finally {
      setMergeBusy(false);
    }
  };

  const handleApplyNewVersion = async () => {
    if (!preview) return;
    setMergeBusy(true);
    setError('');
    try {
      const effectiveChoices = {};
      (preview.diff_items || []).forEach((d) => {
        effectiveChoices[d.diff_id] =
          choices[d.diff_id] ?? (d.is_contradiction ? 'mark_contradiction' : 'apply');
      });
      const acceptedIds = (preview.diff_items || [])
        .filter((d) => effectiveChoices[d.diff_id] === 'apply')
        .map((d) => d.diff_id);

      await api.applyReplyMerge({
        project_id: id,
        reply_text: replyText || preview.cleaned_reply,
        source_message_id: preview.source_message_id,
        accepted_diff_ids: acceptedIds,
        resolution_choices: effectiveChoices,
        reason: `Merged verified client reply (${preview.source_message_id})`,
      });

      setPreview(null);
      setReplyText('');
      setLeftNum('');
      setRightNum('');
      setActionNotice('Applied proposed changes as a new immutable version snapshot.');
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to apply merge as new version.');
    } finally {
      setMergeBusy(false);
    }
  };

  const handleRestoreVersion = async (versionNumber) => {
    setRestoringVersion(versionNumber);
    setError('');
    setActionNotice('');
    try {
      const res = await api.restoreVersion(id, versionNumber);
      setLeftNum('');
      setRightNum('');
      setActionNotice(
        `Restored snapshot from v${versionNumber} as new immutable v${res?.new_version_number || 'latest'}.`
      );
      await loadData();
    } catch (err) {
      setError(err.message || `Could not restore v${versionNumber}.`);
    } finally {
      setRestoringVersion(null);
    }
  };

  const leftV = versions.find((v) => String(v.version_number) === leftNum);
  const rightV = versions.find((v) => String(v.version_number) === rightNum);

  const compareDiffs = useMemo(() => {
    if (!leftV || !rightV) return [];
    const leftMap = Object.fromEntries(
      (leftV.snapshot?.requirements || []).map((r) => [r.requirement_id, r])
    );
    const rightReqs = rightV.snapshot?.requirements || [];
    const rows = [];
    for (const r of rightReqs) {
      const prev = leftMap[r.requirement_id];
      if (!prev) {
        rows.push({
          id: r.requirement_id,
          title: r.title,
          category: r.category,
          beforeStatus: null,
          afterStatus: r.status,
          beforeStatement: '— Not present —',
          afterStatement: r.statement,
          quote: r.evidence_quote,
          sourceMessageId: r.source_message_id,
          newlyConfirmed: r.status === 'confirmed',
        });
      } else if (prev.status !== r.status || prev.statement !== r.statement) {
        rows.push({
          id: r.requirement_id,
          title: r.title,
          category: r.category,
          beforeStatus: prev.status,
          afterStatus: r.status,
          beforeStatement: prev.statement,
          afterStatement: r.statement,
          quote: r.evidence_quote,
          sourceMessageId: r.source_message_id,
          newlyConfirmed: prev.status !== 'confirmed' && r.status === 'confirmed',
        });
      }
    }
    return rows;
  }, [leftV, rightV]);

  const latestVersionNum = versions.length > 0 ? versions[0].version_number : null;

  return (
    <AppLayout>
      {loading ? (
        <div className="space-y-4" aria-label="Loading Versions & Reply Merge">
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
          {/* Header */}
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
                <History className="h-6 w-6 text-blue-400" aria-hidden="true" />
                <span>Versions &amp; Reply Merge — {project.name}</span>
              </h1>
              <p className="mt-1 text-xs text-slate-400">
                Paste client replies to verify updates and catch contradictions, or compare immutable snapshots across versions before checking Readiness.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/project/${project.id}/questions`}
                className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                Questions
              </Link>
              <Link
                to={`/project/${project.id}/readiness`}
                className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                Readiness
              </Link>
              <VerdictBadge verdict={project.readiness_verdict} showFull={false} />
            </div>
          </div>

          {actionNotice && (
            <div
              role="status"
              className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-xs font-semibold text-emerald-200"
            >
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                <span>{actionNotice}</span>
              </span>
              <button type="button" onClick={() => setActionNotice('')} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Split Layout: Left Timeline | Main Mode Panel */}
          <div className="grid gap-6 lg:grid-cols-12">
            {/* LEFT: Immutable Version Timeline */}
            <aside className="space-y-3 lg:col-span-4" aria-label="Version timeline">
              <div className="rounded-2xl border border-slate-800 bg-navy-900/90 p-4">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Version Timeline ({versions.length})
                </h2>
                <p className="mt-1 text-[11px] text-slate-400">
                  Immutable snapshots. Restoring creates a new version forward.
                </p>

                <div className="mt-4 space-y-3">
                  {versions.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-700 bg-navy-950/70 p-4 text-center text-xs text-slate-400">
                      <p className="font-semibold text-slate-200">No versions saved yet</p>
                      <p className="mt-1">Analyse a conversation or merge a reply to create Version 1.</p>
                      <Link
                        to={`/project/${project.id}/workspace`}
                        className="mt-3 inline-flex rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                      >
                        Go to Brief Workspace
                      </Link>
                    </div>
                  ) : (
                    versions.map((v) => {
                    const isLatest = v.version_number === latestVersionNum;
                    const vScore = v.snapshot?.readiness_score;
                    const vVerdict = v.snapshot?.readiness_verdict || 'RED';
                    return (
                      <div
                        key={v.id}
                        className={`rounded-xl border p-3.5 text-xs transition ${
                          isLatest
                            ? 'border-blue-500/45 bg-blue-950/20'
                            : 'border-slate-800 bg-navy-950/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-blue-500/20 px-2 py-0.5 font-mono font-bold text-blue-300">
                              v{v.version_number}
                            </span>
                            <span className="font-mono font-bold text-white">
                              {formatScore(vScore)}/100
                            </span>
                          </div>
                          <VerdictBadge verdict={vVerdict} showFull={false} />
                        </div>

                        <p className="mt-2 font-semibold text-slate-100">{v.change_summary}</p>
                        <p className="mt-1 text-[11px] text-slate-400">
                          {formatDateTime(v.created_at)}
                        </p>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          {!isLatest && (
                            <button
                              type="button"
                              disabled={restoringVersion !== null}
                              onClick={() => handleRestoreVersion(v.version_number)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-900 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-blue-500 hover:text-white disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              <span>
                                {restoringVersion === v.version_number
                                  ? 'Restoring...'
                                  : 'Restore this version'}
                              </span>
                            </button>
                          )}
                          {versions.length >= 2 && !isLatest && (
                            <button
                              type="button"
                              onClick={() => {
                                setLeftNum(String(v.version_number));
                                setRightNum(String(latestVersionNum));
                                setMode('compare');
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-300 hover:underline"
                            >
                              Diff vs v{latestVersionNum}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                  )}
                </div>
              </div>
            </aside>

            {/* MAIN: Mode Switcher + MERGE REPLY or COMPARE */}
            <main className="space-y-5 lg:col-span-8">
              {/* Mode Switcher */}
              <div className="inline-flex rounded-xl border border-slate-800 bg-navy-900/90 p-1 text-xs">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'merge'}
                  onClick={() => setMode('merge')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 font-semibold transition ${
                    mode === 'merge' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Merge Reply</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'compare'}
                  onClick={() => setMode('compare')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 font-semibold transition ${
                    mode === 'compare' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Compare Versions</span>
                </button>
              </div>

              {mode === 'merge' ? (
                <div className="space-y-5">
                  {/* Reply Input Card + Sample Reply Buttons */}
                  <section className="rounded-2xl border border-slate-800 bg-navy-900/90 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-white">Analyse &amp; Merge Client Reply</h2>
                        <p className="mt-0.5 text-xs text-slate-400">
                          Runs Trust Layer quote &amp; meaning checks first. Nothing saves until you click &quot;Apply as new version&quot;.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setReplyText(recommendedSample)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/25"
                        >
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Try sample reply</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyText(SAMPLE_REPLY_1)}
                          className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
                        >
                          Reply 1 (Budget/Launch/Razorpay)
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyText(SAMPLE_REPLY_2)}
                          className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
                        >
                          Reply 2 (2 reference sites)
                        </button>
                      </div>
                    </div>

                    <form onSubmit={handleAnalyseReply} className="mt-4 space-y-3">
                      <textarea
                        rows={4}
                        aria-label="Client reply message"
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder="Paste client reply here..."
                        className="w-full rounded-xl border border-slate-700 bg-navy-950 p-3.5 text-sm text-white placeholder:text-slate-500"
                      />
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <Link
                          to={`/project/${project.id}/questions`}
                          className="text-xs font-medium text-blue-300 hover:underline"
                        >
                          Need client answers first? Open Clarification Questions →
                        </Link>
                        <button
                          type="submit"
                          disabled={mergeBusy}
                          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:from-blue-500 hover:to-violet-500 disabled:opacity-50"
                        >
                          {mergeBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>Analyse reply</span>
                        </button>
                      </div>
                    </form>
                  </section>

                  {!preview && (project?.replies || []).length === 0 && (
                    <div className="rounded-2xl border border-dashed border-slate-700 bg-navy-900/50 p-6 text-center text-xs text-slate-400">
                      <p className="font-semibold text-slate-200">No client replies merged yet</p>
                      <p className="mt-1">
                        Paste a client reply above (or click &quot;Try sample reply&quot;), or send questions first before merging their response.
                      </p>
                      <div className="mt-3 flex flex-wrap justify-center gap-2">
                        <Link
                          to={`/project/${project.id}/questions`}
                          className="rounded-lg border border-slate-700 bg-navy-950 px-3 py-1.5 font-semibold text-slate-200 hover:border-slate-500"
                        >
                          Open Clarification Questions
                        </Link>
                        <button
                          type="button"
                          onClick={() => setReplyText(recommendedSample)}
                          className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                        >
                          Load sample reply into editor
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Proposed Diff View */}
                  {preview && (
                    <section className="space-y-4 rounded-2xl border border-blue-500/35 bg-navy-900/95 p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-white">
                            Proposed Changes ({preview.source_message_id})
                          </h3>
                          <ModeBadge mode={preview.mode} notice={preview.mode_notice} />
                        </div>

                        <div
                          className="flex items-center gap-2 rounded-lg border border-slate-700 bg-navy-950 px-3 py-1 font-mono text-xs font-bold"
                          aria-label="Proposed score delta"
                        >
                          <span className="text-slate-300">
                            {formatScore(preview.current_readiness?.overall_score)} (
                            {preview.current_readiness?.verdict})
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                          <span className="text-emerald-300">
                            {formatScore(preview.proposed_readiness?.overall_score)} (
                            {preview.proposed_readiness?.verdict})
                          </span>
                        </div>
                      </div>

                      <EvidenceHighlightText
                        text={preview.cleaned_reply}
                        label={`Cleaned Reply Source (${preview.source_message_id})`}
                      />

                      {preview.diff_items?.length === 0 ? (
                        <p className="text-xs text-slate-400">
                          No requirement changes detected in this reply.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {preview.diff_items.map((diff) => {
                            const choice =
                              choices[diff.diff_id] ??
                              (diff.is_contradiction ? 'mark_contradiction' : 'apply');
                            const isNewlyConfirmed =
                              !diff.is_contradiction && diff.after_status === 'confirmed';

                            if (diff.is_contradiction) {
                              return (
                                <div
                                  key={diff.diff_id}
                                  className="space-y-3 rounded-xl border border-rose-500/50 bg-rose-950/20 p-4 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <AlertTriangle className="h-4 w-4 text-rose-400" aria-hidden="true" />
                                      <span className="font-bold text-rose-200">
                                        Possible contradiction, please review — {diff.title}
                                      </span>
                                    </div>
                                    <span className="rounded bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-rose-200">
                                      Confirmed → Conflict
                                    </span>
                                  </div>

                                  <div className="grid gap-3 md:grid-cols-2">
                                    <div className="rounded-lg border border-slate-800 bg-navy-950 p-3">
                                      <p className="text-[11px] font-semibold uppercase text-slate-400">
                                        Before (Confirmed)
                                      </p>
                                      <p className="mt-1 font-medium text-white">
                                        {diff.before_statement}
                                      </p>
                                      {diff.before_quote && (
                                        <p className="mt-1 font-mono text-[11px] text-slate-300">
                                          Quote: &quot;{diff.before_quote}&quot;
                                        </p>
                                      )}
                                    </div>
                                    <div className="rounded-lg border border-rose-500/40 bg-navy-950 p-3">
                                      <p className="text-[11px] font-semibold uppercase text-rose-300">
                                        After ({diff.source_message_id})
                                      </p>
                                      <p className="mt-1 font-medium text-white">
                                        {diff.after_statement}
                                      </p>
                                      {diff.evidence_quote && (
                                        <p className="mt-1 font-mono text-[11px] text-rose-200">
                                          Quote: &quot;{diff.evidence_quote}&quot;
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap gap-2">
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-slate-200">
                                      <input
                                        type="radio"
                                        name={`choice-${diff.diff_id}`}
                                        checked={choice === 'keep_existing'}
                                        onChange={() =>
                                          setChoices((prev) => ({
                                            ...prev,
                                            [diff.diff_id]: 'keep_existing',
                                          }))
                                        }
                                      />
                                      <span>Keep old</span>
                                    </label>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-slate-200">
                                      <input
                                        type="radio"
                                        name={`choice-${diff.diff_id}`}
                                        checked={choice === 'apply'}
                                        onChange={() =>
                                          setChoices((prev) => ({
                                            ...prev,
                                            [diff.diff_id]: 'apply',
                                          }))
                                        }
                                      />
                                      <span>Use new</span>
                                    </label>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-rose-200">
                                      <input
                                        type="radio"
                                        name={`choice-${diff.diff_id}`}
                                        checked={choice === 'mark_contradiction'}
                                        onChange={() =>
                                          setChoices((prev) => ({
                                            ...prev,
                                            [diff.diff_id]: 'mark_contradiction',
                                          }))
                                        }
                                      />
                                      <span>Mark as To be confirmed (Forces RED)</span>
                                    </label>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div
                                key={diff.diff_id}
                                className={`rounded-xl border p-4 text-xs ${
                                  isNewlyConfirmed
                                    ? 'border-emerald-500/40 bg-emerald-500/10'
                                    : 'border-slate-800 bg-navy-950/80'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                                  <span className="font-bold text-white">{diff.title}</span>
                                  <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                                    {formatStatusLabel(diff.before_status)} →{' '}
                                    {formatStatusLabel(diff.after_status)}
                                  </span>
                                </div>

                                <div className="grid gap-3 md:grid-cols-2">
                                  <div className="rounded-lg border border-slate-800 bg-navy-950/80 p-2.5">
                                    <span className="block text-[10px] font-bold uppercase text-slate-400">
                                      Before
                                    </span>
                                    <p className="mt-1 text-slate-300">
                                      {diff.before_statement || '— Missing —'}
                                    </p>
                                  </div>
                                  <div className="rounded-lg border border-emerald-500/35 bg-navy-950/90 p-2.5">
                                    <span className="block text-[10px] font-bold uppercase text-emerald-300">
                                      After ({diff.source_message_id})
                                    </span>
                                    <p className="mt-1 font-medium text-emerald-100">
                                      {diff.after_statement}
                                    </p>
                                    {diff.evidence_quote && (
                                      <p className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] text-blue-300">
                                        <Quote className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        <span>&quot;{diff.evidence_quote}&quot;</span>
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <div className="mt-2.5 flex flex-wrap gap-2">
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-700 bg-navy-900 px-2.5 py-1 text-slate-200">
                                    <input
                                      type="radio"
                                      name={`choice-${diff.diff_id}`}
                                      checked={choice === 'apply'}
                                      onChange={() =>
                                        setChoices((prev) => ({
                                          ...prev,
                                          [diff.diff_id]: 'apply',
                                        }))
                                      }
                                    />
                                    <span>Include in new version</span>
                                  </label>
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-700 bg-navy-900 px-2.5 py-1 text-slate-300">
                                    <input
                                      type="radio"
                                      name={`choice-${diff.diff_id}`}
                                      checked={choice === 'keep_existing'}
                                      onChange={() =>
                                        setChoices((prev) => ({
                                          ...prev,
                                          [diff.diff_id]: 'keep_existing',
                                        }))
                                      }
                                    />
                                    <span>Skip / Keep existing</span>
                                  </label>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex justify-end gap-3 pt-2">
                        <button
                          type="button"
                          onClick={() => setPreview(null)}
                          className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300"
                        >
                          Discard Preview
                        </button>
                        <button
                          type="button"
                          disabled={mergeBusy}
                          onClick={handleApplyNewVersion}
                          className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          Apply as new version
                        </button>
                      </div>
                    </section>
                  )}
                </div>
              ) : (
                /* COMPARE VERSIONS */
                <section className="space-y-4 rounded-2xl border border-slate-800 bg-navy-900/90 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                    <h2 className="text-sm font-bold text-white">Compare Versions (Before | After)</h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <select
                        value={leftNum}
                        onChange={(e) => setLeftNum(e.target.value)}
                        aria-label="Base version"
                        className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-white"
                      >
                        {versions.map((v) => (
                          <option key={v.id} value={v.version_number}>
                            v{v.version_number} — {formatScore(v.snapshot?.readiness_score)}/100
                          </option>
                        ))}
                      </select>
                      <ArrowRight className="h-4 w-4 text-slate-500" aria-hidden="true" />
                      <select
                        value={rightNum}
                        onChange={(e) => setRightNum(e.target.value)}
                        aria-label="Target version"
                        className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-white"
                      >
                        {versions.map((v) => (
                          <option key={v.id} value={v.version_number}>
                            v{v.version_number} — {formatScore(v.snapshot?.readiness_score)}/100
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {leftV && rightV && (
                    <div className="space-y-4 text-xs">
                      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-navy-950 p-3 font-mono">
                        <span className="text-slate-300">
                          v{leftV.version_number}: {formatScore(leftV.snapshot?.readiness_score)} (
                          {leftV.snapshot?.readiness_verdict})
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                        <span className="font-bold text-emerald-300">
                          v{rightV.version_number}: {formatScore(rightV.snapshot?.readiness_score)} (
                          {rightV.snapshot?.readiness_verdict})
                        </span>
                      </div>

                      {compareDiffs.length === 0 ? (
                        <p className="text-slate-400">
                          No requirement differences between v{leftV.version_number} and v
                          {rightV.version_number}.
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {compareDiffs.map((d) => (
                            <div
                              key={d.id}
                              className={`rounded-xl border p-3.5 ${
                                d.newlyConfirmed
                                  ? 'border-emerald-500/40 bg-emerald-500/10'
                                  : 'border-slate-800 bg-navy-950/80'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                                <span className="font-bold text-white">
                                  {d.id}: {d.title}
                                </span>
                                <span className="font-mono text-[11px] font-semibold text-emerald-300">
                                  {formatStatusLabel(d.beforeStatus)} →{' '}
                                  {formatStatusLabel(d.afterStatus)}
                                </span>
                              </div>
                              <div className="grid gap-3 md:grid-cols-2">
                                <div className="rounded-lg border border-slate-800 bg-navy-950/80 p-2.5 text-slate-300">
                                  <span className="block text-[10px] font-bold uppercase text-slate-400">
                                    Before
                                  </span>
                                  <p className="mt-1">{d.beforeStatement}</p>
                                </div>
                                <div className="rounded-lg border border-emerald-500/35 bg-navy-950/90 p-2.5 text-emerald-100">
                                  <span className="block text-[10px] font-bold uppercase text-emerald-300">
                                    After {d.sourceMessageId ? `(${d.sourceMessageId})` : ''}
                                  </span>
                                  <p className="mt-1">{d.afterStatement}</p>
                                  {d.quote && (
                                    <p className="mt-1 font-mono text-[11px] text-blue-300">
                                      Quote: &quot;{d.quote}&quot;
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </main>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
