import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Clock,
  HelpCircle,
  History,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { formatDateTime, formatRelativeTime } from '../../utils/formatters';
import { ProvenanceBadge } from '../ProvenanceBadge';
import { AcceptanceCriteriaPanel } from './AcceptanceCriteriaPanel';

const QUEUE_TABS = [
  { id: 'suggested', label: 'Pending' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'asked_client', label: 'Asked client' },
  { id: 'criteria', label: 'Acceptance Criteria' },
];

export function FirewallTab({ project, onProjectUpdated, busy: externalBusy = false }) {
  const [activeTab, setActiveTab] = useState('suggested');
  const [selectedIds, setSelectedIds] = useState([]);
  const [rejectingId, setRejectingId] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  const suggestions = project.ai_suggestions || [];
  const requirements = project.requirements || [];
  const history = useMemo(
    () => [...(project.firewall_history || [])].reverse(),
    [project.firewall_history]
  );

  const counts = useMemo(
    () => ({
      suggested: suggestions.filter((s) => (s.status || 'suggested') === 'suggested').length,
      approved: suggestions.filter((s) => s.status === 'approved').length,
      rejected: suggestions.filter((s) => s.status === 'rejected').length,
      asked_client: suggestions.filter((s) => s.status === 'asked_client').length,
      criteria: (project.acceptance_criteria || []).length,
    }),
    [suggestions, project.acceptance_criteria]
  );

  const visibleSuggestions = useMemo(
    () => suggestions.filter((s) => (s.status || 'suggested') === activeTab),
    [suggestions, activeTab]
  );

  // Client facts vs AI assumptions counts & proportion bar
  const verifiedClientFactsCount = useMemo(
    () =>
      requirements.filter(
        (r) =>
          r.status === 'confirmed' &&
          r.substring_verified &&
          r.provenance !== 'approved_suggestion'
      ).length,
    [requirements]
  );
  const totalAiAssumptionsCount = suggestions.length;
  const approvedAiCount = counts.approved;
  const denom = verifiedClientFactsCount + approvedAiCount + counts.suggested;
  const clientFactsPct = denom > 0 ? Math.round((verifiedClientFactsCount / denom) * 100) : 0;

  const isBusy = busy || externalBusy;

  const toggleSelect = (sugId) => {
    setSelectedIds((prev) =>
      prev.includes(sugId) ? prev.filter((id) => id !== sugId) : [...prev, sugId]
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = visibleSuggestions.map((s) => s.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const runAction = async (fn) => {
    setBusy(true);
    setErrMsg('');
    try {
      const updated = await fn();
      if (updated) {
        onProjectUpdated?.(updated);
      }
      setSelectedIds([]);
      setRejectingId(null);
      setRejectReason('');
    } catch (err) {
      setErrMsg(err.message || 'Firewall action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePatch = (sugId, action, reason = '') =>
    runAction(() =>
      api.patchSuggestion(sugId, {
        action,
        reason,
        project_id: project.id,
      })
    );

  const handleBulk = (action) => {
    if (selectedIds.length === 0) return;
    runAction(() =>
      api.bulkSuggestions(project.id, {
        suggestion_ids: selectedIds,
        action,
        reason: action === 'reject' ? 'Bulk rejected in Assumption Firewall' : 'Bulk approved in Assumption Firewall',
      })
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Rule Notice & Generate Action */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-navy-900/90 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5 text-xs text-slate-300">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
          <div>
            <p className="font-bold text-white">Assumption Firewall Review Queue</p>
            <p className="mt-0.5 text-slate-400">
              AI-generated ideas never count toward readiness or confirmed exports. Approving marks provenance{' '}
              <code className="text-violet-300">approved_suggestion</code> (never{' '}
              <code className="text-slate-300">client_said</code>).
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => runAction(() => api.generateSuggestions(project.id))}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-violet-500/45 bg-violet-600/20 px-3.5 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-600/30 disabled:opacity-50"
        >
          {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          <span>Generate Suggestions</span>
        </button>
      </div>

      {errMsg && (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {errMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Main Queue Column (8 cols) */}
        <div className="space-y-4 lg:col-span-8">
          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div role="tablist" aria-label="Suggestion status tabs" className="flex flex-wrap gap-1.5">
              {QUEUE_TABS.map((t) => {
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => {
                      setActiveTab(t.id);
                      setSelectedIds([]);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'border-blue-500/50 bg-blue-600/20 text-blue-200'
                        : 'border-slate-800 bg-navy-950/70 text-slate-400 hover:text-white'
                    }`}
                  >
                    {t.label} ({counts[t.id]})
                  </button>
                );
              })}
            </div>

            {activeTab !== 'criteria' && visibleSuggestions.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={
                    visibleSuggestions.length > 0 &&
                    visibleSuggestions.every((s) => selectedIds.includes(s.id))
                  }
                  onChange={toggleSelectAllVisible}
                  className="rounded border-slate-600 bg-navy-950"
                />
                <span>Select all</span>
              </label>
            )}
          </div>

          {/* Bulk Action Bar */}
          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/40 bg-blue-950/30 px-4 py-2.5 text-xs">
              <span className="font-semibold text-blue-100">
                {selectedIds.length} suggestion(s) selected
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleBulk('approve')}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/30 border border-emerald-500/50 px-3 py-1 font-semibold text-emerald-100 hover:bg-emerald-600/45"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Bulk Approve</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleBulk('reject')}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-600/25 border border-rose-500/50 px-3 py-1 font-semibold text-rose-100 hover:bg-rose-600/40"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Bulk Reject</span>
                </button>
              </div>
            </div>
          )}

          {/* Dedicated Builder-Proposed List */}
          {activeTab === 'suggested' &&
            suggestions.some((s) => s.builder_proposed && (s.status || 'suggested') === 'suggested') && (
              <div
                data-testid="builder-proposed-list"
                className="rounded-2xl border border-violet-500/45 bg-violet-950/20 p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-violet-200">
                    Builder-proposed (not confirmed by client)
                  </h3>
                  <span className="text-[11px] text-violet-300">
                    Non-client quotes never become Confirmed facts
                  </span>
                </div>
                <div className="space-y-2">
                  {suggestions
                    .filter((s) => s.builder_proposed && (s.status || 'suggested') === 'suggested')
                    .map((bp) => (
                      <div
                        key={`bp-${bp.id}`}
                        className="flex flex-col gap-2 rounded-xl border border-violet-500/35 bg-navy-950/70 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="space-y-0.5">
                          <p className="font-bold text-white">{bp.title}</p>
                          <p className="text-slate-300">
                            {bp.source_sender || 'Builder/team'}
                            {bp.source_timestamp ? ` (${bp.source_timestamp})` : ''}:{' '}
                            <span className="font-mono text-violet-200">
                              &quot;{bp.evidence_quote || bp.statement}&quot;
                            </span>
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handlePatch(bp.id, 'ask_client')}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-blue-500/45 bg-blue-500/15 px-3 py-1.5 font-semibold text-blue-200 hover:bg-blue-500/25"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          <span>Ask Client</span>
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}

          {/* Suggestion Cards or Acceptance Criteria Panel */}
          {activeTab === 'criteria' ? (
            <AcceptanceCriteriaPanel
              project={project}
              onProjectUpdated={onProjectUpdated}
              busy={isBusy}
            />
          ) : visibleSuggestions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-700 bg-navy-900/50 p-8 text-center text-xs text-slate-400">
              <p className="font-semibold text-slate-200">
                No items in {QUEUE_TABS.find((t) => t.id === activeTab)?.label} yet.
              </p>
              <p className="mt-1 text-slate-400">
                {activeTab === 'suggested'
                  ? 'All AI assumptions and builder proposals have been reviewed, or none were flagged.'
                  : 'Review pending suggestions first or continue to Debt Tracker and Readiness.'}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {activeTab !== 'suggested' && counts.suggested > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('suggested')}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                  >
                    View Pending ({counts.suggested})
                  </button>
                )}
                {project?.id && (
                  <>
                    <Link
                      to={`/project/${project.id}/debt`}
                      className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 font-semibold text-slate-200 hover:border-slate-500"
                    >
                      Go to Debt Tracker
                    </Link>
                    <Link
                      to={`/project/${project.id}/workspace`}
                      className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 font-semibold text-slate-200 hover:border-slate-500"
                    >
                      Open Brief Workspace
                    </Link>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleSuggestions.map((sug) => {
                const checked = selectedIds.includes(sug.id);
                return (
                  <div
                    key={sug.id}
                    data-testid={`suggestion-card-${sug.id}`}
                    className={`rounded-2xl border p-4 text-xs transition ${
                      checked
                        ? 'border-blue-400 bg-navy-900'
                        : 'border-slate-800 bg-navy-900/85 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${sug.title}`}
                        checked={checked}
                        onChange={() => toggleSelect(sug.id)}
                        className="mt-1 rounded border-slate-600 bg-navy-950"
                      />
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] text-slate-400">{sug.id}</span>
                            <h4 className="text-sm font-bold text-white">{sug.title}</h4>
                          </div>
                          <ProvenanceBadge provenance={sug.provenance} />
                        </div>

                        <p className="text-sm text-slate-200">{sug.statement}</p>

                        {sug.rationale && (
                          <p className="text-xs text-slate-400">
                            <strong className="text-slate-300">Why AI suggested:</strong> {sug.rationale}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          {sug.builder_proposed ? (
                            <span className="rounded-md border border-violet-500/45 bg-violet-500/15 px-2 py-0.5 font-semibold text-violet-200">
                              Builder-proposed (not confirmed by client)
                            </span>
                          ) : (
                            <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-200">
                              AI assumption - not stated by client
                            </span>
                          )}
                          {sug.builder_proposed && sug.source_sender ? (
                            <span className="rounded-md border border-slate-700 bg-navy-950 px-2 py-0.5 font-mono text-slate-200">
                              Proposed by {sug.source_sender}
                              {sug.source_timestamp ? `, ${sug.source_timestamp}` : ''}
                              {sug.evidence_quote ? `: "${sug.evidence_quote}"` : ''}
                            </span>
                          ) : (
                            <span className="rounded-md border border-slate-700 bg-navy-950 px-2 py-0.5 text-slate-300">
                              No client quote found
                            </span>
                          )}
                          {sug.rejection_reason && (
                            <span className="rounded-md border border-rose-500/35 bg-rose-950/30 px-2 py-0.5 text-rose-200">
                              Reason: {sug.rejection_reason}
                            </span>
                          )}
                        </div>

                        {rejectingId === sug.id ? (
                          <div className="mt-2 flex flex-col gap-2 rounded-xl border border-rose-500/30 bg-navy-950/90 p-3 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              aria-label="Rejection reason"
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                              placeholder="Optional reason for rejecting..."
                              className="flex-1 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs text-white"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handlePatch(sug.id, 'reject', rejectReason)}
                                className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500"
                              >
                                Confirm Reject
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingId(null);
                                  setRejectReason('');
                                }}
                                className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-2 border-t border-slate-800/80 pt-2.5">
                            {sug.status !== 'approved' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handlePatch(sug.id, 'approve')}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 font-semibold text-emerald-200 hover:bg-emerald-500/25"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Approve</span>
                              </button>
                            )}
                            {sug.status !== 'asked_client' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handlePatch(sug.id, 'ask_client')}
                                className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-3 py-1 font-semibold text-blue-200 hover:bg-blue-500/25"
                              >
                                <HelpCircle className="h-3.5 w-3.5" />
                                <span>Ask Client</span>
                              </button>
                            )}
                            {sug.status !== 'rejected' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setRejectingId(sug.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1 font-semibold text-rose-200 hover:bg-rose-500/25"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>Reject</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Side Panel: Client Facts vs AI Assumptions + Approval History Timeline (4 cols) */}
        <aside className="space-y-5 lg:col-span-4">
          <section className="rounded-2xl border border-slate-800 bg-navy-900/90 p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              Client facts vs AI assumptions
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3">
                <span className="text-slate-400">Verified Client Facts</span>
                <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-300">
                  {verifiedClientFactsCount}
                </p>
              </div>
              <div className="rounded-xl border border-violet-500/30 bg-violet-950/20 p-3">
                <span className="text-slate-400">AI Assumptions</span>
                <p className="mt-1 font-mono text-2xl font-extrabold text-violet-300">
                  {totalAiAssumptionsCount}
                </p>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>Brief verified client fact share</span>
                <span className="font-mono font-bold text-white">{clientFactsPct}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={clientFactsPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-blue-500 transition-all"
                  style={{ width: `${clientFactsPct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-400">
                {counts.approved} approved, {counts.suggested} pending, {counts.rejected} rejected, {counts.asked_client} asked client
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-navy-900/90 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white">
                <History className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                <span>Approval History</span>
              </h3>
              {history.length > 0 && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction(() => api.undoFirewallAction(project.id))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-blue-500/50 hover:text-white disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Undo last action</span>
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-800 bg-navy-950/60 p-4 text-center text-xs text-slate-400">
                No firewall review actions recorded yet.
              </p>
            ) : (
              <ul className="space-y-2 max-h-80 overflow-y-auto pr-1 text-xs">
                {history.map((entry) => (
                  <li
                    key={entry.id}
                    className="rounded-xl border border-slate-800 bg-navy-950/80 p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{entry.actor || 'Reviewer'}</span>
                      <span
                        title={formatDateTime(entry.timestamp)}
                        className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400"
                      >
                        <Clock className="h-3 w-3" />
                        {formatRelativeTime(entry.timestamp)}
                      </span>
                    </div>
                    <p className="text-slate-300">{entry.summary}</p>
                    {entry.reason && entry.reason !== entry.summary && (
                      <p className="text-[11px] text-slate-400">Note: {entry.reason}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
